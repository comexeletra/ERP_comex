# Tarefa: carga histórica da planilha Follow Up (Pré e Pós Embarque)

Status: **carregada no HML em 2026-10-30 e recarregada em 2026-11-12 com o Follow Up e o MRP atualizados** (seção "Recarga de
2026-11-12"). Produção não foi alterada.

Arquivo: `Follow Up Import 2026 - atualizado .xlsx`, SHA-256
`a913434489b8ba9af81803bcd0661b4cc7aa212206a3d0fbb6d1dbacd3e315bc`, confirmado pelo usuário como a versão a carregar.
Banco: `erp_po_totvs_hml`.

## Objetivo

Levar para o sistema todo o histórico das abas Pré Embarque e Pós Embarque, numa carga definitiva no corte, primeiro no
HML. O sistema deixa de depender da planilha e o End to End passa a ser calculado só com os dados cadastrados.

## Decisões

### Identidade

| Tema | Decisão |
|---|---|
| Importadoras | `ELETRA MATRIZ` → `ELETRA INDUSTRIA E COMERCIO DE MEDIDORES ELETRICOS L` (01); `ELETRA CWB` → `ELETRA CURITIBA` (02); `ELETRA FOR` → `ELETRA INDUSTRIA E COMERCIO( GALPAO-FORTALEZA )` (03) |
| Número da PO | Completa com zeros à esquerda até 6 dígitos (`30201` → `030201`, `1721` → `001721`); `531195` fica igual |
| Número da SC | Mesma regra. Célula com mais de uma SC (`14723\n14746`, `12581/12610`) é separada; `NO SC` fica vazio |
| Tipo de carga | Uma carga definitiva no corte |
| Simulação do HML | Apagar POs, itens, IPs, alocações, documentos e SCs de teste, com backup antes; manter os cadastros |

### Fornecedor

| Tema | Decisão |
|---|---|
| Regra geral | Histórico usa o cadastro sem código EX (`HEXING`, `ZLINK`...) |
| PO 18223 | HEXING; a linha ZLINK está cancelada |
| PO 18751 | ZLINK; a linha HEXING entregue em `003C/2026` fica sem alocação, na Qualidade |
| POs 31287, 30668 e 31335 | Sem fornecedor, na Qualidade |
| PO 32005 | Não fica de fora: recebe o fornecedor do IP `D-FLOW01/2026` e é alocada. Os dados entram aos poucos no sistema |
| INFOVISTA e D-FLOW | Criar cadastros sem código EX |

### Dados

| Tema | Decisão |
|---|---|
| Colunas | Pré `B:BA`; Pós `B:AN`. Fines, Storage e Demurrage ficam fora: virão da futura base de despesas |
| Aba End-to-End | Não usar; o End to End deriva dos dados do sistema |
| T0 | Vem da planilha MRP pela SC; regras na seção "Data do plano comercial" |
| T3 real | A data do BL é a saída real; o ETD é só estimativa |
| ETA e ETE | Só os digitados entram como confirmados (59 e 12); os demais o sistema calcula. Regra validada: 161 de 161 ETA e 208 de 208 ETE em fórmula batem com o cálculo |
| Doc ok | Passa a ser um campo de data (`documents_ok_date`); a coluna antiga fica só para linhas anteriores |
| Quantidade de contêiner | Decimal: um contêiner dividido entre dois IPs conta `0,5` em cada um (48 IPs) |
| Moeda sem preço | A moeda não entra no item, que exige os dois; o valor original fica na linha de origem |
| Preço sem moeda (78 linhas) | O preço original é mantido no item e a moeda fica vazia, inclusive na linha com `US$` |
| Tipo de demanda | Coluna `G` igual a `MTS` grava `MTS` na PO; qualquer outro valor, inclusive vazio, grava `Não MTS` |
| Analyst | Nova entidade de seletor; campo opcional na PO |
| SI | Campo de texto opcional na PO, sem entidade. Valores distintos da PO são unidos por vírgula |
| Linhas sem PO (86) | Ficam na origem e na Qualidade |
| Linhas canceladas | Coluna IP com `Cancelled` ou status `CANCELLED`: item cancelado, sem alocação |
| POs encerradas | 37 canceladas entram `CANCELLED`, 218 terminadas entram `CLOSED`, 111 ficam `ACTIVE`; IPs entregues ficam abertos |
| PO e SC | Todas as SCs são criadas. A PO aponta para a SC quando tem uma só, com o mesmo fornecedor; nos demais casos a SC fica em cada produto. SC com 2 fornecedores fica sem fornecedor |
| SC sem solicitante (21) | Entra sem solicitante; o campo passa a aceitar vazio no banco |

### Seletores

Paridade significa valor igual ao ignorar maiúsculas, acentos, espaços e pontuação; nesses casos fica o valor do cadastro.

| Campo | Regra |
|---|---|
| Priority | `P` e `p` → `Prioridade`; vazio continua vazio |
| Category | `Water` → `WATER METER`; `BESS Production`, `MAO` e `Software` são novos; `0` e `#N/A` ficam vazios |
| Cost Center | Incluir 7 códigos: `3201015`, `1102001`, `1202023`, `2201006`, `3201011`, `1101001`, `2201003` |
| Demand | Incluir `MRP`, `New Energy` e `AP`; `SAMPLES` → `Sample`; `MTS` não entra, pois é tipo de demanda |
| Requester | `JESSICA - PCM` → `PCM - JESSICA`; `R&D` → `R&D -`; `R&D - BRENO` → `R&D - BRENO CHAVES`; 9 novos |
| Purpose e Group | Incluir `Software` |
| Broker | Paridade (`Ágil` → `ÁGIL`); `PORTO PRIME` é novo; `0` fica vazio |
| Forwarder | Paridade (`Savino Del Bene` → `SAVINO DEL BENE`, `Allog` → `ALLOG`, `DC Logistics` → `DC LOGISTICS`) |
| Incoterm | `0` fica vazio |
| Portos | `NBG` → `NGB`; `SUECIA` é novo; `0` fica vazio |
| Container Type | Paridade (`40 HQ` → `40'HQ`, `40 NOR` → `40' NOR`, `20 GP` → `20'GP`); `40 GP` é novo como `40'GP` |
| Mode | Maiúsculas (`Sea` → `SEA`) |

## Requisitos

1. Preservar cada linha de `B:BA` e `B:AN` em `migration.source_row`. `file_values` guarda as células como estão no arquivo,
   com as letras dele. `raw_values` guarda os valores normalizados nas chaves que as telas leem (layout aprovado em 2026, mais
   `BC` = SI, `BD` = Analyst e `BE` = Group). O `.xlsx` não é alterado.
2. Criar SCs, POs, itens, IPs, alocações e documentos. PO e IP nascem com `source_kind` histórico; item com
   `IMPORTED_SOURCE_ITEM`.
3. Cada linha do Pré com PO vira um item, como na M026. As 531 combinações PO + código repetidas continuam separadas e o
   saldo fica correto porque cada item recebe a sua alocação.
4. Campo do IP: o Pós prevalece sobre o Pré. Os 4 IPs fora do Pós (`039/2026`, `020/2025`, `017/2026`, `INF-004/2025`) usam
   o Pré.
5. `calculateE2e`: T3 real é `actual_port_departure_date` ou, na falta dela, `bl_date`; o ETD não conta mais como data real.
6. Campos que na planilha são fórmula derivada não entram como dado digitado: Alert, Status, Total Price, LT Total, Transit
   Time e Due Storage.
7. Texto em campo de data vira vazio, com registro na Qualidade.
8. A carga registra auditoria e pendências de Qualidade, roda numa transação única e recusa repetir o mesmo hash com a mesma
   versão de mapeamento.

## Restrições

- Somente em `erp_po_totvs_hml`; o carregador recusa outro banco. Produção só depois de aprovação e de um plano próprio,
  porque lá já existe o lote antigo.
- Backup verificado antes de apagar a simulação e de aplicar a carga.
- Um novo layout de planilha entra pelo mapeamento de cabeçalhos do carregador: as telas continuam lendo `raw_values` nas
  mesmas chaves, sem conhecer a versão do arquivo.
- Texto novo de tela vai para `pt-BR.ts`, `en.ts` e `zh-CN.ts`.
- Os gatilhos de fornecedor, saldo e ciclo de vida não são desativados. Alocações entram com a PO ativa; o ciclo de vida muda
  depois.

## Critérios de aceite

| Verificação | Esperado |
|---|---|
| Linhas de origem | 7.639 de Pré + 220 de Pós = 7.859 |
| POs | 366, com número de 6 dígitos: 37 `CANCELLED`, 218 `CLOSED`, 111 `ACTIVE` |
| Itens | 7.553, dos quais 670 cancelados |
| IPs | 224 |
| Alocações | 6.018 |
| Status por IP do Pós | Igual à planilha nos 220 |
| Qualidade | 3 POs sem fornecedor, 86 linhas sem PO, a linha HEXING da 18751, SCs com 2 fornecedores e datas inválidas |
| `#N/A` e `0` | Nenhum nos campos operacionais tratados |
| Repetição | Segunda execução responde "já promovido" sem gravar |
| Telas | Carteira, Carteira por produto, End to End, detalhe de PO e IP e `/source-audit` abrem com o volume real no Preview |
| Testes | API, web, type-check, lint e build passando; testes do carregador cobrindo as regras acima |

## Fora do escopo

- Produção e Pull Request para `main`, antes da aprovação no Preview.
- Abas End-to-End, Import Clearance Estimations, Validação de Impostos, Ex-Tarifário, NCM, Diferimento de ICMS e Tabelas.
- Fines, Storage e Demurrage.
- Várias SCs por PO como modelo de dados.
- Integração com Protheus.

## Plano

1. Regra do T3 com testes.
2. Migration M075: `documents_ok_date` e quantidade de contêiner decimal no IP; `analyst` e `si_number` na PO; `file_values`
   na linha de origem; entidade `ANALYST`; solicitante opcional na SC; preço sem moeda em item importado. Ajuste de rotas,
   formulários e dicionários.
3. Colunas novas e rótulos de Qualidade nas telas de auditoria.
4. Carregador: transformação pura, testes, relatório de simulação e `--apply` só no HML.
5. Backup, limpeza da simulação, ensaio em cópia restaurada e conferência.
6. Aplicação no HML, publicação da API e do web e validação no Preview.
7. Associação do T0 pela SC, com a planilha MRP (feita).

## Resultado no HML (2026-10-30)

| Verificação | Resultado |
|---|---|
| Linhas de origem | 7.859 (7.639 Pré + 220 Pós) |
| SCs | 364, das quais 21 sem solicitante |
| POs | 366: 37 `CANCELLED`, 218 `CLOSED`, 111 `ACTIVE`; 3 MTS e 363 Não MTS; 316 vinculadas a uma SC |
| Itens | 7.553, dos quais 670 cancelados e 78 com preço sem moeda |
| IPs e alocações | 224 IPs, 6.018 alocações, 496 vínculos PO–IP |
| Documentos e custos | 222 invoices, 185 NFs, 323 custos |
| Qualidade | 174 pendências: 86 `MISSING_PO`, 78 `PRICE_WITHOUT_CURRENCY`, 4 `SC_MULTIPLE_SUPPLIERS`, 3 `PO_WITHOUT_SUPPLIER`, 2 `INVALID_DATE`, 1 `PO_IP_SUPPLIER_DIVERGENCE` |
| Conciliação | Total por PO igual à planilha nas 366; status calculado igual à planilha nos 224 IPs |
| Repetição | Recusada com `ALREADY_PROMOTED` |

Pontos encontrados pelos testes com o volume real e já corrigidos:

- A lista de IPs levava 8 s, porque varria as linhas de origem para cada IP; com o índice da M076 leva 53 ms.
- O follow-up da PO 030201 levava 6,2 s, porque recalculava as referências de preço e descrição para cada produto; agora leva
  164 ms.
- A exportação de produtos e do End to End falhava com a base completa (6.882 linhas, limite de 5.000); o limite passou a 30.000
  linhas e a exportação completa leva 8 s.

Reconferência: `verify-follow-up-load.mjs` concilia o banco com o relatório da carga, e `accept-follow-up-load.mjs` exercita as
rotas reais (listas, edição de PO e IP históricos, correção de fornecedor, distribuição de saldo, reabertura de PO, preenchimento
de moeda e exportações), desfazendo cada alteração.

Divergências que ficam registradas: em 3 IPs (`H-CWB008/2026`, `H-CWB009A/2026` e `H-CWB009B/2026`) o Due Storage da planilha é
de 4 dias, enquanto o sistema calcula 9.

## Recarga de 2026-11-12

Pedido do usuário: dados atualizados e sem os testes no HML, para testar a auditoria e a criação de IP com invoices reais
(`docs/PLANO_INVOICE_IP_AUDITORIA_DISTRIBUICAO.md`, etapa 0). Arquivos: `Follow Up Import 2026 (4).xlsx` (SHA-256
`46086299ce155d11a8d3d7098dc513c7819bc8783b2476dc63fe16fda1a9e962`) e `FUP POS - MRP (1).xlsx` (SHA-256
`1499264c5a55c99b443f0c43447c3e0f580553678f1b0cb84ae90b92bd5bd3a3`). O layout das abas Pré e Pós é o mesmo da primeira carga.

| Tema | Decisão do usuário |
|---|---|
| Limpeza | Apagar todas as POs, IPs e SCs do HML, inclusive os de teste; manter os cadastros |
| Carga anterior | Linhas de origem, pendências e revisões de qualidade dela saem com a limpeza; o lote fica como histórico |
| D-FLOW01/2026 | A aba Pós traz `0` como fornecedor; fica D-FLOW, como na primeira carga |
| IRAPTOR, LDA (PO 033312) | Registrado sem código EX, salvo se já tiver um: tem, é o EX000799 da carga da lista de fabricantes |

| Verificação | Antes | Depois |
|---|---|---|
| Linhas de origem | 7.859 | 8.160 (7.938 Pré + 222 Pós) |
| SCs | 365 | 376 + 1 criada pelo T0 (020328) |
| POs | 367 | 382: 37 `CANCELLED`, 235 `CLOSED`, 110 `ACTIVE` |
| Itens | 7.749 | 7.906, 19 com preço sem moeda |
| IPs e alocações | 225 e 6.214 | 233 e 6.324 |
| Pendências de qualidade | 174 | 66: 32 `MISSING_PO`, 19 `PRICE_WITHOUT_CURRENCY`, 8 `INVALID_DATE`, 4 `SC_MULTIPLE_SUPPLIERS`, 2 `PO_WITHOUT_SUPPLIER`, 1 `PO_IP_SUPPLIER_DIVERGENCE` |
| T0 | 144 SCs e 6.299 linhas | 144 SCs e 6.301 linhas (127 pela coluna `Q`, 17 pela PO) |
| Estimativas de desembaraço | 177 IPs | 183 IPs |

O aceite pelas rotas reais e a conferência do T0 passaram. A alocação criada e liberada pelo aceite ficava `CANCELLED` na
tabela e foi apagada com a aprovação do usuário. Fica registrada uma divergência da planilha: o IP `H-CWB010A/2026` está sem
Status (o sistema calcula AGUARDANDO EMBARQUE). Detalhes, backup e rollback em `deploy/hostinger/README.md`.

## Recarga de 2026-12-14

Pedido do usuário: atualizar o HML com o Follow Up mais recente. Arquivo: `Follow Up Import 2026 (2).xlsx` (SHA-256
`eddd57711865f95191b841fb2dd2854fe658b57a6cfde43a90e4730973f92b3d`). O T0 usou o mesmo `FUP POS - MRP (1).xlsx` da recarga
anterior. A aba Pré trocou de lugar as colunas `PO Totvs` e `PO Date`; o carregador lê pelo cabeçalho.

| Tema | Decisão do usuário |
|---|---|
| `ELETRA FILIAL` (POs 034695 e 034696) | Criar o importador, só com o nome |
| IP 037A/2026 (`ZLINK` na aba Pós) | Fica HEXING, como a PO 029720 e a aba Pré |
| NEXARA, AETHERFORG, CHRONIX, ECHOSPHERE, JIAHONG XIE, HONG KONG | Criar os seis, sem código EX |
| Anotações em `Demand`, `#VALUE!`, `POL` no porto, data no tipo de contêiner, `DHL` no Incoterm | Ficam vazios; a célula continua em `file_values` |
| Demais valores novos de lista | Entram no cadastro |

| Verificação | Resultado |
|---|---|
| Linhas de origem | 8.512 (8.259 Pré + 253 Pós) |
| POs | 420: 45 `CANCELLED`, 258 `CLOSED`, 117 `ACTIVE`; 4 MTS |
| Itens, IPs e alocações | 8.233, 256 e 6.864 |
| SCs e documentos | 405 (com a 020328, criada pelo T0) e 465 |
| Pendências de qualidade | 44: 26 `MISSING_PO`, 10 `INVALID_DATE`, 5 `SC_MULTIPLE_SUPPLIERS`, 2 `PO_WITHOUT_SUPPLIER`, 1 `PO_IP_SUPPLIER_DIVERGENCE` |
| T0 | 144 SCs e 6.306 linhas (127 pela coluna `Q`, 17 pela PO) |
| Estimativas de desembaraço | 204 IPs |

A trava de repetição do T0 passou a contar só a auditoria posterior à última carga do Follow Up: a auditoria sobrevive à
limpeza e recusava a mesma planilha MRP.

Diferenças das conferências, sem alteração no sistema:

- `Z-027G/2026` está `WAITING PRODUCTION` na planilha e tem BL Date de 27/11/2026, por isso aparece como AGUARDANDO CHEGADA.
- A PO 031362 tem 53 linhas nesta planilha; `verify-commercial-plan-dates.mjs` ainda espera as 51 da primeira carga.
- O aceite não achou item com preço sem moeda para testar o preenchimento de moeda: a planilha não tem mais nenhum.

## Data do plano comercial (T0)

**Carga dentro da plataforma (2026-12-18).** A carga única por script abaixo deixou de ser o único caminho: Master e Administrador carregam a planilha MRP em Cadastros > Cargas de referência (tipo `MRP_PLAN`, M084; só a aba `Status PO's` e as colunas `PO`, `RECEBIMENTO PLANO` e `SC`, lidas pelo nome do cabeçalho). A carga guarda as linhas e nunca altera SCs nem POs gravadas; ao criar uma SC em `/pcm`, ao importar SCs do Protheus (`mata110`) e ao criar uma PO, a tela sugere a data pela SC e, na falta dela, pela PO, só em campo vazio. Especificação em `docs/superpowers/specs/2026-12-18-mrp-plan-load-design.md`.

Arquivo: `FUP POS - MRP.xlsx`, aba `Status PO's`, SHA-256 `af53694122423aedcbe34649e4062a605081427fc56b0e901fabf31ef98544bf`.
Carregador: `deploy/hostinger/import-commercial-plan-dates.py`; conferência: `deploy/hostinger/verify-commercial-plan-dates.mjs`.

| Tema | Decisão do usuário |
|---|---|
| Fonte de verdade | O Follow Up manda nas POs e SCs; o MRP só fornece a data de recebimento do plano comercial |
| Chave e data | SC na coluna `Q`, data na coluna `J` |
| Onde fica | No cadastro da SC. Como o End to End lê o produto, a data é copiada para os produtos da SC, como faz a edição da SC |
| Prazo do T0 | Necessidade − 4 meses + 4 dias, meta de 8 dias, como na aba `End-to-End`. A coluna `P` (5 meses antes, dia 5) não é usada |
| SC fora da coluna `Q` | Recebe a data que a sua PO tem na planilha, no cadastro da SC e nas linhas dela. A SC do Follow Up não muda |
| SC 020328 | Não existia: a PO 031362 está sem SC no Follow Up. A SC foi criada e ligada à PO e às suas 51 linhas |
| SC 019725 | Duas datas: cada linha fica com a da sua PO (029570 = 05/07/2026, 029165 = 17/07/2026), e o cadastro da SC com 05/07/2026, da PO com mais linhas |
| Linha cancelada da PO 030243 | Duas SCs com datas diferentes: fica com a data da PO, 10/08/2026 |

Resultado no HML: 144 SCs (127 da coluna `Q` e 17 pela PO) e 6.299 das 7.553 linhas de PO com data; no End to End, 5.856 das 6.882
linhas têm T0 e 3.317 têm o total calculado. Ao entrar no cadastro, a data da SC 015237 alcançou também uma linha cancelada da PO
026338, que não está no MRP. As SCs 012610, 014746, 019186 e 020118 só receberam a data no cadastro: suas linhas já tinham data pela
outra SC da célula. A carga passou com
todos os gatilhos ativos: as POs encerradas e canceladas reabrem na transação e voltam com os mesmos dados de ciclo de vida. Repetir
é recusado com `ALREADY_PROMOTED`, e a carga não substitui datas já gravadas.

Ficam sem T0 por falta de fonte: 1.254 linhas, sendo 36 sem SC: 359 de Curitiba e Fortaleza, 235 da Matriz com necessidade anterior a
2026 ou vazia e 660 da Matriz em 2026 ou 2027. A base da planilha filtra necessidade 2026 e 2027, Matriz, sem canceladas, Josivan e
os PCM exceto Lucas Viana, Odilano e Kevin. Das 1.254, 429 são linhas ativas em 65 POs abertas. O usuário decidiu deixar essas linhas
sem T0 por enquanto e tratar a fonte depois.

Das 221 SCs sem data, só 27 têm todas as linhas canceladas no Follow Up; 16 têm parte cancelada e 178 não têm cancelamento. Nenhuma
delas está na aba `Base Comex` do MRP: 186 caem nos filtros de importadora, necessidade ou solicitante, 6 são SCs recentes e a 014350
está ligada à PO 023218, que a planilha retira.

Comparação com a aba `End-to-End` do Follow Up (2026-10-30): a coluna `N` é um `XLOOKUP` exato da SC na coluna `Q` do mesmo
`FUP POS - MRP.xlsx`, com as mesmas 127 SCs. Nas 7.403 linhas da aba, 6.132 têm a mesma data no sistema e nenhuma tem data só na aba.
O sistema tem 124 datas a mais (73 linhas com duas SCs na célula, que o `XLOOKUP` não acha, e 51 da PO 031362), e uma linha difere:
a PO 029165, em que a aba pega a primeira ocorrência da SC 019725 e o sistema usa a data da PO, por decisão do usuário. A aba
`Versão MRP` não serve de fonte: a data dela só bate com a coluna `J` em 25 de 301 linhas.

Depois da regra do `+4` e da data pela PO, nas linhas em que aba e sistema têm T0, as 5.697 com a mesma data têm prazo, dias e atraso
iguais aos da aba, sem nenhuma divergência. A única data diferente segue sendo a da PO 029165. As 11 últimas linhas da aba estão sem
o prazo na coluna `M`, porque a fórmula não foi estendida até elas.

Divergências registradas, sem alteração no sistema:


- O Follow Up tem a PO 018737 na SC 012968, e o MRP e o TOTVS têm a 019460. O mesmo ocorre na SC 020326: 032030 no Follow Up, 031346
  no MRP. A data entrou pela SC.
- Nas SCs 020103 e 020161 a data do plano é posterior à aprovação da SC no Follow Up, e 5 linhas têm T1 negativo. Na 020161, a
  aprovação do Follow Up é 04/08/2026 e a data da SC no TOTVS é 04/09/2026.
- 2.288 linhas de PO com T0 (1.929 no End to End) não têm aprovação da SC no Follow Up: são 38 POs, todas encerradas ou canceladas.
  Nelas T1, T2 e o total do End to End ficam "sem dado". A coluna `L` do MRP é a data da SC, não a aprovação, e não foi usada.
