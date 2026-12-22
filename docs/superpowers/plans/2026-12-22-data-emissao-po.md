# Data da PO vinda da emissão do Protheus Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ao cadastrar uma PO, a "Data da PO" vem da coluna "Data Emissao" da planilha do Protheus e continua editável, no cadastro e na tela da PO.

**Architecture:** O leitor `totvs-po-xlsx.ts` passa a devolver `header.issueDate`. A tela de cadastro usa esse valor como inicial de um campo de data editável e envia `orderDate`. A API grava `orderDate` informado (vazio no cadastro = hoje em São Paulo; vazio na edição = mantém), e recusa data futura. Sem migration: `order_date` já existe.

**Tech Stack:** Next.js 15 + TypeScript (web, `node --test`), Fastify + zod + pg (API, testes sobre `dist/`).

**Spec:** `docs/superpowers/specs/2026-12-22-data-emissao-po-design.md`

## Global Constraints

- Branch `homologacao`; commits pequenos; push com `git push production homologacao`. Não incluir `apps/web/next-env.d.ts` em commit.
- Textos novos nos três dicionários (`apps/web/lib/i18n/pt-BR.ts`, `en.ts`, `zh-CN.ts`); `lib/` não importa valores de outros módulos de `lib/` e recebe `m: Messages` por parâmetro.
- Mensagens geradas pela API ficam em português. Sem migration; não mudar o `COALESCE(order_date, created_at)` das leituras.
- Testes da API usam banco falso e importam `dist/`: rode `node node_modules/typescript/bin/tsc -p tsconfig.json` em `apps/api` antes deles. Na web, `pnpm` não existe: `node --experimental-strip-types --test test/<arquivo>.test.mjs` em `apps/web`.
- Não ajustar teste existente para passar, exceto o `deepEqual` do cabeçalho em `totvs-po-xlsx.test.mjs`, que muda por contrato (ganha `issueDate`).
- A planilha real `022822 esse.xlsx` (raiz do repositório, não versionada) não entra em teste; o fixture sintético já grava "Data Emissao" = 2026-02-10.

## Review Focus

- Data de emissão inválida ou texto na célula: `issueDate` vazio, importação segue (Task 1).
- Duas linhas com emissões diferentes: `issueDate` vazio, importação segue (Task 1).
- Salvar a PO com o campo vazio nunca apaga a data gravada (Task 3).
- Data futura recusada no cadastro e nas duas rotas de edição, não só em uma (Tasks 2 e 3).
- Virada de dia em São Paulo: "hoje" é calculado no fuso `America/Sao_Paulo`, não no UTC do servidor (Task 2).

---

### Task 1: Leitor devolve `issueDate`

**Files:**
- Modify: `apps/web/lib/totvs-po-xlsx.ts`
- Modify: `apps/web/test/fixtures/totvs-po-fixture.mjs`
- Test: `apps/web/test/totvs-po-xlsx.test.mjs`

**Interfaces:**
- Produces: `TotvsPoHeader.issueDate: string` (`YYYY-MM-DD` ou `""`). Layout padrão sempre `""`; Browse lê a coluna "Data Emissao".

- [ ] **Step 1: Fixture.** Em `makeTotvsPoBrowseFile`, a linha aceita `entry.issueDate` (`Date`, texto ou `null`); sem ele, mantém `new Date(Date.UTC(2026, 1, 10))`.
- [ ] **Step 2: Testes (falham).** Em `totvs-po-xlsx.test.mjs`:
  - Ajustar os dois `deepEqual` de `result.header` (por contrato): layout padrão ganha `issueDate: ""`, Browse ganha `issueDate: "2026-02-10"`.
  - `"the Browse export keeps issueDate empty when the cell is not a date, is blank, or the rows disagree"`: linhas com `issueDate: "não é data"`, `null` e duas linhas `new Date(Date.UTC(2026,1,10))` / `new Date(Date.UTC(2026,1,11))` → cada caso devolve `header.issueDate === ""` e `rows.length` igual ao esperado (sem erro).
  - `"the Browse export without the Data Emissao column still imports"`: `columnHeaders` sem "Data Emissao" → `header.issueDate === ""`.
  - `"reads a text emission date dd/mm/yyyy"`: `issueDate: "10/02/2026"` → `"2026-02-10"`.
- [ ] **Step 3: Rodar e ver falhar.** `cd apps/web && node --experimental-strip-types --test test/totvs-po-xlsx.test.mjs` → FAIL (`issueDate` ausente).
- [ ] **Step 4: Implementar.** Em `totvs-po-xlsx.ts`: acrescentar `issueDate: string` a `TotvsPoHeader`; acrescentar a `Layout` o campo opcional `issueDate: string | null` (padrão `null`, Browse `"data emissao"`), fora de `requiredHeaders`; criar `issueDateCell(cell): string | null` local (Date UTC, `dd/mm/aaaa`, `aaaa-mm-dd`; `null` se inválido; mesma lógica de `cellDate` em `protheus-sc-xlsx.ts`, copiada porque `lib/` não importa valores de `lib/`); depois de `headerValues`, calcular `issueDate`: coluna ausente → `""`; conjunto das datas válidas das `dataRows` com exatamente um valor e nenhuma inválida → ele, senão `""`.
- [ ] **Step 5: Rodar.** O mesmo comando → PASS; rodar também `test/i18n-coverage.test.mjs`.
- [ ] **Step 6: Commit.** `git add apps/web/lib/totvs-po-xlsx.ts apps/web/test/fixtures/totvs-po-fixture.mjs apps/web/test/totvs-po-xlsx.test.mjs && git commit -m "feat(po): read the Protheus issue date from the PO export"`

### Task 2: API grava `orderDate` no cadastro

**Files:**
- Modify: `apps/api/src/operations.ts` (helpers, `POST /api/v1/purchase-orders`)
- Modify: `apps/api/src/followup.ts` (`POST /api/v1/purchase-orders/complete`)
- Create: `apps/api/test/purchase-order-order-date.test.mjs`
- Modify: `apps/api/package.json` (incluir o arquivo novo na cadeia de `test`, antes de `web-route-contract.test.mjs`)

**Interfaces:**
- Produces (exportados de `operations.ts`): `saoPauloToday(now?: Date): string` (`YYYY-MM-DD` no fuso `America/Sao_Paulo`, via `Intl.DateTimeFormat("en-CA", { timeZone })`); `assertOrderDateNotFuture(orderDate: string | null | undefined, now?: Date): void`, que lança `BusinessError(400, "ORDER_DATE_IN_FUTURE", "A data da PO não pode ser futura.")`.
- Consumes: `BusinessError` já em `operations.ts`; `followup.ts` já importa de `operations.ts`.

- [ ] **Step 1: Testes (falham).** `purchase-order-order-date.test.mjs`, mesmo estilo de `purchase-order-complete-sc.test.mjs` (Fastify + banco falso, `../dist/...`):
  - `saoPauloToday(new Date("2026-12-22T02:30:00Z")) === "2026-12-21"` e `new Date("2026-12-22T12:00:00Z")` → `"2026-12-22"`.
  - `assertOrderDateNotFuture("2026-12-23", new Date("2026-12-22T12:00:00Z"))` lança com `code === "ORDER_DATE_IN_FUTURE"`; `"2026-12-22"`, `null` e `undefined` não lançam.
  - `POST /api/v1/purchase-orders/complete` com `header.orderDate: "2026-02-10"`: o `INSERT INTO procurement.purchase_order` recebe `"2026-02-10"` em seus parâmetros e o SQL contém `COALESCE($` com `order_date` do padrão de hoje; com `orderDate: null`, o parâmetro é `null`; com `orderDate` futuro, resposta `400` com `ORDER_DATE_IN_FUTURE` e nenhum `INSERT` executado.
  - Os mesmos três casos para `POST /api/v1/purchase-orders` (`registerOperationalRoutes`; copiar a montagem de `operations.test.mjs`).
- [ ] **Step 2: Compilar e ver falhar.** `cd apps/api && node node_modules/typescript/bin/tsc -p tsconfig.json && node test/purchase-order-order-date.test.mjs` → FAIL.
- [ ] **Step 3: Implementar.** Criar os dois helpers em `operations.ts`. Nos dois `INSERT`, trocar `(now() AT TIME ZONE 'America/Sao_Paulo')::date` por `COALESCE($N::date, (now() AT TIME ZONE 'America/Sao_Paulo')::date)`, acrescentando `header.orderDate ?? null` (ou `body.orderDate`) como último parâmetro; chamar `assertOrderDateNotFuture` antes do `INSERT` (junto de `validateNewPurchaseOrder`). Auditoria continua gravando `orderDate: RETURNING order_date`.
- [ ] **Step 4: Rodar.** Compilar e `node test/purchase-order-order-date.test.mjs` → PASS; depois `node test/purchase-order-complete-sc.test.mjs && node test/operations.test.mjs && node test/purchase-order-validation.test.mjs` → PASS.
- [ ] **Step 5: Commit.** `git add apps/api/src/operations.ts apps/api/src/followup.ts apps/api/test/purchase-order-order-date.test.mjs apps/api/package.json && git commit -m "feat(po): store the issue date given when a PO is created"`

### Task 3: API altera `orderDate` na edição

**Files:**
- Modify: `apps/api/src/operations.ts` (`PATCH /api/v1/purchase-orders/:id`)
- Modify: `apps/api/src/followup.ts` (`PATCH /api/v1/purchase-orders/:id/complete`)
- Test: `apps/api/test/purchase-order-order-date.test.mjs`

**Interfaces:**
- Consumes: `assertOrderDateNotFuture` (Task 2).

- [ ] **Step 1: Testes (falham).** No arquivo da Task 2, para cada uma das duas rotas de edição (montagem como em `purchase-order-lifecycle.test.mjs`/`operations.test.mjs`):
  - `orderDate: "2026-02-10"` → o `UPDATE procurement.purchase_order` contém `order_date = COALESCE($` e recebe `"2026-02-10"`; o registro de auditoria (`INSERT INTO audit...`, o que `record` grava) leva `orderDate: "2026-02-10"` nos dados novos.
  - `orderDate: null` → o parâmetro é `null` (o `COALESCE` mantém a data) e a auditoria leva a data anterior.
  - `orderDate` futuro → `400 ORDER_DATE_IN_FUTURE`, sem `UPDATE`.
- [ ] **Step 2: Rodar e ver falhar.** Compilar e `node test/purchase-order-order-date.test.mjs` → FAIL.
- [ ] **Step 3: Implementar.** Nos dois `UPDATE`, acrescentar `order_date = COALESCE($N::date, order_date)` e o parâmetro `parsed.data.orderDate ?? null` (`header.orderDate ?? null` em `followup.ts`); chamar `assertOrderDateNotFuture` antes do `UPDATE`; na auditoria usar `orderDate: parsed.data.orderDate ?? before.order_date ?? null` (`header.orderDate ?? po.order_date ?? null` em `followup.ts`).
- [ ] **Step 4: Rodar.** Compilar; `node test/purchase-order-order-date.test.mjs` → PASS; `node test/purchase-order-lifecycle.test.mjs && node test/purchase-order-sc-sync.test.mjs && node test/purchase-order-replace.test.mjs && node test/web-route-contract.test.mjs` → PASS.
- [ ] **Step 5: Commit.** `git add apps/api/src/operations.ts apps/api/src/followup.ts apps/api/test/purchase-order-order-date.test.mjs && git commit -m "feat(po): let the PO date be edited and audited"`

### Task 4: Telas de cadastro e da PO

**Files:**
- Modify: `apps/web/components/NewOperationalRecord.tsx`
- Modify: `apps/web/components/OperationalPoPanel.tsx`
- Modify: `apps/web/lib/i18n/pt-BR.ts`, `en.ts`, `zh-CN.ts`
- Test: `apps/web/test/po-order-date.test.mjs` (novo)

**Interfaces:**
- Consumes: `TotvsPoHeader.issueDate` (Task 1); API de Tasks 2 e 3 (`header.orderDate`).
- Produces: chave `poDateHint` no mesmo dicionário e objeto de `poDateAuto` (que é removida), nos três idiomas. Texto pt-BR: "Vem da emissão da planilha do Protheus. Em branco, a plataforma usa a data do cadastro."

- [ ] **Step 1: Teste (falha).** `po-order-date.test.mjs` (lê os fontes como texto, no estilo de `layout-consistency.test.mjs`/`po-demand-type.test.mjs`): em `NewOperationalRecord.tsx`, o campo "Data da PO" é `type="date"` sem `readOnly`; o corpo enviado usa `orderDate: orderDate || null` nas duas chamadas (`/complete` e `/purchase-orders`); `poDateAuto` não existe mais em nenhum dos três dicionários e `poDateHint` existe nos três; em `OperationalPoPanel.tsx` o `<input type="date" value={orderDate}` não tem `readOnly`.
- [ ] **Step 2: Rodar e ver falhar.** `cd apps/web && node --experimental-strip-types --test test/po-order-date.test.mjs` → FAIL.
- [ ] **Step 3: Cadastro.** Em `NewOperationalRecord.tsx`: estado `orderDate` (`useState("")`) incluído em `PoDraft`, gravado no rascunho e restaurado como os demais campos; em `selectTotvsProductFile`, `setOrderDate(result.header.issueDate)` (e `setOrderDate("")` na limpeza do início da função); trocar o `input` somente leitura por `<input type="date" value={orderDate} onChange=…>` com a dica `t.poDateHint` em `<small className="po-field-hint">`; nos dois corpos enviados, `orderDate: orderDate || null`; na conferência pós-cadastro, exigir `savedHeader.orderDate === orderDate` quando `orderDate` não for vazio (a verificação `!savedHeader.orderDate` continua).
- [ ] **Step 4: Tela da PO.** Em `OperationalPoPanel.tsx`, tirar `readOnly aria-readonly` do campo e ligar `onChange={event => setOrderDate(event.target.value)}`; `saveHeader` já envia `orderDate: orderDate || null`.
- [ ] **Step 5: i18n.** Substituir `poDateAuto` por `poDateHint` nos três dicionários (en: "Comes from the issue date in the Protheus file. When empty, the platform uses the registration date."; zh-CN: tradução equivalente).
- [ ] **Step 6: Rodar.** `node --experimental-strip-types --test test/*.test.mjs` em `apps/web` (a falha anterior de `audit-reference-xlsx` "reads the real DATABASE" já existia); `node node_modules/eslint/bin/eslint.js .`; `node node_modules/typescript/bin/tsc --noEmit`; `node node_modules/next/dist/bin/next build` → tudo passa.
- [ ] **Step 7: Commit.** `git add apps/web/components/NewOperationalRecord.tsx apps/web/components/OperationalPoPanel.tsx apps/web/lib/i18n apps/web/test/po-order-date.test.mjs && git commit -m "feat(po): editable PO date prefilled from the Protheus issue date"`

### Task 5: Verificação completa, publicação e HML

**Files:**
- Modify: `deploy/hostinger/README.md` (registro do release, no formato dos anteriores)
- Modify: `docs/ROTEIRO_TESTE_PROCESSO_T0_T5.md` (T2: a data da PO vem da emissão da planilha e é editável)

- [ ] **Step 1: Ciclo completo.** API: compilar e `node` de toda a cadeia de `apps/api/package.json` `test`; web: testes, lint, tipos e build como na Task 4. Tudo verde; ler a saída inteira.
- [ ] **Step 2: Corrigir o roteiro.** No T2, trocar a frase de herança da emissão pela regra nova e acrescentar à conferência "a Data da PO vem preenchida com 2026-02-10 e pode ser editada". Rodar `node test/hml-test-roteiro.test.mjs` (API).
- [ ] **Step 3: Revisar o diff** (`git diff production/homologacao...`): sem código morto, sem `poDateAuto`, sem mudanças fora do escopo.
- [ ] **Step 4: Publicar.** `git push production homologacao`; conferir o Preview `Ready` da branch e do commit (`npx --yes vercel@50.1.6 ls erp-comex --environment preview`).
- [ ] **Step 5: API na VPS.** Montar o release com `git -c core.autocrlf=false archive`, rodar o pacote como nos releases anteriores do README (script em arquivo, `bash arquivo < /dev/null`, `setsid nohup`), sem migration; pular na VPS os testes que importam `../../web/lib` com `--test-skip-pattern`.
- [ ] **Step 6: Ensaio no HML (somente leitura + ROLLBACK).** Executar do `dist` do release, com `--max-old-space-size=256`, o `INSERT` e os dois `UPDATE` novos contra `erp_po_totvs_hml` dentro de transação terminada em `ROLLBACK` (confirmar o nome do banco antes): data informada grava, vazia no cadastro vira hoje, vazia na edição mantém. Registrar o resultado no README.
- [ ] **Step 7: Validar na tela.** No Preview de homologação, com a autorização do usuário para gravar no HML: cadastrar uma PO de teste com a planilha (campo vem com 2026-02-10, editável, futuro recusado) e corrigir a PO 022822 para 2026-02-10 pela tela da PO; conferir "PO Date" no Follow Up. Pedir ao usuário que confirme antes de qualquer promoção para `main`.
- [ ] **Step 8: Commit** do README e do roteiro e novo `git push production homologacao`.
