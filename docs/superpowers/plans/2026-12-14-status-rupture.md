# Status Rupture no End to End — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** mostrar no End to End o quadro "Status Rupture" do Power BI e usar a regra de "No limite" de -10 a 0 dias.

**Architecture:** o resumo `GET /api/v1/purchase-order-lines/e2e-stages` ganha `overview.rupture`, calculado sobre as mesmas linhas do donut. A web desenha um quarto cartão em `E2eOverviewCharts`, que já recebe a seleção de situação; `E2eLinesView` não muda.

**Tech Stack:** API Fastify/TypeScript (`apps/api`), web Next.js/React (`apps/web`), testes `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-14-resumo-por-prazo-design.md`

## Global Constraints

- Situação: Atrasado `> 0`; No limite `-10` a `0`; No prazo `< -10`; Sem dados = sem atraso total.
- Embarcado = `AGUARDANDO CHEGADA`. Não embarcado = `AGUARDANDO PRODUÇÃO` ou `AGUARDANDO EMBARQUE`. Não MTS = `demandType !== "mts"`. Canceladas fora.
- Título "Status Rupture" nos três idiomas; os demais textos traduzidos em `pt-BR.ts`, `en.ts` e `zh-CN.ts`.
- Cores só por token; sem atributo `title`; toda classe nova tem regra.
- Sem migration, sem dependência nova, sem escrita no banco, sem produção.
- Branch `homologacao`; `apps/web/next-env.d.ts` nunca entra em commit.
- Sem `pnpm` nesta máquina: rodar pelos comandos do Node.

## Review Focus

1. PO com linhas em duas situações: conta em cada bloco e uma vez no Total (Tarefa 2).
2. Bloco sem linhas: "PO: 0" e "0,00%", nunca `NaN` ou `—` (Tarefas 2 e 3).
3. Quantidades decimais: 0,1 + 0,2 soma exatamente 0,3 (Tarefa 2).
4. API antiga, sem `rupture`: o cartão some e o resto funciona (Tarefa 3).
5. Fronteiras -10 e -11: caem em No limite e No prazo (Tarefa 1).

---

### Task 1: Regra de "No limite" na API

**Files:**
- Modify: `apps/api/src/followup-calculations.ts` (`e2eDeadlineStatus`)
- Test: `apps/api/test/followup-calculations.test.mjs`

**Interfaces:**
- Produces: `e2eDeadlineStatus` com a mesma assinatura e a regra nova.

- [ ] **Step 1: ajustar o teste** (a regra mudou com aprovação do usuário): `1 → "late"`, `0 → "onLimit"`, `-1 → "onLimit"`, `-10 → "onLimit"`, `-11 → "onTime"`, `null → "noData"`.
- [ ] **Step 2: rodar e ver falhar** — em `apps/api`: `node node_modules/typescript/bin/tsc -p tsconfig.json; node test/followup-calculations.test.mjs`. Esperado: FAIL em `-1`.
- [ ] **Step 3: implementar:** `totalDelayDays >= -10` (depois do teste de `> 0`) devolve `"onLimit"`; atualizar o comentário da função.
- [ ] **Step 4: rodar e ver passar** o mesmo comando e `node test/shipment-lines.test.mjs`.
- [ ] **Step 5: commit** `feat(api): on limit of the total deadline goes from -10 to 0 days`

### Task 2: `overview.rupture` no resumo

**Files:**
- Modify: `apps/api/src/shipment-lines.ts` (junto de `quantityTotals` e `summarizeE2eStages`)
- Test: `apps/api/test/shipment-lines.test.mjs`

**Interfaces:**
- Consumes: `e2eDeadlineStatus`, `scaledQuantity`, `decimalQuantity`.
- Produces, em `summarizeE2eStages(...).overview`:

```ts
type RupturePart = { pos: number; quantity: string };
type RuptureBlock = RupturePart & { shipped: RupturePart; notShipped: RupturePart; notMts: RupturePart };
rupture: Record<E2eDeadlineStatus | "total", RuptureBlock>
```

`pos` conta `purchaseOrder.id` distintos. Entrada igual à de `byDeadline` (segue status e faixa de atraso, ignora o filtro de situação).

- [ ] **Step 1: escrever o teste** chamando `summarizeE2eStages` direto, com um auxiliar `line(po, quantity, delay, status, demandType)` que devolve `{ quantity, purchaseOrder: { id: po }, calculated: { status, e2e: { totalDelayDays: delay, demandType } } }`. Linhas:

| PO | Qtd. | Atraso | Status | Tipo |
|---|---|---|---|---|
| A | "0.10000000" | 3 | AGUARDANDO CHEGADA | mts |
| A | "0.20000000" | 1 | AGUARDANDO CHEGADA | notMts |
| A | "5" | -2 | AGUARDANDO EMBARQUE | unknown |
| B | "7" | 4 | DESEMBARAÇO | notMts |
| C | "2" | 9 | AGUARDANDO PRODUÇÃO | mts |
| D | "100" | 2 | CANCELADO | notMts |

Asserções:
- `rupture.late` = `{ pos: 3, quantity: "9.3", shipped: {pos: 1, quantity: "0.3"}, notShipped: {pos: 1, quantity: "2"}, notMts: {pos: 2, quantity: "7.2"} }`
- `rupture.onLimit` = `{ pos: 1, quantity: "5", shipped: {pos: 0, quantity: "0"}, notShipped: {pos: 1, quantity: "5"}, notMts: {pos: 1, quantity: "5"} }`
- `rupture.onTime` e `rupture.noData`: tudo `{pos: 0, quantity: "0"}`
- `rupture.total` = `{ pos: 3, quantity: "14.3", shipped: {pos: 1, quantity: "0.3"}, notShipped: {pos: 2, quantity: "7"}, notMts: {pos: 2, quantity: "12.2"} }`
- com `{ deadline: ["onLimit"] }`: `rupture` igual ao sem filtro; com `{ status: ["DESEMBARAÇO"] }`: `rupture.total.quantity === "7"`.

No teste existente do resumo, acrescentar `body.overview.rupture.total.quantity` igual à soma de `byDeadline`.

- [ ] **Step 2: rodar e ver falhar** — `node node_modules/typescript/bin/tsc -p tsconfig.json; node test/shipment-lines.test.mjs` (`rupture` indefinido).
- [ ] **Step 3: implementar** `ruptureTotals(lines: ShipmentLine[])` com o tipo acima e usá-la em `overview`.
- [ ] **Step 4: rodar e ver passar.**
- [ ] **Step 5: commit** `feat(api): Status Rupture totals in the End to End summary`

### Task 3: cartão na web e textos

**Files:**
- Modify: `apps/web/components/E2eOverviewCharts.tsx`, `apps/web/lib/e2e-overview-format.ts`, `apps/web/app/styles/features/e2e.css`, `apps/web/lib/i18n/{pt-BR,en,zh-CN}.ts`
- Test: `apps/web/test/e2e-overview-format.test.mjs`, `apps/web/test/e2e-lines-view.test.mjs`

**Interfaces:**
- Consumes: `overview.rupture` da Tarefa 2; as props `selectedDeadlines`, `onDeadlineSelect`, `onDeadlineClear`.
- Produces: `formatQuantity(value: number, locale: string): string` (inteiro agrupado, "0" para zero) e `formatShare(part: number, whole: number, locale: string): string` (percentual com 2 casas; `whole` zero → 0%). `E2eOverview.rupture?` opcional.
- Textos em `e2eLines.overview.rupture`:

| chave | pt-BR | en | zh-CN |
|---|---|---|---|
| `title` | Status Rupture | Status Rupture | Status Rupture |
| `rules.late` / `onLimit` / `onTime` | atraso > 0 / -10 a 0 / < -10 | delay > 0 / -10 to 0 / < -10 | 延迟 > 0 / -10 至 0 / < -10 |
| `total` | Total | Total | 合计 |
| `summary(po, items)` | PO: {po} \| Itens: {items} | PO: {po} \| Items: {items} | PO：{po} \| 数量：{items} |
| `shipped(po, poShare, items, itemShare)` | Embarcado: {po} PO ({poShare}) \| {items} itens ({itemShare}) | Shipped: … items | 已发运：{po} 个PO（{poShare}）\| {items} 件（{itemShare}） |
| `notShipped(po, items)` | Não embarcado: {po} PO \| {items} itens | Not shipped: … | 未发运：… |
| `notMts(po, items)` | Não MTS: {po} PO \| {items} itens | Non-MTS: … | 非MTS：… |

Nomes das situações: os já usados pelo donut (`onTime`, `onLimit`, `late`, `noData`).

- [ ] **Step 1: escrever os testes.**
  - formato: `formatQuantity(47687566, "pt-BR") === "47.687.566"`, `formatQuantity(0, "pt-BR") === "0"`, `formatShare(8, 9, "pt-BR") === "88,89%"`, `formatShare(0, 0, "pt-BR") === "0,00%"`.
  - tela (leitura do fonte, no estilo do arquivo): `overview` casa `/rupture\?: /`, `/\{overview\.rupture && </`, ordem `late, onLimit, onTime`, `noData` só com `pos > 0`, a linha de não embarcado só com `notShipped.pos > 0`, o bloco clicável chama `onSelect(key, additive(event))`; `styles` casa `/\.e2e-rupture \{/`; nos três dicionários `rupture.title === "Status Rupture"`.
- [ ] **Step 2: rodar e ver falhar** — em `apps/web`: `node --experimental-strip-types --test test/e2e-overview-format.test.mjs test/e2e-lines-view.test.mjs`.
- [ ] **Step 3: implementar.** `RuptureCard` em `E2eOverviewCharts.tsx`, dentro de um `OverviewCard` largo, depois do de faixa de atraso, com `total` = `rupture.total.quantity`. Lista `ul.e2e-rupture`; cada situação é um `button.e2e-status-step-tile` (`tint` com `deadlineColors`, `aria-pressed`, `dimmed`), o Total é um `div.e2e-status-step-tile.is-static`. No rótulo, amostra de cor, nome e regra entre parênteses (Sem dados sem regra). `E2eOverviewMini` passa a contar 2 + faixa + quadro.
  CSS: `.e2e-rupture` em grade `repeat(auto-fit, minmax(230px, 1fr))`, `gap: 12px`, sem marcador, `font-size: var(--fs-sm)`; `.e2e-rupture > li { display: grid; min-width: 0; }`.
- [ ] **Step 4: rodar tudo** — testes, lint, build e tipos pelos comandos da memória. Falha conhecida e anterior: `audit-reference-xlsx` ("reads the real DATABASE").
- [ ] **Step 5: commit** `feat(web): Status Rupture card on End to End`

### Task 4: guia, documentação e publicação no HML

**Files:**
- Modify: `apps/web/lib/i18n/{pt-BR,en,zh-CN}.ts` (passo do End to End no onboarding, "Os gráficos resumem…"), `AGENTS.md`

- [ ] **Step 1:** acrescentar ao passo do guia: "O quadro Status Rupture mostra, por situação do prazo, POs e itens embarcados, não embarcados e Não MTS." (e equivalentes em en e zh-CN).
- [ ] **Step 2:** em `AGENTS.md`, Parte 2, registrar a regra de situação do prazo e as definições do Status Rupture, com o link da especificação.
- [ ] **Step 3: ciclo completo** — em `apps/api`, build e a cadeia do script `test` do `package.json`; em `apps/web`, testes, lint, build e tipos.
- [ ] **Step 4: revisar o diff** e commit `docs: Status Rupture in the guide and in AGENTS.md`.
- [ ] **Step 5:** `git push production homologacao` e conferir o Preview `Ready` no commit enviado.
- [ ] **Step 6:** release da API na VPS **só de HML**, conforme `deploy/hostinger/README.md`.
- [ ] **Step 7:** conferir no HML (só leitura, `--max-old-space-size=256`, pela função do `dist` do release) que `overview.rupture` existe e que `rupture.total.quantity` é igual à soma de `byDeadline`.
