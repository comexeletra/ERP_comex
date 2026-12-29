# Tarefa: Status informado do IP acompanha as datas

## Objetivo

O Status informado do IP (`imports.import_process.logistics_status`) passa a acompanhar as datas do IP, como o Status calculado já faz. Hoje o NH-003/2026 mostra Status DESEMBARAÇO (tem BL, chegada e desembaraço) com Status informado WAITING ARRIVAL, e o filtro "Status" da lista de IPs, que lê o campo informado, diverge do que a tela mostra. Pedido do usuário em 2026-12-29.

## Regra (decisão do usuário)

| Datas do IP | Status informado |
|---|---|
| Entrega (`delivery_date`) | `DELIVERED` |
| BL e chegada (`bl_date`, `arrival_date`) | `CUSTOMS CLEARANCE` |
| BL, sem chegada | `WAITING ARRIVAL` |
| Nenhuma das anteriores | manual: `WAITING PRODUCTION` ou `WAITING SHIPMENT` |

- Apagar uma data volta o status para a regra da linha anterior.
- A regra espelha `shipmentStatus` (o Status calculado): entrega vence tudo; chegada só conta com BL. Chegada sem BL cai em "Nenhuma" (manual), como o calculado, que mostra Aguardando embarque. Isso corrige a frase "a mais avançada vale" da primeira versão (decisão minha, 2026-12-29, para os dois status nunca divergirem).
- Os valores manuais são três (decisão do usuário, 2026-12-29): `CANCELLED`, `WAITING PRODUCTION` e `WAITING SHIPMENT`. `CANCELLED` não é derivado das datas: IP cancelado mantém o valor e a regra não se aplica (M059 impede `CANCELLED` em IP ativo; M067 exige `NULL` na reativação).
- O Status calculado (`shipmentStatus` e `shipmentStatusSql`) não muda: ele já deriva das mesmas datas.

## Antes do BL e o cancelamento (decisões minhas, a confirmar)

"Aguardando produção" e "Aguardando embarque" têm as mesmas datas (nenhuma); só o campo informado os separa. Por isso, sem BL, chegada nem entrega, a pessoa escolhe entre `WAITING PRODUCTION` e `WAITING SHIPMENT` (como hoje). Valor antigo que contradiz as datas (por exemplo `WAITING ARRIVAL` sem BL) vira `WAITING SHIPMENT`; campo vazio continua vazio.

`CANCELLED` hoje não pode ser gravado pelo campo: a API responde 409 `GUIDED_CANCELLATION_REQUIRED`, porque cancelar um IP libera e encaminha as POs (cancelamento guiado, com motivo). Então o campo passa a listar as três opções manuais, e escolher `Cancelled` abre o cancelamento guiado em vez de só salvar o valor (o campo só vira `CANCELLED` quando o cancelamento é concluído). Como o IP com datas tem o campo somente leitura, ele continua sendo cancelado pelo botão "Cancelar IP" que já existe.

## Requisitos

1. Em qualquer gravação de IP ativo (tela do IP, edição das datas pós-embarque, invoice, cargas), o `logistics_status` gravado segue a tabela acima.
2. Na tela do IP, com BL, chegada ou entrega, o campo Status informado aparece somente leitura com o valor derivado; sem elas, mostra `WAITING PRODUCTION`, `WAITING SHIPMENT` e `CANCELLED` (este abre o cancelamento guiado).
3. Um ajuste único no HML acerta os IPs existentes (por exemplo NH-003 e NH-004 da PO 022822).
4. Textos novos nos três idiomas (`pt-BR.ts`, `en.ts`, `zh-CN.ts`).

## Restrições

- Valores trocados com a API ficam em português/inglês como estão (`WAITING ARRIVAL` etc.); só a exibição é traduzida.
- Não alterar o ciclo de vida do IP (M067), a regra de cancelamento (M059) nem o cálculo de `shipmentStatus`.
- Migration aplicada só no HML (`erp_po_totvs_hml`), ensaiada com `ROLLBACK`; nenhuma escrita em produção.
- Carga histórica do Follow Up: a coluna Status da planilha passa a valer só para IP sem BL, chegada e entrega.

## Abordagens consideradas

1. **Gatilho no banco (recomendada):** um `BEFORE INSERT OR UPDATE` em `imports.import_process` calcula o campo a partir das datas. Um único ponto cobre todos os caminhos de gravação (há pelo menos seis `UPDATE` em `operations.ts` e `followup.ts`, mais cargas). Custo: uma migration (M085) e o ajuste dos dados existentes na mesma migration.
2. **Código da API:** recalcular em cada rota que grava IP. Sem migration, mas cada caminho novo ou carga em SQL pode esquecer a regra e voltar a divergir.
3. **Só na tela:** mostrar o valor derivado sem gravar. Não conserta o filtro da lista nem exportações que leem o campo.

## Critérios de aceite

- Cada linha da tabela (e apagar a data) é coberta por teste do gatilho/da função, inclusive `CANCELLED` intacto e IP reativado com `NULL`.
- Teste de paridade: o campo gravado coincide com o `status` de `shipmentStatus` para todo IP ativo, exceto "Aguardando produção"/"Aguardando embarque".
- Teste web: campo somente leitura com datas; três opções sem datas, com `CANCELLED` abrindo o cancelamento guiado; chaves nos três dicionários.
- No HML, após a migration, NH-003 e NH-004 mostram `CUSTOMS CLEARANCE`; ao informar a entrega (T5) passam a `DELIVERED`.

## Fora do escopo

- Mudar o Status calculado, os painéis ou a rosca de status.
- Mudar a regra de `WAITING PRODUCTION` no cálculo.
- Qualquer escrita em produção.

## Plano

1. Testes do gatilho (banco de teste/HML com rollback) e do formulário.
2. Migration M085 com o gatilho e o ajuste dos IPs existentes; ensaio com `ROLLBACK` no HML.
3. Ajuste da tela do IP (somente leitura/opções) e dos dicionários.
4. Verificação completa, commit em `homologacao`, release HML da API e da web, conferência das rotas.
