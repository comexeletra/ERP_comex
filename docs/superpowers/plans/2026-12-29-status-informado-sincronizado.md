# Status informado do IP sincronizado com as datas — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O `logistics_status` do IP passa a ser derivado das datas (entrega, BL, chegada); só `WAITING PRODUCTION`, `WAITING SHIPMENT` e `CANCELLED` são manuais.

**Architecture:** Uma função SQL pura e um gatilho `BEFORE INSERT OR UPDATE` em `imports.import_process` (migration M085) gravam o valor derivado em qualquer caminho de escrita; a mesma migration acerta os IPs existentes. A web ganha uma função pura espelho da regra e um componente de campo usado nas três telas que hoje têm o seletor.

**Tech Stack:** PostgreSQL (migrations em `apps/api/migrations`), Fastify/TypeScript (`apps/api`), Next.js/React (`apps/web`), testes com `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-29-status-informado-sincronizado-design.md` (regra espelha `shipmentStatus` em `apps/api/src/followup-calculations.ts` e `shipmentStatusSql` em `apps/api/src/shipment-lines.ts`).

## Global Constraints

- Branch `homologacao`; commits pequenos; push só com `git push production homologacao`. Antes de editar: `git status --short --branch`; `apps/web/next-env.d.ts` modificado não entra em commit.
- Migration só no HML `erp_po_totvs_hml` (nunca `erp_po_totvs_test`, que é produção). Ensaio com `ROLLBACK` antes de gravar; backup antes; `git -c core.autocrlf=false archive` para o release.
- Valores trocados com a API continuam em inglês/português como estão; nenhum teste é alterado para passar.
- Todo texto novo nos três dicionários (`pt-BR.ts`, `en.ts`, `zh-CN.ts`); `lib/` não importa valores de outros módulos de `lib/` (`import type` para `Messages`); sem `title=` nativo nem `type="date"`; classes sem regra nova (reusar `muted`).
- Comandos da web sem pnpm: em `apps/web`, `node --experimental-strip-types --test test/*.test.mjs`, `node node_modules/eslint/bin/eslint.js .`, `node node_modules/next/dist/bin/next build`, `node node_modules/typescript/bin/tsc --noEmit`. A API, em `apps/api`: `node node_modules/typescript/bin/tsc -p tsconfig.json` e os `node test/<arquivo>.test.mjs` do script `test` de `apps/api/package.json`. O teste `audit-reference-xlsx` ("reads the real DATABASE") já falhava antes (planilha local sem a aba).

## Review Focus

1. BL digitado num IP que estava em `WAITING PRODUCTION`: vira `WAITING ARRIVAL` (o manual não vence a data). Coberto na Tarefa 1.
2. Apagar BL, chegada ou entrega volta ao valor da regra anterior; apagar todas vira `WAITING SHIPMENT` (o `WAITING PRODUCTION` antigo não é recuperável). Tarefas 1 e 2.
3. Reativar IP cancelado (M067 exige `logistics_status` nulo) não pode ser quebrado pelo gatilho. Tarefa 1.
4. IP fechado (`lifecycle_status = 'CLOSED'`) e IP sem datas, com status nulo, não podem falhar no ajuste da migration nem ganhar valor inventado. Tarefa 1.
5. Chegada sem BL e entrega sem BL: o calculado mostra Aguardando embarque / Entregue; o informado tem de concordar. Tarefas 1 e 2.

---

### Task 1: Migration M085 (função, gatilho e ajuste dos IPs existentes)

**Files:**
- Create: `apps/api/migrations/M085_ip_logistics_status_sync.sql`
- Create: `apps/api/test/ip-status-sync-migration.test.mjs` (leitura do texto do SQL, como `post-shipment-migrations.test.mjs`; entra no script `test` de `apps/api/package.json`)
- Create: `apps/api/test/ip-status-sync-hml.integration.mjs` (só HML, tudo em transação com `ROLLBACK`; script `test:ip-status-sync:hml` em `apps/api/package.json`, no molde de `process-lifecycle-hml.integration.mjs`: recusa `DATABASE_URL` que não seja `/erp_po_totvs_hml` e papel que não seja `import_erp_hml_app`)

**Interfaces:**
- Produces: `imports.derive_logistics_status(informed text, bl_date date, arrival_date date, delivery_date date) RETURNS text` (`IMMUTABLE`, SQL puro) e o gatilho `import_process_logistics_status_sync`. Regra da função: `delivery_date` → `'DELIVERED'`; `bl_date` e `arrival_date` → `'CUSTOMS CLEARANCE'`; `bl_date` → `'WAITING ARRIVAL'`; sem isso, `informed` se for `WAITING PRODUCTION`, `WAITING SHIPMENT` ou nulo, senão `'WAITING SHIPMENT'` (comparação sem diferenciar maiúsculas e espaços, devolvendo o valor em maiúsculas).
- Gatilho: age só se `NEW.record_status = 'ACTIVE'` e não é `UPDATE` com `OLD.record_status = 'CANCELLED'`; atribui `NEW.logistics_status := imports.derive_logistics_status(...)`.

- [ ] **Step 1: Escrever o teste de texto da migration** (`ip-status-sync-migration.test.mjs`), com asserções para: `CREATE OR REPLACE FUNCTION imports.derive_logistics_status`, `IMMUTABLE`, os cinco literais de status, `CREATE TRIGGER import_process_logistics_status_sync` com `BEFORE INSERT OR UPDATE ON imports.import_process`, a exceção `OLD.record_status = 'CANCELLED'`, o ajuste dos IPs ativos com auditoria `'HISTORICAL_BACKFILL'` e ator `'migration:M085'` (como a M068), e `assert.doesNotMatch(migration, /DELETE FROM|DROP TABLE|ALTER TABLE .* DROP/u)`.
- [ ] **Step 2: Rodar e ver falhar:** `node test/ip-status-sync-migration.test.mjs` em `apps/api` → falha por arquivo inexistente.
- [ ] **Step 3: Escrever `M085`.** Ordem: função pura; função do gatilho; ajuste dos dados existentes (`UPDATE imports.import_process SET logistics_status = imports.derive_logistics_status(...) WHERE record_status = 'ACTIVE' AND valor derivado IS DISTINCT FROM logistics_status`, sem aumentar `version`, com o `INSERT INTO audit.audit_log ... SELECT` das linhas alteradas, mesmo formato da M068); só então `CREATE TRIGGER`. Reusar o estilo de comentários em inglês das migrations vizinhas.
- [ ] **Step 4: Rodar o teste de texto** → passa.
- [ ] **Step 5: Escrever `ip-status-sync-hml.integration.mjs`** com `BEGIN … ROLLBACK`. Verifica, depois de aplicar a M085 no ensaio (ver Tarefa 5, passo do ensaio): (a) matriz de `derive_logistics_status` com 12 casos — entrega só, entrega sem BL, BL+chegada, BL só, chegada sem BL, nada com `WAITING PRODUCTION`, nada com `WAITING SHIPMENT`, nada com nulo (fica nulo), nada com `WAITING ARRIVAL` antigo (vira `WAITING SHIPMENT`), caixa mista `' waiting production '`; (b) INSERT de IP ativo com BL grava `WAITING ARRIVAL`; UPDATE que apaga a chegada volta a `WAITING ARRIVAL`; UPDATE que informa a entrega grava `DELIVERED`; (c) IP em `WAITING PRODUCTION` que recebe BL vira `WAITING ARRIVAL`; (d) IP `CLOSED` com datas atualiza o status sem erro; (e) cancelar (`record_status = 'CANCELLED'`, `logistics_status = 'CANCELLED'`) mantém `CANCELLED`, e reativar com `logistics_status = NULL` e datas preenchidas passa pela M067 e fica nulo; (f) paridade: para todo IP ativo do HML, `logistics_status` é `DELIVERED`, `CUSTOMS CLEARANCE`, `WAITING ARRIVAL` ou `WAITING PRODUCTION` exatamente quando `shipmentStatusSql` devolve ENTREGUE, DESEMBARAÇO, AGUARDANDO CHEGADA ou AGUARDANDO PRODUÇÃO, e é `WAITING SHIPMENT` ou nulo quando devolve AGUARDANDO EMBARQUE. Importar `shipmentStatusSql` de `../dist/shipment-lines.js`.
- [ ] **Step 6: Commit** (`feat(ip): migration M085 syncs the informed IP status with the dates`), sem aplicar nada em banco.

### Task 2: Função da web que espelha a regra

**Files:**
- Create: `apps/web/lib/ip-logistics-status.ts`
- Create: `apps/web/test/ip-logistics-status.test.mjs`

**Interfaces:**
- Produces:
  - `type ShipmentDates = { blDate?: string | null; arrivalDate?: string | null; deliveryDate?: string | null }`
  - `deriveLogisticsStatus(dates: ShipmentDates): "DELIVERED" | "CUSTOMS CLEARANCE" | "WAITING ARRIVAL" | null` (mesma regra da função SQL; data vazia ou só espaços conta como ausente)
  - `logisticsStatusField(value: string | null, dates: ShipmentDates | null, options: { allowCancel: boolean }): { readOnly: boolean; value: string; options: string[] }`. Com `dates` conhecidas: derivado → `readOnly: true` e `value` derivado; sem derivado → editável, `value` = `WAITING PRODUCTION`/`WAITING SHIPMENT` mantido, outro valor antigo → `WAITING SHIPMENT`, vazio → `""`; `options` = `["WAITING PRODUCTION", "WAITING SHIPMENT"]` mais `"CANCELLED"` se `allowCancel`. Com `dates: null` (tela do IP, que não traz as datas): `readOnly` quando `value` é um dos três derivados.

- [ ] **Step 1: Escrever os testes** com a mesma matriz de 12 casos da Tarefa 1 (os valores esperados idênticos) e: `logisticsStatusField` com datas devolve `readOnly: true`; sem datas devolve três opções com `allowCancel` e duas sem; `dates: null` com `"CUSTOMS CLEARANCE"` é somente leitura e com `"WAITING SHIPMENT"` é editável.
- [ ] **Step 2: Rodar** `node --experimental-strip-types --test test/ip-logistics-status.test.mjs` em `apps/web` → falha (módulo inexistente).
- [ ] **Step 3: Implementar** as duas funções e os tipos acima; sem importar outros módulos de `lib/`.
- [ ] **Step 4: Rodar o teste** → passa.
- [ ] **Step 5: Commit** (`feat(ip): web helper that mirrors the informed status rule`).

### Task 3: Campo nas três telas, textos e cancelamento guiado

**Files:**
- Create: `apps/web/components/IpLogisticsStatusField.tsx`
- Modify: `apps/web/components/FollowupPanel.tsx` (`FieldEditor`, `payload`), `apps/web/components/ProcessWorkspace.tsx` (formulário de edição e `details` do cancelamento), `apps/web/components/NewOperationalRecord.tsx` (linha do seletor de Status informado, só o ramo sem invoice)
- Modify: `apps/web/lib/i18n/pt-BR.ts`, `en.ts`, `zh-CN.ts` (grupo novo `ipLogisticsStatus` com `derivedHint` e `cancelHint`)
- Create: `apps/web/test/ip-logistics-status-wiring.test.mjs`

**Interfaces:**
- Consumes: `logisticsStatusField` e `ShipmentDates` da Tarefa 2.
- Produces: `IpLogisticsStatusField({ label, value, dates, allowCancel, onChange, onCancel }: { label: string; value: string; dates: ShipmentDates | null; allowCancel: boolean; onChange: (value: string) => void; onCancel?: () => void })`. Somente leitura: `<input readOnly>` com o valor derivado e `<p className="muted">{m.ipLogisticsStatus.derivedHint}</p>`. Editável: `SearchableSelect` com as opções da função; escolher `CANCELLED` chama `onCancel()` e não `onChange`, e mostra `cancelHint` quando `onCancel` existe.

- [ ] **Step 1: Escrever `ip-logistics-status-wiring.test.mjs`** (teste de leitura dos fontes, no estilo de `tooltip.test.mjs`): nenhum dos três componentes contém `entity="logistics_status"` nem `entity: "logistics_status"` fora do catálogo de valores; `ip-post-shipment-fields.ts` mantém a chave `logisticsStatus` (o API a aceita); os três dicionários têm `ipLogisticsStatus.derivedHint` e `cancelHint` não vazios; `FollowupPanel.tsx` usa `IpLogisticsStatusField` com `allowCancel` e `router.push` para `/processes/<id>?cancelar=1`; `ProcessWorkspace.tsx` lê `cancelar` e controla o `open` do `details` do cancelamento.
- [ ] **Step 2: Rodar** o teste novo → falha.
- [ ] **Step 3: Textos.** `derivedHint`: pt-BR "Calculado pelas datas do IP: entrega, BL e chegada."; `cancelHint`: pt-BR "Cancelar um IP abre o cancelamento guiado." Traduzir em `en.ts` e `zh-CN.ts`.
- [ ] **Step 4: Criar o componente** com a interface acima.
- [ ] **Step 5: `FollowupPanel`.** Em `FieldEditor`, a chave `logisticsStatus` renderiza o componente com `dates` tiradas de `values.blDate`, `values.arrivalDate` e `values.deliveryDate` (o rascunho, então muda ao digitar a data), `allowCancel` e `onCancel` navegando para `/processes/<id>?cancelar=1`. Em `payload`, a chave `logisticsStatus` do IP envia `logisticsStatusField(...).value` (vazio vira `null`), para o valor enviado coincidir com o derivado.
- [ ] **Step 6: `ProcessWorkspace`.** Trocar o seletor pelo componente com `dates={null}` e `allowCancel`; `onCancel` abre o `details` do cancelamento (estado `cancelOpen`, também ligado a `?cancelar=1` na carga, só se `lifecycleActions` incluir `cancel`). O `saveProcess` continua conferindo o valor lido de volta (`saved.logisticsStatus !== (logisticsStatusDraft || null)`): o rascunho de um IP derivado carrega o valor gravado, então a conferência não muda.
- [ ] **Step 7: `NewOperationalRecord`.** Trocar o seletor do ramo sem invoice pelo componente com `dates={{}}` e `allowCancel={false}`; o ramo da invoice (campo fixo `WAITING SHIPMENT`) não muda.
- [ ] **Step 8: Rodar** o teste novo, o `i18n-coverage`, o `layout-consistency` e a suíte inteira da web; depois lint, `tsc --noEmit` e `next build` → tudo passa (exceto a falha antiga citada nas restrições).
- [ ] **Step 9: Commit** (`feat(ip): status field follows the dates and Cancelled opens the guided cancellation`).

### Task 4: Documentação e verificação completa

**Files:**
- Modify: `AGENTS.md` (um item em "Status da linha de produto": o informado é derivado das datas, manuais são Cancelled/Waiting Production/Waiting Shipment, gatilho M085)
- Modify: `apps/api/migrations/README.md` (uma linha para a M085, no estilo das vizinhas)

- [ ] **Step 1:** Atualizar os dois arquivos.
- [ ] **Step 2: Ciclo completo da API em `apps/api`:** `node node_modules/typescript/bin/tsc -p tsconfig.json` e a sequência (os `node test/…` do script `test`, incluindo `ip-status-sync-migration.test.mjs`) → passam. Ciclo completo da web como no passo 8 da Tarefa 3.
- [ ] **Step 3: Revisar o próprio diff** (código morto, `console.log`, arquivos fora do escopo, `next-env.d.ts` fora do commit) e commitar (`docs: IP informed status rule and M085`).
- [ ] **Step 4: Push** `git push production homologacao`; acompanhar o Preview (`npx --yes vercel@50.1.6 ls erp-comex --environment preview`) até `Ready` no commit enviado.

### Task 5: Liberação no HML (exige o seu OK antes de gravar)

**Files:**
- Modify: `deploy/hostinger/README.md` (registro do release, no molde das seções M083/M084)

- [ ] **Step 1 — parar e pedir autorização:** a migration grava no banco HML (ajusta IPs existentes e cria o gatilho). Antes de qualquer escrita, mostrar o ensaio e esperar o OK da pessoa.
- [ ] **Step 2: Backup** do HML (`/var/backups/import-erp/erp_po_totvs_hml_pre_m085_<UTC>.dump`), confirmando o nome do banco `erp_po_totvs_hml`.
- [ ] **Step 3: Ensaio** da M085 numa transação com `ROLLBACK` no HML, seguido de `ip-status-sync-hml.integration.mjs` rodando dentro do mesmo ensaio; registrar quantos IPs seriam alterados (esperado: NH-003/2026 passa a `CUSTOMS CLEARANCE`, NH-004/2026 também).
- [ ] **Step 4: Aplicar** a M085 numa transação que recusa outro banco e recusa ledger diferente de 84 (fica 85 depois; checksum LF do arquivo gerado com `git -c core.autocrlf=false archive`), depois montar o release da API (`dist` com o `tsc` desta versão), instalar com `install-api-release.sh` e conferir que a rota alterada responde (`GET` do IP pela função do `dist` contra o HML, só leitura, `--max-old-space-size=256`).
- [ ] **Step 5: Validar na tela** (`https://erp-comex-git-homologacao-eletra-comex.vercel.app`): NH-003 e NH-004 mostram Status informado `CUSTOMS CLEARANCE` somente leitura; informar a entrega do T5 num dos IPs muda o campo para `DELIVERED` ao salvar; um IP de teste sem datas oferece as três opções, e `Cancelled` abre o cancelamento guiado.
- [ ] **Step 6:** Tirar a foto `t5` com `hml-test-snapshot.mjs`, registrar o release no README de deploy e commitar (`docs(deploy): record the HML release of the synced IP status`).
