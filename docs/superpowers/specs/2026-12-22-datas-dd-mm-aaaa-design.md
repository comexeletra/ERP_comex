# Tarefa: datas sempre em dd/mm/aaaa

## Objetivo
Toda data mostrada ou digitada na plataforma usa dd/mm/aaaa, em qualquer idioma e em qualquer navegador. Hoje os campos `<input type="date">` seguem o idioma do navegador (a Data da PO da 022822 foi gravada em 2026-10-02 em vez de 2026-02-10) e as tabelas, filtros e cartões mostram MM/DD/AAAA (`formatUsDate`), o que mistura dois formatos na mesma tela.

Decisão do usuário (2026-12-22): "sim" a "deixar campos de data sempre em dd/mm/aaaa"; alcance escolhido: campos e telas. O Excel exportado não muda.

## Requisitos
1. Novo `components/DateField.tsx`: campo de texto com máscara `dd/mm/aaaa` (teclado numérico, barras inseridas ao digitar, aceita colar `dd/mm/aaaa`, `dd-mm-aaaa` e `aaaa-mm-dd`) e botão de calendário que abre o seletor nativo só para escolher o dia.
   - O valor que entra e sai é sempre ISO (`aaaa-mm-dd` ou vazio): a API, os payloads e os rascunhos não mudam.
   - Texto incompleto ou data inexistente (31/02/2026) não emite valor novo: o campo fica com borda de erro (`aria-invalid`) e `setCustomValidity` com a mensagem do idioma, de modo que o formulário não envia.
   - Aceita `min`, `max`, `required`, `readOnly`, `disabled`, `id`, `name` e `aria-label` como o campo nativo; `min`/`max` também validam o texto digitado.
2. Todo `<input type="date">` de `app/` e `components/` (54 ocorrências em 16 arquivos) passa a usar `DateField`, inclusive os renderizadores genéricos por tipo de campo (`FollowupPanel`, `ProcessPostShipmentPanel`, `PurchaseOrderItemFields`, que leem `field.type === "date"` de `lib/ip-post-shipment-fields.ts` e `lib/po-item-fields.ts`) e os campos somente leitura.
3. `lib/date-format.ts`: `formatUsDate` → `formatDate` (dd/mm/aaaa), `formatUsDateTime` → `formatDateTime` (dd/mm/aaaa hh:mm), `parseUsDate` → `parseDate` (lê dd/mm/aaaa). Os nomes antigos somem (o nome mentiria) e os 13 arquivos que os usam são atualizados. Entrada ISO continua aceita; texto que não é data é devolvido como veio.
4. `lib/date-range.ts` (`formatDateRangeDay`), o calendário do `DateRangeFixed`, `lib/date-tree.ts` (rótulos dos dias e a pesquisa "MM/DD/AAAA, MM/AAAA") e o Follow Up passam a usar dd/mm/aaaa nos três idiomas (formato fixo, não o `Intl` do idioma: em en ele daria mm/dd e em zh-CN aaaa/mm/dd). Os meses por extenso continuam pelo `Intl`.
5. Textos de tela que citam "MM/DD/AAAA" ou o formato (dicas, placeholders, mensagens de data inválida) são atualizados nos três dicionários; o placeholder do campo é `dd/mm/aaaa` (pt-BR), `dd/mm/yyyy` (en) e `日/月/年 dd/mm/yyyy` (zh-CN).
6. Regra nova no AGENTS.md ("Layout e identidade visual"): data na tela sempre dd/mm/aaaa, por `DateField` e `formatDate`, nunca `type="date"` nem `Intl` para data. `docs/PLANO_FILTRO_DATA_HIERARQUICO.md` (linha do "Formato dos dias") é corrigido.

## Restrições
- Valores trocados com a API e gravados continuam ISO; só a exibição e a digitação mudam.
- `lib/` não importa valores de outros módulos `lib/` (testes `node --test` sem extensão); funções que geram texto recebem `m: Messages`.
- Cores só por `var(--…)`, sem `!important`, toda classe nova com regra em `components.css`, e `DateField` sem `title` nativo (usar `Tooltip` onde precisar de dica).
- Os testes antigos não são alterados para passar; os que fixam MM/DD/AAAA (`test/date-range.test.mjs` e os que lerem `formatUsDate`) são atualizados porque a regra de negócio mudou, com o motivo no commit.

## Critérios de aceite (cada um com teste)
1. `formatDate("2026-02-10")` = `10/02/2026`; `formatDateTime` = `10/02/2026 14:30`; `parseDate("10/02/2026")` = `2026-02-10`; `parseDate("31/02/2026")` = `null`; texto qualquer volta como veio.
2. Máscara: digitar `10022026` mostra `10/02/2026`; colar `2026-02-10` mostra `10/02/2026`; apagar mantém as barras coerentes.
3. `DateField` emite ISO só quando o texto é uma data válida dentro de `min`/`max`; senão marca erro e não emite.
4. Nenhum `type="date"` em `app/` e `components/` (teste de varredura, como `tooltip.test.mjs`); nenhum `formatUs*` ou `parseUsDate` no código.
5. Dia do `DateTreeFilter`, De/Até e calendário mostram dd/mm/aaaa nos três idiomas; a pesquisa da árvore acha `10/02/2026`.
6. `i18n-coverage` e `layout-consistency` continuam passando; type-check, lint e build passam.
7. Conferência no Preview: cadastrar uma PO digitando `10/02/2026` grava 2026-02-10 (verificada no HML em leitura).

## Fora do escopo
- Excel exportado (já grava data real, mostrada no formato do computador).
- API, banco e formato ISO dos payloads.
- Refazer os prints de `public/onboarding/` (têm datas no formato antigo; anotar como pendência).
- Mensagens geradas pela API e cabeçalhos das planilhas TOTVS/INV.

## Plano
1. Testes de `lib/date-format.ts` e do mascaramento (função pura `lib/date-input.ts`: `maskDateInput`, `parseDateInput`), vermelhos.
2. Implementar `date-format.ts` e `date-input.ts`; renomear os usos nos 13 arquivos.
3. `DateField` + estilo; testes de contrato do componente (props, ISO, erro).
4. Trocar os 54 `type="date"` por `DateField`, por arquivo, rodando type-check a cada grupo.
5. `date-range`, calendário, `date-tree` e dicionários; atualizar `date-range.test.mjs`.
6. Teste de varredura (sem `type="date"` nem `formatUs*`), AGENTS.md e `PLANO_FILTRO_DATA_HIERARQUICO.md`.
7. Ciclo completo (testes, lint, tsc, build), commits pequenos, push em `homologacao`, Preview `Ready` e conferência com a 022822 no HML.
Sem mudança de API: não há release na VPS.
