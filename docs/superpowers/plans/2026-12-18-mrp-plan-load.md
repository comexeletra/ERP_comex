# Carga da planilha MRP (recebimento do plano comercial) — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Carregar a coluna "Recebimento Plano" da aba `Status PO's` da planilha MRP dentro da plataforma e sugerir a data ao criar SC (`/pcm`), importar SCs do Protheus e criar PO.

**Architecture:** Novo tipo `MRP_PLAN` em Cadastros > Cargas de referência (M082): o navegador lê a aba, a API guarda as linhas (tabela imutável própria) e a última carga vale. Uma rota de consulta devolve a data por SC (prioridade) ou por PO; a web só sugere, nunca grava sozinha nem troca data já preenchida. A lógica do `MRP_PLAN` fica em arquivo próprio da API (`mrp-plan-load.ts`) para não misturar com o enriquecimento de catálogo da DATABASE e da lista de fabricantes.

**Tech Stack:** Next.js/React (web, `node --test` com `--experimental-strip-types`), Fastify + pg + zod (API, testes sobre `dist`), PostgreSQL (migration M084), sem dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-18-mrp-plan-load-design.md`

## Global Constraints

- Branch `homologacao`; commit pequeno por tarefa, por caminho explícito, terminando com `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Nunca commitar `apps/web/next-env.d.ts`.
- Todo texto de tela nos três dicionários (`pt-BR.ts` é a fonte; `en.ts` e `zh-CN.ts` tipados como `Messages`). Em efeitos e callbacks assíncronos, `getMessages()`. Funções de `lib/` que geram texto recebem `m: Messages` (`import type`); módulos de `lib/` não importam valores uns dos outros.
- Valores trocados com a API continuam em português/estáveis (`MRP_PLAN`, `SC`, `PO`); literais assim levam `// i18n-ignore: <motivo>`.
- Cores só em `tokens.css`; classe usada no JSX precisa de regra, e regra sem uso é removida.
- Comandos da web (sem pnpm): `node node_modules/typescript/bin/tsc --noEmit`; `node node_modules/eslint/bin/eslint.js .`; `node --experimental-strip-types --test test/<x>.test.mjs` (falha preexistente conhecida: `reads the real DATABASE`); build `node node_modules/next/dist/bin/next build`. API: `npx tsc -p tsconfig.json` e depois `node test/<x>.test.mjs`.
- Testes da API usam banco falso e não executam SQL: o SQL novo é ensaiado no HML (ROLLBACK) antes de ativar. Testes que importam `../../web/lib` não rodam no release da VPS (`--test-skip-pattern="builds in the web|the web builds"`).
- Só HML (`erp_po_totvs_hml`); nunca produção. Confirmar o nome do banco antes de consultar/escrever. M084 só depois de backup e ensaio com ROLLBACK.
- Cargas imutáveis: nada atualiza nem apaga linhas de carga.
- A carga MRP não altera catálogo, SCs nem POs já gravadas.

## Review Focus

- Cabeçalho "TARGET RECEBIMENTO PLANO" (col. P) e "SC TOTVS" (col. L) existem na aba: comparar o cabeçalho inteiro, nunca por trecho, ou a coluna errada é lida.
- Data da planilha vem como número serial do Excel (inteiro, às vezes com fração): data-só; texto `YYYY-MM-DD` também vale; qualquer outro valor recusa a linha, sem estourar a leitura.
- Mesma SC/PO repetida com a mesma data vale uma vez; com datas diferentes é conflito recusado com o número da linha; `011413` e `11413` são a mesma SC.
- Consulta sem carga, sem achado, com lista vazia ou com mais de 200 números: sem data / 400 claro, nunca 500.
- O campo digitado pelo analista nunca é trocado pela sugestão, inclusive depois que a consulta responde atrasada.
- Rota usada pelo SC form e pela PO exige só `purchase-requests.read`: quem cria PO (Compras) e PCM leem; Master/Administrador também.

---

### Task 1: Leitor da planilha MRP no navegador

**Files:**
- Modify: `apps/web/lib/audit-reference-xlsx.ts` (leitor junto dos outros; ele guarda `sheetRows`/`workbookSheetXml`, privados do módulo)
- Modify: `apps/web/lib/reference-loads.ts` (payload e tipos)
- Modify: `apps/web/lib/i18n/pt-BR.ts`, `en.ts`, `zh-CN.ts` (`mrpPlanSheet`)
- Test: `apps/web/test/mrp-plan-xlsx.test.mjs` (novo), fixture `apps/web/test/fixtures/mrp-plan-fixture.mjs` (novo, no estilo de `protheus-sc-fixture.mjs`)

**Interfaces:**
- Produces (`audit-reference-xlsx.ts`): `export type MrpPlanRow = { sourceRow: number; poNumber: string; scNumber: string; receivedDate: string }` (`receivedDate` = `YYYY-MM-DD`); `export type MrpPlanWorkbook = { fileName: string; fileSha256: string; rows: MrpPlanRow[] }`; `export async function parseMrpPlanXlsx(file: File, m: Messages): Promise<MrpPlanWorkbook>`; `export function excelSerialToIsoDate(value: string): string | null`.
- Produces (`reference-loads.ts`): `ReferenceLoadKind` ganha `"MRP_PLAN"`; `ReferenceLoadPayload` ganha `{ kind: "MRP_PLAN"; fileName; fileSha256; rows: MrpPlanRow-like[] }`; `export function mrpPlanPayload(workbook: MrpPlanWorkbook): ReferenceLoadPayload`.
- Produces (i18n): `m.mrpPlanSheet = { xlsxRequired, fileSize, unreadable, sheetMissing, headerMissing, missingColumns(names: string) }`.

- [ ] **Step 1: Write the failing tests** em `mrp-plan-xlsx.test.mjs`, com o fixture sintético (aba `Status PO's`, cabeçalho na linha 2 com `MONTH … PO … RECEBIMENTO\nPLANO … SC TOTVS … TARGET RECEBIMENTO PLANO … SC`): (a) lê PO/SC/data das colunas certas mesmo com "TARGET RECEBIMENTO PLANO" e "SC TOTVS" na aba; (b) serial `45843` → `2025-07-05` e texto `2025-07-05` aceito; (c) cabeçalho faltando → erro `missingColumns`; (d) aba ausente → `sheetMissing`; arquivo não `.xlsx` → `xlsxRequired`; (e) linha sem data legível sai com `receivedDate: ""` (a API a recusa) e linha totalmente vazia é ignorada; (f) `mrpPlanPayload` devolve `kind: "MRP_PLAN"` e as mesmas linhas; (g) se `FUP POS - MRP.xlsx` existir na raiz do repositório, lê 303 linhas, 127 SCs e 132 POs distintas e a menor e a maior data `2025-07-05` e `2026-09-22`.
- [ ] **Step 2: Run** `node --experimental-strip-types --test test/mrp-plan-xlsx.test.mjs`. Expected: FAIL (`parseMrpPlanXlsx` não existe).
- [ ] **Step 3: Implement** `parseMrpPlanXlsx` seguindo `parseManufacturerListXlsx`: aba `Status PO's`; cabeçalho nas primeiras 15 linhas; chave de cabeçalho = texto sem quebras de linha, caixa alta e espaços colapsados, **comparação de igualdade** com `PO`, `RECEBIMENTO PLANO`, `SC`; achar as três colunas senão `missingColumns` com as faltantes. `excelSerialToIsoDate`: inteiro (parte fracionária descartada) ≥ 1 → UTC `1899-12-30` + dias; senão `null`. Texto `YYYY-MM-DD` passa como está se for data real. Mensagens em `m.mrpPlanSheet` (três idiomas).
- [ ] **Step 4: Run** o teste e `tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(mrp): read the MRP workbook plan-received dates in the browser`.

### Task 2: Migration M084 e regras da carga na API

**Files:**
- Create: `apps/api/migrations/M084_reference_mrp_plan.sql`
- Modify: `apps/api/migrations/README.md` (nota da M084)
- Create: `apps/api/src/mrp-plan-load.ts`
- Modify: `apps/api/src/reference-loads.ts` (união de corpos, desvio para o módulo novo em preview/POST, `GET /api/v1/reference-loads` com `mrpPlan`)
- Test: `apps/api/test/mrp-plan-load.test.mjs` (novo); ajustar `apps/api/test/reference-loads.test.mjs` só para a nova chave `mrpPlan` do GET

**Interfaces:**
- Produces SQL: `catalog.reference_load.kind` aceita `'MRP_PLAN'` (troca do `CHECK`); tabela `catalog.reference_mrp_plan_row (load_id uuid FK reference_load ON DELETE RESTRICT, source_row integer >0, po_number varchar(40), sc_number varchar(40), plan_received_date date NOT NULL, PK (load_id, source_row), CHECK (btrim(po_number) <> '' OR btrim(sc_number) <> ''))`, índices `(load_id, ltrim(upper(btrim(sc_number)),'0'))` e `(load_id, ltrim(upper(btrim(po_number)),'0'))`, gatilho de imutabilidade igual ao das outras tabelas (`catalog.refuse_reference_row_change`).
- Produces (`mrp-plan-load.ts`): `export type MrpPlanInputRow = { sourceRow: number; poNumber: string; scNumber: string; receivedDate: string }`; `export type MrpPlanRefusal = { sourceRow: number; reason: "DATE_INVALID" | "KEY_MISSING" | "DATE_CONFLICT" | "ROW_REPEATED" }`; `export const mrpNumberKey = (value: string) => string` (apara, caixa alta, tira zeros à esquerda); `export function refuseMrpPlanRows(rows: readonly MrpPlanInputRow[]): MrpPlanRefusal[]`; `export function summarizeMrpPlan(rows)` → `{ rows, scs, pos, repeated }` (`repeated` = linhas com chave e data iguais já vistas).
- Consumes: `referenceLoadBody` ganha `z.object({ kind: z.literal("MRP_PLAN"), ...fileFields, rows: z.array(mrpRow).min(1).max(5000) }).strict()` com `mrpRow = { sourceRow, poNumber: string max 40, scNumber: string max 40, receivedDate: string max 10 }.strict()`.

- [ ] **Step 1: Write the failing tests** (`mrp-plan-load.test.mjs`, sobre `../dist/...`): (a) `mrpNumberKey("011413") === mrpNumberKey(" 11413 ")`; (b) `refuseMrpPlanRows`: data `""`/`2026-02-30` → `DATE_INVALID`; sem PO e sem SC → `KEY_MISSING`; mesma SC com datas diferentes → a segunda é `DATE_CONFLICT`; mesma PO com datas diferentes idem; mesma chave e mesma data NÃO é recusa; `sourceRow` repetido → `ROW_REPEATED`; (c) `summarizeMrpPlan` conta SCs e POs distintas e as repetidas; (d) rota (banco falso): `POST /preview` com `MRP_PLAN` devolve `{ kind, refused, summary, ncms: [], sameAsLatest }` sem escrever; `POST /reference-loads` com linha recusada → 422 e nada gravado; carga válida grava `reference_load` + `reference_mrp_plan_row` na mesma transação, registra `record(...)` e devolve 201; mesmo SHA-256 da última carga → `alreadyLoaded: true` sem inserir; só `reference-loads.manage` (403 para os demais); (e) guarda da M084: o SQL só amplia o `CHECK`, cria a tabela e o gatilho, sem `UPDATE`/`DELETE` de dados.
- [ ] **Step 2: Run** `npx tsc -p tsconfig.json && node test/mrp-plan-load.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** a migration (idempotente como a M082: constraint por nome, `DO $$` de checagem se a M082 existir), `mrp-plan-load.ts` e o desvio em `reference-loads.ts`: para `MRP_PLAN`, `refusedRows` vem de `refuseMrpPlanRows`; a prévia devolve `summary = summarizeMrpPlan`; o POST usa o mesmo lock (`pg_advisory_xact_lock` por `kind`), `latestLoad`, regra "mesmo arquivo → `alreadyLoaded`" e `INSERT ... jsonb_to_recordset`; sem `enrichCatalog`. `kindLabel.MRP_PLAN = "planilha MRP"` (`// i18n-ignore: API text`). Mensagem de corpo inválido continua a mesma.
- [ ] **Step 4: Run** o teste novo, `reference-loads.test.mjs` e `web-route-contract.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(mrp): keep MRP plan-received dates as a reference load (M084)`.

### Task 3: Rota de consulta e contrato com a web

**Files:**
- Modify: `apps/api/src/mrp-plan-load.ts` (consulta)
- Modify: `apps/api/src/reference-loads.ts` (registro da rota)
- Modify: `apps/api/test/web-route-contract.test.mjs` (lista de rotas), `apps/api/test/mrp-plan-load.test.mjs`
- Create: `apps/web/lib/mrp-plan.ts` (tipos e funções puras da consulta)
- Test: `apps/web/test/mrp-plan.test.mjs` (novo)

**Interfaces:**
- Produces API: `GET /api/v1/reference-loads/mrp-plan?sc=<n>&sc=<n>&po=<n>` (parâmetro repetido, no máximo 200 valores somados, `permissionConfig("purchase-requests.read", "global")`) → `{ load: { id, fileName, loadedAt } | null, dates: { scNumber?: string; poNumber?: string; receivedDate: string; source: "SC" | "PO" }[] }`; cada `sc` informado gera no máximo uma entrada: pela SC se ela está na carga, senão pela PO ligada a ela na própria planilha (`poNumber` do mesmo registro), senão nenhuma; cada `po` gera uma entrada se achada. Compara por `mrpNumberKey`. Sem carga → `{ load: null, dates: [] }`. Mais de 200 → 400 `INVALID_MRP_PLAN_QUERY`. `cache-control: no-store`.
- Produces (`mrp-plan.ts`): `export type MrpPlanDate = { scNumber?: string; poNumber?: string; receivedDate: string; source: "SC" | "PO" }`; `export type MrpPlanLookup = { load: { id: string; fileName: string; loadedAt: string } | null; dates: MrpPlanDate[] }`; `export function mrpPlanQuery(scNumbers: readonly string[], poNumbers: readonly string[]): string` (monta a query string, descarta vazios e repetidos, mesma regra de chave `mrpNumberKey` espelhada); `export function mrpPlanDateFor(lookup: MrpPlanLookup | null, scNumber: string, poNumber?: string): { receivedDate: string; fileName: string } | null`.

- [ ] **Step 1: Write the failing tests**: API: SC achada; SC ausente cujo registro da planilha traz a PO → origem `PO`; PO sozinha; zeros à esquerda; sem carga; lista vazia → `dates: []`; 201 valores → 400; permissão (Compras/PCM 200, usuário sem `purchase-requests.read` 403, sem sessão 401). Web: `mrpPlanQuery` com repetidos/vazios/zeros; `mrpPlanDateFor` devolve a data e o nome do arquivo ou `null`; **contrato**: a query montada pela web é aceita pela rota registrada no app de teste (importa `../../web/lib/mrp-plan.ts`; nome do teste contém "the web builds").
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** a consulta com **uma** leitura por chamada: última carga + `SELECT ... FROM catalog.reference_mrp_plan_row WHERE load_id = $1 AND (ltrim(upper(btrim(sc_number)),'0') = ANY($2) OR ltrim(upper(btrim(po_number)),'0') = ANY($3) OR ...)` e a montagem do resultado em memória; rota registrada em `registerReferenceLoadRoutes`, antes de qualquer rota com parâmetro de caminho.
- [ ] **Step 4: Run** testes novos + `web-route-contract.test.mjs` (adicionar `["GET", "/api/v1/reference-loads/mrp-plan"]`). Expected: PASS.
- [ ] **Step 5: Commit** `feat(mrp): look up the plan-received date by SC or PO`.

### Task 4: Painel de Cargas de referência

**Files:**
- Modify: `apps/web/components/ReferenceLoadsPanel.tsx`
- Modify: `apps/web/lib/reference-loads.ts` (`MrpPlanLoadSummary`; `ReferenceLoadPreview.summary` aceita-o)
- Modify: i18n `referenceLoads.kinds.MRP_PLAN` (`title`, `help`, `file`), `mrpPlanSummary(rows, scs, pos, repeated)`, `refusedReason` ganha `DATE_INVALID`, `KEY_MISSING`, `DATE_CONFLICT`
- Modify: `apps/web/app/styles/features/` (só se faltar regra de classe nova; reaproveitar `.reference-load*`)
- Test: `apps/web/test/reference-loads.test.mjs` (estender os testes de tela e de idiomas existentes)

**Interfaces:**
- Consumes: `parseMrpPlanXlsx`, `mrpPlanPayload` (Task 1); rotas de prévia e carga (Task 2).
- Produces: terceiro cartão no painel, `kinds` ganha `"MRP_PLAN"`, estado `Latest` com `MRP_PLAN`; `GET /api/v1/reference-loads` lê `mrpPlan`.

- [ ] **Step 1: Write the failing tests** (estendem os de `reference-loads.test.mjs`): o painel lê a planilha MRP pelo leitor novo, prévia antes de confirmar, confirmação só chama o POST; os textos novos existem nos três idiomas; toda classe usada tem regra; `ReferenceLoadKind` e `kinds` do painel batem com o da API.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** o cartão (mesmo `FilePickerField`, `LoadPreview` com `MrpPlanPreview`: contagens e a lista das linhas recusadas), sem `PendingNcms`. Prévia mostra a data mínima/máxima? **Não** (fora do escopo); só contagens.
- [ ] **Step 4: Run** `tsc`, `eslint`, os testes de i18n/layout (`i18n-coverage`, `layout-consistency`). Expected: PASS.
- [ ] **Step 5: Commit** `feat(mrp): MRP plan card in the reference loads screen`.

### Task 5: Sugestão da data em `/pcm`, na importação `mata110` e na criação de PO

**Files:**
- Create: `apps/web/lib/mrp-plan-suggestion.ts` (regras puras, sem importar valores de outros módulos de `lib/`)
- Modify: `apps/web/app/pcm/page.tsx` (SC nova)
- Modify: `apps/web/components/PurchaseRequestImport.tsx` e `apps/web/lib/protheus-sc-xlsx.ts` (`purchaseRequestCreateBody` aceita `commercialPlanReceivedDate`)
- Modify: `apps/web/components/NewOperationalRecord.tsx` (SC nova criada na PO e campo compartilhado quando a PO fica sem SC ou a SC não tem a data)
- Modify: i18n `pcm.mrpPlanSuggested(fileName)`, `pcm.import.mrpPlanColumn`, `poPanel`/`newRecord` equivalente
- Test: `apps/web/test/mrp-plan-suggestion.test.mjs` (novo); estender `protheus-sc-xlsx.test.mjs` e `apps/api/test/purchase-requests.test.mjs` (contrato: corpo montado com a data é aceito pela rota de criação)

**Interfaces:**
- Produces: `export function applyMrpSuggestion(current: string, suggested: { receivedDate: string; fileName: string } | null): { value: string; suggestedFrom: string | null }` — devolve `current` intacto quando já há valor (`suggestedFrom: null`); `export function mrpSuggestionsForImport(requests: readonly { scNumber: string }[], lookup: MrpPlanLookup | null): Map<string, { receivedDate: string; fileName: string }>` (chave = `scNumber` do arquivo).
- Modifies: `purchaseRequestCreateBody(...)` inclui `commercialPlanReceivedDate` **só quando** existir (mesma regra da `necessityDate`).

- [ ] **Step 1: Write the failing tests**: `applyMrpSuggestion` nunca troca valor digitado; resposta tardia da consulta não sobrescreve o que o analista digitou depois (o chamador compara `current` no momento de aplicar); import: SCs com e sem data na carga; o corpo de criação inclui a data só quando há; contrato API↔web com o corpo montado pela mesma função; teste de tela: o campo de SC nova em `/pcm` chama a consulta ao sair do campo número (com debounce) e mostra a origem; a importação mostra a coluna na prévia; a criação de PO usa a consulta pela SC e depois pela PO.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `/pcm`: ao `onBlur` do número (modo criar, data vazia): `GET .../mrp-plan?sc=<número>`; aplica com `applyMrpSuggestion`; aviso `t.mrpPlanSuggested(fileName)` ao lado do campo. Importação: uma consulta com as SCs lidas, coluna "Plano MRP" na prévia, data no corpo de criação. PO: ao escolher/classificar a SC sem data ou sem SC, consultar por SC e PO e preencher `commonItemFields.commercialPlanReceivedDate` / `newScCommercialPlanReceivedDate` somente se estiverem vazios. Falha da consulta (rede, 403, sem carga) nunca bloqueia a tela: segue sem sugestão. Usar `getMessages()` nos callbacks assíncronos.
- [ ] **Step 4: Run** `tsc`, `eslint`, suíte da web (exceto a falha conhecida) e testes da API tocados. Expected: PASS.
- [ ] **Step 5: Commit** `feat(mrp): suggest the plan-received date on new SCs, SC import and PO creation`.

### Task 6: Documentação, verificação completa e release no HML

**Files:**
- Modify: `docs/ROTEIRO_TESTE_PROCESSO_T0_T5.md` (T0/T1: a carga MRP e a sugestão), `docs/PLANO_CARGA_HISTORICA_PLANILHA.md` (nota: a carga agora é da plataforma), `AGENTS.md` (uma linha na seção da carga histórica: a data do plano é carregada em Cargas de referência), `deploy/hostinger/README.md` (registro do release)

- [ ] **Step 1: Verificação completa.** `tsc`, `eslint`, testes da web, `next build` (não commitar `next-env.d.ts`), `npx tsc -p tsconfig.json` e `npm test` da API. Expected: tudo verde, salvo a falha preexistente já conhecida; reportar qualquer outra pelo nome.
- [ ] **Step 2: Release da API no HML** (padrão do release `363ab01`): backup do banco, M084 ensaiada com ROLLBACK (incluindo um `INSERT` de carga e de linha como `import_erp_hml_app`) e aplicada; testes no release com o padrão de exclusão; ativação com drop-in de nome que ordene **depois** do último (99 `z` ou mais), conferir `ExecStart` do `systemctl show`; worker movido; `/health/live` 200.
- [ ] **Step 3: Ensaio da rota real contra o HML**, com ROLLBACK: o `INSERT` da carga e das linhas e a consulta, executados a partir do `dist` do release com **parâmetros vinculados** e a planilha real (lida localmente, só as colunas PO/SC/data), conferindo 303 linhas, 127 SCs e 132 POs.
- [ ] **Step 4: Push** (`GIT_TERMINAL_PROMPT=0 git push production homologacao`, que pode demorar dezenas de minutos; conferir com `git fetch` e `git status -sb`) e Preview da Vercel `Ready` na `homologacao`; validar a tela no domínio estável. A carga da planilha real em Cadastros fica para o usuário (ele escolhe quando).
- [ ] **Step 5: Commit** `docs(mrp): record the MRP plan load and its HML release`.
