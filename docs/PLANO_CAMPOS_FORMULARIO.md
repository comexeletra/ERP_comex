# Plano de implementação — Campos de formulário contidos nas colunas e filtros padronizados

| Item | Valor |
|---|---|
| Data | 2026-10-27 |
| Branch de trabalho | `homologacao` (base: `28e132e`; publicado: `8f8d123`) |
| Ambiente de validação | Preview Vercel da `homologacao` `Ready` no domínio estável (somente web; a API e o banco não mudam) |
| Status | **Implementado em 2026-10-27; A1–A7 aprovados e matriz headless de A8 aprovada; navegação autenticada no Preview pendente** |

## 1. Resumo

Nas barras de filtro, o `select` fica mais largo que a sua coluna e invade o campo vizinho ou sai do card (print do filtro do End to End: Status encosta em "ETA from" e Situation passa da borda). A varredura achou o mesmo tipo de defeito em mais 7 formulários, além de rótulos fora do padrão. Esta tarefa corrige tudo **só com CSS**, exceto a linha de botões da Carteira e do Diretório, que precisa de um `div` a mais no JSX.

## 2. Contexto para quem vai implementar

### 2.1 Regras do projeto que se aplicam (resumo do `AGENTS.md`; leia o arquivo inteiro antes de começar)

- Trabalhe na `homologacao`. Antes de editar, rode `git status --short --branch` e preserve as alterações locais que não são desta tarefa: `apps/web/next-env.d.ts`, `FluxoE2E.css`, `FluxoE2E.jsx`, `docs/PLANO_CICLO_VIDA_PO.md` e `eletra-logo.png`. Não as inclua nos commits.
- Commits pequenos na `homologacao`, publicados com `git push production homologacao`. Nada vai direto para `main`.
- Layout (`docs/PLANO_VARREDURA_LAYOUT.md` e `apps/web/test/layout-consistency.test.mjs`):
  - cores literais só em `app/styles/tokens.css`; fonte, raio e `z-index` usam as escalas `--fs-*`, `--radius-*` e `--z-*`;
  - breakpoints 480, 760 e 1100 px; sem `!important`;
  - **cada seletor tem uma única regra própria por media query**: estenda a regra existente, não crie uma segunda;
  - toda classe usada no JSX precisa de regra, e regra sem uso é removida.
- Nunca altere um teste existente só para ele passar. Esta especificação foi desenhada para não exigir isso (ver 3.4).
- Sem texto novo de interface; portanto, nenhuma mudança nos dicionários i18n.

### 2.2 Comandos (rodar em `apps/web`)

| Verificação | Comando |
|---|---|
| Testes | `pnpm test` |
| Lint | `pnpm lint` |
| Type-check | `pnpm exec tsc --noEmit` |
| Build | `pnpm build` |

O `next build` reescreve `apps/web/next-env.d.ts`. Não commite essa alteração.

### 2.3 Por que os campos transbordam

- A regra base de controles (`app/styles/base.css:30`) não limita a largura. Dentro de um `label` em grid, o `label` não encolhe abaixo da largura natural do controle. No `select`, essa largura é a da opção mais longa; no `input`, cerca de 190 px.
- `app/styles/components.css:121` estica `.portfolio-filter input`, mas **não** `.portfolio-filter select`. Essa é a causa do print.
- Os outros formulários afetados não esticam os seus campos (`width: 100%; min-width: 0`), e as suas colunas são mais estreitas que a largura natural do input.
- `input`, `select` e `textarea` são elementos "compressíveis" no CSS: com `max-width: 100%`, deixam de impor largura mínima ao grid. Por isso a regra base com `max-width: 100%` e `min-width: 0` funciona como proteção global.

### 2.4 Como as telas quebradas foram encontradas

Em 2026-10-27, as 10 telas com formulário em grid ou flex foram reproduzidas numa página HTML que carrega os 9 arquivos de `app/styles/` na ordem do `app/layout.tsx`, com a mesma marcação de `form`, `label`, campos e botões das telas e com a barra lateral de 256 px. A página foi aberta no Chrome headless (`--headless=new --window-size=<L>,2400 --dump-dom`) em 1920, 1440, 1280, 1100, 900, 760 e 500 px. Um script mediu cada controle: se passa da borda do seu `label`, se sai do card, se o rótulo fica ao lado do campo e qual peso e tamanho de fonte o campo calcula.

Resultado com o CSS atual:

| Tela | Componente / classe | Problema medido | Larguras |
|---|---|---|---|
| End to End (linhas) e Linhas de produto | `E2eLinesView.tsx`, `ProductLinesView.tsx` / `.product-lines-filter` | Status e Situation passam da coluna em até 96 px e saem do card em até 71 px; os 8 campos ficam em 7 + 1 | Todas |
| Carteira de POs | `app/page.tsx` / `.portfolio-filter` | O select Cycle passa da coluna em 80 px | 1264–1424 |
| Diretório de processos | `ProcessDirectory.tsx` / `.portfolio-filter` | Status e Situation passam da coluna em até 138 px | Quase todas |
| Metas E2E | `E2eTargetsView.tsx` / `.e2e-targets-form` | Os 8 campos numéricos passam da coluna em até 41 px; numa das larguras saem do card | Quase todas |
| Fornecedores, edição | `app/catalog/values/page.tsx` / `.supplier-edit-form` | Código Protheus e Razão social passam da coluna em 42 px | ~900 |
| NCM, tributação | `app/catalog/values/NcmTaxTreatments.tsx` / `.ncm-tax-form` | 3 campos passam da coluna em 5 px | 500 |
| PO, alocar IP | `OperationalPoPanel.tsx` / `.operational-search` | O rótulo fica ao lado do campo; o campo não ocupa a coluna | Todas |
| Processo, distribuir PO | `ProcessWorkspace.tsx` / `.allocation-search-row` | O rótulo fica ao lado do campo; o campo ocupa 221 de 520 px | Todas |
| Escolher PO (End to End) e data de embarque (Follow-up) | `.e2e-picker-form`, `.shipment-date-form` | Sem transbordo | — |

As regras das seções 3.1 a 3.3 e 3.5 a 3.6 (exceto a linha de ações da Carteira e do Diretório, da 3.4) foram aplicadas como CSS a mais nessa mesma página e medidas de novo: **nenhum transbordo em nenhuma largura**, e o filtro de linhas fica 4 + 4.

### 2.5 Padrão de fonte dos formulários (medido)

- **Padrão do app:** o rótulo é negrito (`font-weight: 700`), e o campo herda peso e tamanho do rótulo, porque a regra base usa `font: inherit`. Assim são os 27 `stack-form`, as barras de filtro, as metas E2E, a escolha de PO do End to End e a auditoria de origem.
- O tamanho segue o tipo de formulário: `--fs-md` nas barras de filtro e `--fs-sm` nos formulários de edição. Isso continua como está.
- **Fora do padrão (peso 400):** `.entity-values-card label` (cadastro de valores do catálogo, edição de fornecedor e tributação de NCM), `.ncm-tax-form label` e `.shipment-date-form label`. `.operational-search label` e `.allocation-search-row label` não têm regra de rótulo e ficam com 400 / 16 px.

## 3. Especificação

### Objetivo
Nenhum campo passa da sua coluna nem do card. As barras de filtro ficam com o mesmo espaçamento e os botões numa linha própria. O filtro de linhas de produto fica em 4 + 4. Os formulários fora do padrão adotam o rótulo e o campo em negrito usados no restante do app.

### Requisitos

**R1. Proteção global** — `app/styles/base.css:30`: acrescentar `max-width: 100%; min-width: 0;` à regra
`input:not([type="checkbox"]):not([type="radio"]):not([type="file"]), select, textarea { ... }`.
Mantenha as declarações em ordem alfabética, como no resto do arquivo.

**R2. Selects das barras de filtro** — `app/styles/components.css:121`: trocar `.portfolio-filter input` por `.portfolio-filter :is(input, select)` na regra agrupada que já declara `min-width: 0; width: 100%`.

**R3. Grade e espaçamento comuns das barras de filtro** — `app/styles/components.css`:
- `:117` `.portfolio-filter`: `align-items: end; display: grid; gap: 16px; grid-template-columns: repeat(5, minmax(0, 1fr));`. Os botões saem do grid de campos (R4), então as colunas `auto auto` deixam de existir.
- `:200` (media 1100): `.portfolio-filter { grid-template-columns: repeat(2, minmax(0, 1fr)); }`.
- `:204` (media 760): continua `1fr`.

**R4. Botões numa linha própria na Carteira e no Diretório**
- JSX: em `app/page.tsx:218-219` e `components/ProcessDirectory.tsx:99`, envolver os dois botões em `<div className="button-row portfolio-filter-actions">…</div>`. Não mude os botões em si: texto, `type`, `onClick` e classes ficam iguais.
- CSS: em `app/styles/features/operations.css:152`, trocar a regra própria de `.product-lines-filter-actions` por uma regra agrupada com as mesmas declarações:
  `.portfolio-filter-actions, .product-lines-filter-actions { border-top: 1px solid var(--color-divider); grid-column: 1 / -1; margin-top: 4px; padding-top: 16px; }`.
  - O seletor `.product-lines-filter-actions` deve ser o **último** do grupo, imediatamente antes de ` {`. Assim `test/product-lines-view.test.mjs:43` continua passando sem alteração.
  - As views do End to End e de Linhas de produto mantêm `className="button-row product-lines-filter-actions"`; o teste fixa esse texto exato.

**R5. Filtro de linhas em 4 + 4** — `app/styles/features/operations.css`:
- `:151` `.product-lines-filter { gap: 16px; grid-template-columns: repeat(4, minmax(0, 1fr)); }`.
- No bloco `@media (max-width: 1100px)` (`:202`): `.product-lines-filter { grid-template-columns: repeat(2, minmax(0, 1fr)); }`.
- No bloco `@media (max-width: 760px)` (`:206`): `.product-lines-filter { grid-template-columns: 1fr; }`.
- Esses dois blocos são necessários porque a regra de `operations.css` vem depois de `components.css` e, com a mesma especificidade, sobrepõe as media queries de `.portfolio-filter`.

**R6. Campos que ocupam a coluna**
- `app/styles/features/e2e.css`: nova regra `.e2e-targets-form :is(input, textarea) { min-width: 0; width: 100%; }`, ao lado das regras de `.e2e-targets-form` (`:189-192`).
- `app/styles/features/catalog.css`: nova regra `.supplier-edit-form input { min-width: 0; width: 100%; }`, junto de `:46-47`, e `.ncm-tax-form input { min-width: 0; width: 100%; }`, junto de `:89-91`.
- `app/styles/features/operations.css`: nova regra `.shipment-date-form input { min-width: 0; width: 100%; }`, junto de `:137-138`.
- Se for mais limpo, as quatro podem ser uma única regra agrupada num dos arquivos, desde que cada seletor continue com uma só regra própria.

**R7. Rótulo em cima do campo na alocação de IP e na distribuição de PO** — `app/styles/features/operations.css`:
- `:28` `.operational-search label`: manter `min-width: min(100%, 240px)` e acrescentar `color: var(--color-text-muted); display: grid; font-size: var(--fs-md); font-weight: 700; gap: 6px;`, o mesmo estilo de rótulo das barras de filtro.
- `:182` `.allocation-search-row label`: manter `max-width: 520px` e acrescentar as mesmas cinco declarações.
- Nova regra `.operational-search input, .allocation-search-row input { min-width: 0; width: 100%; }`.

**R8. Rótulos no padrão negrito**
- `app/styles/features/catalog.css:25` `.entity-values-card label`: acrescentar `font-weight: 700`.
- `app/styles/features/catalog.css:90` `.ncm-tax-form label`: acrescentar `font-weight: 700`.
- `app/styles/features/operations.css:138` `.shipment-date-form label`: acrescentar `font-weight: 700`.
- **Não** mudar `.scope-list label` (`components.css:130`, `font-weight: 400`): é uma lista de checkboxes e o peso normal é intencional.

### Restrições
- Só CSS, mais os dois `div` de R4. Sem texto novo, sem mudança de i18n, API ou banco.
- Não alterar nenhum teste existente.
- Não tocar nas alterações locais listadas em 2.1.

### Critérios de aceite

Os critérios A1 a A6 entram como testes novos em `apps/web/test/layout-consistency.test.mjs`, seguindo o estilo do arquivo (helpers `rules`, `bodies` e `declarations`). Escreva-os **antes** do CSS e confirme que falham no código atual.

| # | Critério | Teste |
|---|---|---|
| A1 | A regra base de controles em `base.css` declara `max-width: 100%` e `min-width: 0` | novo |
| A2 | Todo seletor que estica `.X input` com `width: 100%` também cobre `.X select`, ou usa `.X :is(input, select…)`, quando a tela de `.X` tem `<select>`. Mínimo aceitável: `.portfolio-filter` cobre `select` | novo |
| A3 | `.product-lines-filter` usa `repeat(4, minmax(0, 1fr))` no topo, `repeat(2, minmax(0, 1fr))` a 1100 px e `1fr` a 760 px | novo |
| A4 | `.portfolio-filter` usa `repeat(5, minmax(0, 1fr))` e `gap: 16px`; `app/page.tsx` e `ProcessDirectory.tsx` envolvem os botões em `button-row portfolio-filter-actions`; a regra de `.portfolio-filter-actions` declara `grid-column: 1 / -1` | novo |
| A5 | `.operational-search label` e `.allocation-search-row label` declaram `display: grid` e `font-weight: 700` | novo |
| A6 | `.entity-values-card label`, `.ncm-tax-form label` e `.shipment-date-form label` declaram `font-weight: 700` | novo |
| A7 | `pnpm test`, `pnpm lint`, `pnpm exec tsc --noEmit` e `pnpm build` passam; `test/product-lines-view.test.mjs` e `test/layout-consistency.test.mjs` sem alteração nos testes já existentes | existentes |
| A8 | No Preview da `homologacao`, as 8 telas quebradas da tabela 2.4 ficam sem transbordo e com o rótulo em cima do campo em 1440, 1100, 760 e 480 px; o filtro de linhas aparece em 4 + 4 em desktop; a Carteira e o Diretório mostram os 5 campos numa linha e os botões abaixo, com divisor | manual |

### Fora do escopo
- O "dd/mm/aaaa" em português nos campos de data com a interface em inglês ou chinês: vem do idioma do navegador. Resolver exigiria um seletor de data próprio.
- O texto dos botões, que difere entre as barras ("Filter" no Diretório, "Apply filters" nas outras): seria mudança de i18n.
- Formulários que já estão corretos: `stack-form`, `quality-filter`, `review-form`, `source-audit-filter`, `catalog-controls`, `e2e-picker-form` e `sc-list-filter`.

## 4. Etapas (um commit por etapa, na `homologacao`)

1. **Testes** — A1 a A6 em `layout-consistency.test.mjs`. Rodar `pnpm test` e confirmar que só os novos falham.
   Commit: `test(web): form fields stay inside their grid columns`.
2. **Proteção global e selects dos filtros** — R1 e R2.
   Commit: `fix(web): keep form controls inside their column`.
3. **Barras de filtro** — R3, R4 e R5 (CSS e os dois `div`).
   Commit: `fix(web): filter bars with four-column product lines and an actions row`.
4. **Formulários de edição e busca** — R6, R7 e R8.
   Commit: `fix(web): stretch and align the remaining form fields`.
5. **Verificação completa** — testes, lint, type-check e build. Corrigir a causa de qualquer erro e repetir até tudo passar. Descartar a alteração que o build faz em `next-env.d.ts`.
6. **Publicação** — `git push production homologacao`. Acompanhar com `npx --yes vercel@50.1.6 ls erp-comex --environment preview` até o deploy do último commit ficar `Ready`.
7. **Validação no Preview** (`https://erp-comex-git-homologacao-eletra-comex.vercel.app`) — conferir A8 tela a tela, nas 4 larguras e nos temas claro e escuro.
8. **Registro** — atualizar a tabela de status no topo deste arquivo com o commit publicado e o resultado da validação.

## 5. Riscos

- **R1 é global.** Um campo que hoje fica mais largo que o contêiner de propósito passaria a ser limitado. Na varredura nenhum caso desses apareceu, mas confira na etapa 7 as tabelas com campos editáveis (`.table-scroll`, `.operational-fields`).
- **R8 deixa negrito o texto digitado** em todo o cadastro de valores do catálogo (`.entity-values-card`), que hoje é normal. É o efeito pedido (padronizar com o app), mas é uma mudança visível nessa página.
- **Selects mais estreitos cortam o texto da opção escolhida** ("Open (no delivered or cancel…"). O texto inteiro aparece ao abrir a lista; R4 dá mais largura aos campos da Carteira e do Diretório.
