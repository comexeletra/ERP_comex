# Roteiro de teste do processo T0–T5 e do ciclo de vida da PO (HML)

Teste manual no HML com a PO **022822**, dividida em dois IPs. O desenho e o plano estão em `docs/superpowers/specs/2026-12-17-hml-teste-processo-design.md` e `docs/superpowers/plans/2026-12-17-hml-teste-processo.md`. Os valores abaixo são os do histórico da planilha Follow Up, lidos do HML em 2026-12-17 antes da limpeza: são o gabarito. Onde a tela pedir algo que o histórico não traz (por exemplo, centro de custo), use um valor razoável e anote em "Observações" da etapa.

## Antes de começar

1. A limpeza do HML foi feita e confirmada (foto `depois-limpeza` sem POs, IPs nem SCs).
2. Entre como **Master** (ele cria, cancela, reativa e restaura) e, para a visão do dia a dia, como um papel de Importação.
3. Importadora: `ELETRA INDUSTRIA E COMERCIO DE MEDIDORES ELETRICOS L`. Fornecedor: NANJING HEXING (vem da SC).
4. As fotos e o diff são rodados na VPS (peça a quem tem acesso ou avise o Claude a cada etapa).

**Gabarito da PO 022822** (Não MTS, analista GABRIELA, SI 720, moeda CNY, solicitante PCM - RUDINICK, SC 014213):

| | Linha 1 | Linha 2 |
|---|---|---|
| Produto | `5134001820` | `5901017704` |
| Descrição | TRANSCEIVER PARA COMUNICACAO DE DADOS SEM FIO (RECEPCAO, CONVERSAO E TRANSMISSAO), DIGITAL, EMISSOR DE RADIO FREQUENCIA | FERRAMENTA MANUAL DO TIPO GRAMPO SARGENTO (BAT-TOOL - FERRAMENTA DE SUBSTITUICAO DE KIT DE BATERIA (RELIGADOR) - HXD820) |
| NCM | 85176272 | 82055900 |
| Quantidade × preço | 177 × 117,17 | 250 × 243,70 |
| IP | NH-003/2026 | NH-004/2026 |

| Data | NH-003/2026 | NH-004/2026 |
|---|---|---|
| Plano comercial recebido (T0) | 2026-01-07 | 2026-01-07 |
| Necessidade | 2026-05-01 | 2026-05-01 |
| Aprovação da SC (T1) | 2026-02-05 | 2026-02-05 |
| Envio da PO / aprovação (T2) | 2026-02-10 / 2026-02-12 | 2026-02-10 / 2026-02-12 |
| ETD / BL date (T3) | 2026-03-27 / 2026-03-30 | 2026-03-27 / 2026-03-30 |
| Chegada efetiva (T4) | 2026-05-20 | 2026-05-12 |
| DUIMP (registro) | 26BR0000666910-8 · 2026-05-20 | 26BR0000596602-8 · 2026-05-13 |
| Desembaraço · canal | 2026-05-20 · Verde | 2026-05-13 · Verde |
| Entrega efetiva (T5) | 2026-05-27 | 2026-05-21 |

Dados do IP: modal SEA, FOB, porto NGB → PEC, forwarder SAVINO DEL BENE, despachante ÁGIL. NH-003: BL SDBLBS593280, contêiner CGMU544468/0 (40' NOR, 0,5), invoice PW2026003, NF 9988. NH-004: BL SDBLBS593289, contêiner MSMU631619/0 (40' HC, 1), invoice PW2026004, NF 9893. Os totais de invoice, frete e impostos do histórico são do IP inteiro, que leva outras POs: no teste a invoice só tem as linhas desta PO (CNY 20.739,09 em NH-003 e CNY 60.925,00 em NH-004) e frete e impostos não entram na comparação.

## Como comparar

- **Foto por etapa** (na VPS, pasta `/root/claude-hml-reset-20261217`, com `ERP_API_RELEASE_DIR=/opt/import-erp/apps/api/hml-release-487d095`): `node --max-old-space-size=256 --env-file=/etc/import-erp/homologation-db.env hml-test-snapshot.mjs take <etapa>`; grava `hml-snapshot-<etapa>.json` com a contagem de cada tabela e as listas de POs, IPs e SCs.
- **Diferença entre etapas:** `node hml-test-snapshot.mjs diff hml-snapshot-t1.json hml-snapshot-t2.json` mostra só o que mudou.
- **Estado anterior:** o banco `erp_po_totvs_hml_antes_teste` guarda o HML como estava antes da limpeza (somente leitura). Para ver a PO original: `psql -U postgres -d erp_po_totvs_hml_antes_teste -c "SELECT * FROM procurement.purchase_order WHERE external_number = '022822'"`.
- **Na plataforma:** compare as telas Pré embarque · POs, Pós embarque · IPs e End to End com as tabelas acima.
- Anote cada divergência em "Esperado × obtido" da etapa: valor esperado, valor obtido e tela.

## T0 · Plano comercial

- **Tela:** Solicitações de Compra (`/pcm`) e, na PO, o campo "Data de recebimento do plano comercial".
- **Quem:** Comercial entrega o plano; o PCM registra.
- **Preencher:** recebimento do plano 2026-01-07 e a necessidade 2026-05-01 dos produtos. Se a planilha MRP já foi carregada em Cadastros > Cargas de referência (Master ou Administrador, aba `Status PO's`), ao digitar o número da SC nova, ao importar SCs do Protheus e ao criar a PO a plataforma sugere a data do plano pela SC ou, na falta dela, pela PO; a sugestão só preenche campo vazio e pode ser alterada. A SC ou a PO que não está na planilha fica sem sugestão, e uma data já gravada nunca é trocada pela carga.
- **Conferir:** no End to End o T0 vence 4 meses antes da necessidade mais 4 dias (2026-01-05); o recebimento em 2026-01-07 fecha a etapa.
- **Foto:** `hml-test-snapshot.mjs take t0`
- Esperado × obtido: ______

## T1 · Aprovação da SC

- **Tela:** Solicitações de Compra (`/pcm`).
- **Quem:** PCM.
- **Preencher:** há duas vias. (1) Importar do Protheus: na seção "Importar SCs do Protheus" suba `mata110.xlsx`; a tela mostra a Filial lida, a emissão (2026-02-05) e a necessidade (2026-04-25). Escolha a importadora (da próxima vez a tela lembra por Filial), o fornecedor EX000219 (HEXING) e o solicitante PCM - RUDINICK para `rudnick.pinheiro` (também lembrado), e importe. (2) Digitar na seção "Cadastrar SC". Nas duas, depois edite a SC e informe "Data de aprovação da SC" 2026-02-05 (a importação não traz aprovação nem plano comercial).
- **Conferir:** a aprovação fecha o T1; a SC aparece ligada à PO depois do T2 e passa o fornecedor (HEXING) para a PO.
- Observação: a listagem de SC do Protheus (`mata110.xlsx`) mostra necessidade 2026-04-25, enquanto o histórico dos itens da PO tem 2026-05-01. Anote qual valor a tela mostra no T0; a necessidade da SC (2026-04-25) agora é gravada na própria SC e aparece na lista; a dos itens da PO continua separada.
- **Foto:** `hml-test-snapshot.mjs take t1`
- Esperado × obtido: ______

## T2 · Emissão da PO

- **Tela:** Carteira de POs → "Cadastrar PO" (`/purchase-orders/new`).
- **Quem:** Comex.
- **Preencher:** suba a planilha da PO (`022822 esse.xlsx`, export "Listagem do Browse" do Protheus; o upload mostra "(Listagem Browser)" na ajuda). Ela não traz CNPJ: escolha a importadora na tela; a SC 014213, achada para essa importadora, é ligada na hora (se ainda não existir, a tela oferece criá-la). Ao escolher a importadora a SC é ligada; a PO herda importadora, fornecedor, número e solicitante da SC, e a necessidade dos itens vem da SC (2026-04-25, editável). A "Data da PO" vem da coluna "Data Emissao" da planilha (2026-02-10) e pode ser editada; sem planilha, fica em branco e a plataforma grava a data do cadastro. O fornecedor da SC prevalece: se for diferente do arquivo (EX000219), a tela avisa e você escolhe "Fornecedor da SC" (padrão) ou "Fornecedor do arquivo" (que atualiza o fornecedor da SC, com histórico). O arquivo já traz as duas linhas, o fornecedor EX000219 e o centro de custo 1202027. Depois informe o tipo de demanda **Não MTS**, o analista GABRIELA, "Data de aprovação da PO" 2026-02-12 e "Data de envio da PO" 2026-02-10.
- **Conferir:** a PO aparece ativa na carteira com 2 itens e saldo 177 e 250; o fornecedor vem da SC; a Data da PO vem preenchida com 2026-02-10 e uma data futura é recusada; o T2 fecha com a data de envio.
- **Foto:** `hml-test-snapshot.mjs take t2`
- Esperado × obtido: ______

## T3 · Produção na HQ e embarque

- **Tela:** na PO, "Novo IP" e "Distribuir quantidade"; Auditoria de invoice (`/invoices/audit`) para a invoice.
- **Quem:** HQ (Não MTS) produz; o Comex registra o IP.
- **Preencher:** IP NH-003/2026 com a linha 1 (177) e IP NH-004/2026 com a linha 2 (250); ETD, BL date e BL do gabarito; invoice pela auditoria (se não houver o arquivo real, registre sem invoice e anote).
- **Conferir:** saldo dos dois itens vai a 0; cada IP mostra só a sua linha; o T3 termina na BL date (a saída efetiva do porto, quando houver, vale mais que a BL date).
- **Foto:** `hml-test-snapshot.mjs take t3`
- Esperado × obtido: ______

## T4 · Transporte

- **Tela:** dados do IP em Pós embarque · IPs.
- **Quem:** transportadora (SEA); o Comex registra.
- **Preencher:** modal SEA, "Chegada efetiva (Arrival)" 2026-05-20 em NH-003 e 2026-05-12 em NH-004.
- **Conferir:** a chegada fecha o T4; o status do IP passa de AGUARDANDO EMBARQUE para AGUARDANDO CHEGADA (BL) e depois para a chegada, e é calculado só pelas datas.
- **Foto:** `hml-test-snapshot.mjs take t4`
- Esperado × obtido: ______

## T5 · Desembaraço e entrega

- **Tela:** dados do IP em Pós embarque · IPs.
- **Quem:** pós-embarque.
- **Preencher:** DUIMP e "Registro da DUIMP" do gabarito, "Canal aduaneiro" Verde, data de desembaraço, NF, e "Entrega efetiva" 2026-05-27 (NH-003) e 2026-05-21 (NH-004).
- **Conferir:** o IP vira ENTREGUE; no End to End a PO fecha o fluxo com a entrega do segundo IP; Pré embarque, Pós embarque e End to End mostram a PO com os dois IPs entregues, como no histórico.
- **Foto:** `hml-test-snapshot.mjs take t5`
- Esperado × obtido: ______

## Ciclo de vida da PO

Os estados da PO são ativa, encerrada, cancelada e excluída da carteira. Toda transição pede um motivo e grava auditoria. Os botões estão no "Ciclo da PO" da tela da PO. Cancelar e excluir exigem que a PO não tenha distribuições ativas: faça os passos 1 a 3 na PO 022822, depois de terminar o T5, e os passos 4 a 7 numa PO auxiliar sem IP (por exemplo, `TESTE-CICLO-01`, uma linha qualquer).

1. **Cancelar ou excluir com IP ativo** (PO 022822): "Cancelar PO" e "Excluir da carteira" recusam com `PO_HAS_ACTIVE_ALLOCATIONS` ("Cancele ou encaminhe as distribuições ativas pelos IPs antes…").
2. **Encerrar PO:** a PO vira encerrada, aparece o aviso "PO encerrada: alterações e novas alocações estão bloqueadas" e editar item ou distribuir quantidade é recusado.
3. **Reabrir PO:** volta a ativa e as edições voltam. "Reabrir PO" numa PO ativa recusa com `PO_NOT_CLOSED`; "Encerrar PO" ou "Cancelar PO" numa PO encerrada recusa com `PO_NOT_ACTIVE`.
4. **Cancelar PO** (auxiliar): vira cancelada, some do filtro padrão e aparece em "Status do ciclo" → Canceladas; fica para consulta.
5. **Reativar PO:** só Master e Administrador (`purchase-orders.lifecycle.manage`); volta a ativa. Um papel de Importação não vê o botão; numa PO que não está cancelada, `PO_NOT_CANCELLED`.
6. **Excluir da carteira** (auxiliar): sai da carteira ativa e dos números; os dados e vínculos históricos ficam; aparece em "Status do ciclo" → Excluídas.
7. **Restaurar PO:** só Master e Administrador; volta a ativa; numa PO que não está excluída, `PO_NOT_DELETED`. Depois de excluída, o número da PO não pode ser criado de novo, só restaurado.
8. **Remover item:** com distribuição ativa, `PO_ITEM_HAS_ACTIVE_ALLOCATIONS`; sem ela, o item sai da PO e o histórico fica.
9. **Atualizar PO pela planilha TOTVS:** só descrição, quantidade, preço e moeda mudam, numa transação auditada; "Conferir diferenças" mostra o que muda antes de aplicar.
10. **Ciclo do IP:** repita encerrar, reabrir, excluir e restaurar num IP e anote os bloqueios que a tela mostrar.

Conferência por foto: tire a foto `ciclo` ao fim e compare com `t5`; a PO auxiliar aparece só enquanto não estiver excluída, e o número de POs, itens e linhas de auditoria bate com o que você fez.

Esperado × obtido:

| Passo | Esperado | Obtido |
|---|---|---|
| 1 | `PO_HAS_ACTIVE_ALLOCATIONS` | |
| 2 | PO encerrada e edição bloqueada | |
| 3 | PO ativa; `PO_NOT_CLOSED` / `PO_NOT_ACTIVE` nos casos acima | |
| 4–7 | cancelada → ativa → excluída → ativa | |
| 8–10 | conforme acima | |

## Ao terminar

- Tire a foto `fim` e compare com `antes-limpeza` (HML anterior, `erp_po_totvs_hml_antes_teste`) e com `t5`.
- Registre as divergências e as dúvidas de tela por etapa; elas viram correções na plataforma ou no guia (`/onboarding`).
