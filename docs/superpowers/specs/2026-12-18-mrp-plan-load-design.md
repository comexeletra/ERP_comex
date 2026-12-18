# Tarefa: Carga da planilha MRP (recebimento do plano comercial)

## Objetivo

A data de recebimento do plano comercial (coluna J, "Recebimento Plano", da aba `Status PO's` da planilha MRP) passa a ser carregada dentro da plataforma, não mais por script. Ao criar ou importar uma SC, e ao criar uma PO, a plataforma já preenche a data a partir da última carga, e o analista continua podendo editá-la. Hoje o campo é digitado à mão; a carga histórica de 2026-11 (`import-commercial-plan-dates.py`) cobriu só as SCs que já existiam.

## Abordagens consideradas

- **A. Novo tipo de carga em Cadastros > Cargas de referência (escolhida, 2026-12-18).** Segue o padrão da DATABASE e da lista de fabricantes (M082): o navegador lê a planilha, a API guarda as linhas, e a última carga vale. Não depende de acesso à VPS.
- B. Gravar a data direto nas SCs ao carregar: só serve para SC que já existe; SC nova não ganharia nada. Fica fora.
- C. Manter o script rodado por desenvolvedor: o analista dependeria de outra pessoa todo mês. Descartada.

## Requisitos

1. **Tipo de carga `MRP_PLAN`.** Master e Administrador (`reference-loads.manage`) carregam o arquivo MRP em Cadastros > Cargas de referência, com o mesmo fluxo dos outros tipos: prévia, recusa de linhas inválidas (nada é gravado enquanto houver linha recusada), SHA-256 do arquivo, aviso de "igual à última carga" e carga imutável.
2. **Leitura da planilha, no navegador.** Só a aba `Status PO's`. As colunas são achadas pelo nome do cabeçalho na linha 2 (`PO`, `RECEBIMENTO PLANO`, `SC`; quebras de linha e caixa ignoradas), nunca pela letra. Cabeçalho ausente recusa o arquivo. Só a coluna J é lida; "Geração MRP", versão do MRP e as demais colunas ficam de fora.
3. **Regras das linhas.** Cada linha precisa de data válida e de ao menos a PO ou a SC. Linhas repetidas com a mesma chave e a mesma data (um IP por linha, na mesma PO) valem uma vez. A mesma PO com datas diferentes é conflito: a linha é recusada, com o número da linha da planilha. Uma SC dividida em duas POs pode ter duas datas, uma por PO (decisão da carga histórica, SC 019725); a mesma SC com datas diferentes em linhas que não citam POs diferentes também é conflito. Ajuste de 2026-12-18, depois que a planilha real mostrou a SC 019725 (linhas 274 a 276). Números comparam sem zeros à esquerda (`11413` = `011413`).
4. **Consulta.** `GET /api/v1/reference-loads/mrp-plan?sc=…&po=…` devolve, para uma lista de SCs e/ou POs, a data da última carga e a origem do achado (`SC` ou `PO`). A SC tem prioridade; a PO só é usada quando a SC não está na carga ou quando a SC tem duas datas (a rota marca `ambiguous` e informa a data da PO com mais linhas, e a tela prefere a data da PO consultada) (mesma regra do `--by-po` aprovado na carga histórica). Sem carga ou sem achado, não devolve data. A leitura exige `purchase-requests.read` (quem cria SC e PO).
5. **Preenchimento.** Sempre só sugere, nunca grava sozinha e nunca troca uma data já preenchida:
   - `/pcm`, SC nova: ao digitar o número da SC com a data vazia, preenche "Data de recebimento do plano comercial" e mostra de qual arquivo veio.
   - Importação de SCs do Protheus (`mata110`): cada SC lida recebe a data da carga, mostrada na prévia, e ela vai no corpo de criação só quando existe.
   - Criação de PO: a PO herda a data da SC escolhida; se a SC não tem data, ou a PO não tem SC, usa a carga pela SC e depois pela PO, no campo compartilhado `commercialPlanReceivedDate`.
6. **Sem sobrescrever.** A carga não altera SCs nem POs já gravadas. Preencher SCs antigas sem data não faz parte desta tarefa.
7. **Idiomas.** Todo texto novo nos três dicionários (pt-BR, en, zh-CN).

## Restrições

- Padrões de M082: tabela de linhas própria, ligada à carga, imutável por gatilho; `kind` ganha `MRP_PLAN` por migration nova (M084), aplicada só no HML, com backup e ensaio com ROLLBACK antes.
- A carga MRP não altera o catálogo e não toca em `procurement.*`. O Follow Up continua mandando nas POs e SCs; a planilha MRP só fornece esta data.
- Funções de `lib/` que geram texto recebem `m: Messages`; módulos de `lib/` não importam valores uns dos outros.
- Web e API sobem juntas (rota nova). O teste de contrato web × API usa a mesma função de montagem do corpo.

## Critérios de aceite

- A planilha real (`FUP POS - MRP (1).xlsx`, local, não publicada) é lida; o número de SCs e POs distintos bate com o da carga histórica documentada em `docs/PLANO_CARGA_HISTORICA_PLANILHA.md`.
- Cabeçalho ausente, data inválida, conflito de datas e carga sem linhas são recusados com mensagem clara; carga com linha recusada não grava nada.
- A prévia e a carga de um arquivo igual à última carga avisam que nada mudou.
- A consulta devolve a data pela SC, a data pela PO quando a SC não está na carga, e nada nos demais casos; números com e sem zeros à esquerda casam.
- Em `/pcm`, SC nova com data vazia recebe a sugestão; data já digitada não é trocada. Na importação `mata110` e na criação da PO, idem.
- Uma carga nova passa a valer; as anteriores continuam guardadas e intactas.
- No HML: M084 ensaiada com ROLLBACK e aplicada; a rota real ensaiada com `ROLLBACK`; API e web validadas no domínio estável.

## Fora do escopo

- Colunas "Geração MRP", "SC TOTVS", "PO TOTVS", "Embarque HQ" e a versão do MRP; as abas `Base Comex`, `Solicitacoes de Compras` e as de Livoltek.
- Atualizar SCs e POs já gravadas; qualquer cálculo novo no End to End.
- Carga automática periódica da planilha.

## Plano

1. Teste e leitor da planilha MRP no web (`lib/mrp-plan-xlsx.ts`), com fixture sintético e a planilha real quando existir localmente.
2. Migration M084 e testes de guarda; schema, regras de linhas e rotas de carga/prévia na API para `MRP_PLAN`.
3. Rota de consulta `mrp-plan` e teste de contrato com a web.
4. Painel de Cargas de referência: terceiro cartão, prévia e textos nos três idiomas.
5. Preenchimento em `/pcm` (SC nova), na importação `mata110` e na criação de PO.
6. Roteiro T0–T5 e documentação; verificação completa (type-check, lint, testes, build).
7. Release no HML: backup, M084 com ROLLBACK e depois aplicada, API ensaiada, validação do Preview.
