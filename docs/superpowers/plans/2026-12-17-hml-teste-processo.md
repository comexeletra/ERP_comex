# HML limpo para testar o processo T0–T5 — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deixar o HML sem dados operacionais, com o estado anterior consultável em separado e uma "foto" por etapa do teste, mais o roteiro T0–T5.

**Architecture:** Três scripts novos em `deploy/hostinger/` (backup do HML, limpeza com ensaio e foto/diff), cada um com teste em `apps/api/test/`, mais um roteiro em `docs/`. A execução na VPS é a Tarefa 4, com portão de aprovação do usuário antes do `COMMIT`.

**Tech Stack:** Node 24 (`node --test`-style scripts do projeto, `pg` do release da API), Bash, PostgreSQL 16 em Docker na VPS.

**Spec:** `docs/superpowers/specs/2026-12-17-hml-teste-processo-design.md`

## Global Constraints

- Só o banco `erp_po_totvs_hml`. `erp_po_totvs_test` é **produção**: nenhum script novo pode citá-lo como alvo. `backup-erp-db.sh` tem esse nome fixo e **não deve ser usado**.
- Scripts Node avulsos na VPS: `--max-old-space-size=256`, `--env-file=/etc/import-erp/homologation-db.env`, `MIGRATION_ENV=isolated`.
- Nada de `ssh ... 'bash -s' < script` com `docker exec -i`: gravar o arquivo na VPS e rodar `bash arquivo < /dev/null`; comandos longos com `setsid nohup`. No Git Bash, `MSYS_NO_PATHCONV=1` e `ssh.exe` de `C:\Windows\System32\OpenSSH\`. Um `scp` e um `ssh` por rodada (a VPS recusa conexões em sequência).
- Pacote do release: `git -c core.autocrlf=false archive`.
- Não alterar variáveis da Vercel nem configuração da VPS; nenhuma mudança de API ou web, então não há deploy de aplicação.
- Mensagens de commit terminam com `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Branch `homologacao`; commit por caminho (há `apps/web/next-env.d.ts` modificado e alheio).
- Sem segredos em log, commit ou captura.

## Review Focus

- Limpeza rodada duas vezes: a segunda deve ser no-op sem erro (guardas `DO $empty$` não podem falhar em banco já vazio).
- Gatilhos: a limpeza usa `session_replication_role = replica` como o carregador; deve voltar a `origin` na mesma transação e a foto deve provar que cadastros ficaram intactos.
- Banco de consulta restaurado: deve recusar `INSERT` (read-only) e não ser alcançável pela API HML.
- Foto com tabela sem permissão ou inexistente: relatório marca `erro` na tabela, não aborta tudo.
- VPS sem espaço/memória: o restore de 475 MB só começa se houver espaço livre ≥ 2× o dump.

---

### Task 1: Foto do estado (`hml-test-snapshot.mjs`)

**Files:**
- Create: `deploy/hostinger/hml-test-snapshot.mjs`
- Test: `apps/api/test/hml-test-snapshot.test.mjs` (e acrescentá-lo ao script `test` de `apps/api/package.json`, antes de `web-route-contract.test.mjs`)

**Interfaces:**
- Produces:
  - `SNAPSHOT_SCHEMAS: readonly string[]` = `["procurement","imports","costs","catalog","migration","jobs","audit"]` (conferir contra os schemas reais do HML na Tarefa 4; o teste só confere que o export existe e não repete nomes).
  - `buildSnapshot(label: string, tables: {table: string, rows: number|null, error?: string}[], keys: {purchaseOrders: string[], importProcesses: string[], purchaseRequests: string[]}, takenAt: string): Snapshot`
  - `diffSnapshots(a: Snapshot, b: Snapshot): {table: string, before: number|null, after: number|null}[]` — só tabelas cujo número mudou, ordenadas por nome; inclui `purchaseOrders`/`importProcesses`/`purchaseRequests` adicionadas e removidas como linhas `keys.<nome>` com a lista em `added`/`removed`.
  - CLI: `node hml-test-snapshot.mjs take <label>` grava `hml-snapshot-<label>.json` no diretório atual e imprime o resumo; `node hml-test-snapshot.mjs diff <a.json> <b.json>` imprime o diff. Recusa qualquer `DATABASE_URL` que não termine em `/erp_po_totvs_hml` (reutilizar `assertHmlDatabase` de `check-hml-database.mjs`). Só `SELECT`.

- [ ] **Step 1: Write the failing tests** em `hml-test-snapshot.test.mjs`:
  - `buildSnapshot` guarda label, `takenAt` e as tabelas na ordem de nome.
  - `diffSnapshots` entre duas fotos com `procurement.purchase_order` 0→3 devolve `[{table:"procurement.purchase_order",before:0,after:3}]` e ignora tabelas iguais.
  - tabela com `error` nos dois lados não aparece no diff; com `error` só num lado aparece com `null`.
  - `keys.purchaseOrders` `["A"]`→`["A","B"]` devolve `added:["B"]`.
  - CLI recusa `DATABASE_URL=postgres://u@h/erp_po_totvs_test` (spawn do script, exit code ≠ 0, mensagem de `assertHmlDatabase`).
- [ ] **Step 2: Run** `node apps/api/test/hml-test-snapshot.test.mjs` — Expected: FAIL (módulo inexistente).
- [ ] **Step 3: Implement** o módulo. A lista de tabelas vem de `information_schema.tables` dos `SNAPSHOT_SCHEMAS` (tabelas base), contagem exata por `SELECT count(*)` com `pg` (`max: 1`, `statement_timeout` de 30 s); `pg` é carregado do release como em `hml-simulation.mjs` (`createRequire` sobre `ERP_API_RELEASE_DIR`). Chaves: `po_number` de `procurement.purchase_order`, número do IP de `imports.import_process` e número da SC de `procurement.purchase_request` (conferir os nomes reais das colunas no HML na Tarefa 4 antes de gravar o script no release; ajustar aqui, não no teste).
- [ ] **Step 4: Run** o teste — Expected: PASS.
- [ ] **Step 5: Commit** `git add deploy/hostinger/hml-test-snapshot.mjs apps/api/test/hml-test-snapshot.test.mjs apps/api/package.json && git commit -m "feat(deploy): HML snapshot and diff for step-by-step process tests" -- <esses caminhos>`

### Task 2: Limpeza dos dados operacionais (`reset-hml-operational-data.mjs`)

**Files:**
- Create: `deploy/hostinger/reset-hml-operational-data.mjs`
- Test: `apps/api/test/hml-reset-operational-data.test.mjs` (também no script `test`)

**Interfaces:**
- Produces: `renderResetSql({commit: boolean}): string` e CLI `node reset-hml-operational-data.mjs [--commit]` que gera o SQL em `reset-hml-operational-data.sql` (não conecta ao banco, como `import-follow-up-workbook.py`); rodado com `psql` na VPS. Sem `--commit` termina em `ROLLBACK`.
- Consumes: a lista `WIPE_SIMULATION` e `REPLACE_PREVIOUS_LOAD` de `deploy/hostinger/import-follow-up-workbook.py` (linhas 646–672).

- [ ] **Step 1: Write the failing tests:**
  - o SQL abre com `\set ON_ERROR_STOP on`, `BEGIN;` e um `DO` que levanta exceção se `current_database() <> 'erp_po_totvs_hml'`;
  - a sequência de `DELETE FROM` é idêntica (as mesmas 11 tabelas, na mesma ordem) à do bloco `WIPE_SIMULATION` do carregador (o teste lê o `.py`); `migration.source_row`, `data_issue`, `quality_review` e `quality_rule_waiver` nunca são apagadas (decisão do usuário, 2026-12-17: não refazer a qualidade);
  - `session_replication_role = replica` é ligado e volta a `origin` antes do fim;
  - termina em `ROLLBACK;` sem `commit` e em `COMMIT;` com `commit: true`;
  - nunca contém a string `erp_po_totvs_test`;
  - após os `DELETE`, um `DO` confere 0 linhas em `procurement.purchase_order`, `imports.import_process`, `procurement.purchase_request` e levanta exceção se sobrar.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** `renderResetSql`. Cadastros, usuários, cargas de referência e `migration.import_batch` não são tocados. `jobs.export_job`, auditoria e outbox ficam (histórico); decidir na Tarefa 4, com a foto, se exportações antigas atrapalham e, só então, acrescentar ao spec.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** dos dois arquivos (+ `package.json`): `feat(deploy): reset script for the operational data of HML`.

### Task 3: Backup e banco de consulta do HML

**Files:**
- Create: `deploy/hostinger/backup-hml-db.sh`, `deploy/hostinger/restore-hml-reference.sh`
- Test: `apps/api/test/hml-backup-scripts.test.mjs` (também no script `test`)

**Interfaces:**
- `backup-hml-db.sh`: igual a `backup-erp-db.sh`, mas `erp_po_totvs_hml`, arquivo `/var/backups/import-erp/erp_po_totvs_hml_pre_process_test_<UTC>.dump`, conferindo `pg_restore --list` e a restauração temporária com a contagem de migrations; recusa começar com menos de 2× o tamanho estimado do banco livre em `/var/backups/import-erp`.
- `restore-hml-reference.sh <dump>`: cria `erp_po_totvs_hml_antes_teste` a partir do dump, confere as migrations e as contagens das tabelas de `procurement.purchase_order`/`imports.import_process`, depois `ALTER DATABASE … SET default_transaction_read_only = on` e `REVOKE CONNECT … FROM PUBLIC`. Recusa se o banco já existir (nunca sobrescreve).

- [ ] **Step 1: Write the failing tests** (leitura estática dos `.sh`): ambos começam com `set -euo pipefail`; nenhum contém `erp_po_totvs_test` fora de comentário; `backup-hml-db.sh` contém `erp_po_totvs_hml` e `pg_restore --list`; `restore-hml-reference.sh` contém `default_transaction_read_only`, `REVOKE CONNECT` e usa `createdb` sem `--force`/`dropdb` do banco de consulta; `bash -n` passa nos dois (pular se `bash` ausente).
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** os dois scripts a partir de `backup-erp-db.sh`, sem alterá-lo.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit**: `feat(deploy): HML backup and read-only reference database scripts`.

### Task 4: Execução no HML (operacional, com portão do usuário)

**Files:** Modify: `deploy/hostinger/README.md` (seção datada com backup, SHA-256, contagens e foto antes/depois).

Sem alteração de código de aplicação; nada a publicar na Vercel. Comandos de uma única rodada de `scp` + `ssh`, com `setsid nohup` e log lido depois.

- [ ] **Step 1: Pré-checagem (só leitura).** Enviar `check-hml-database.mjs` e `hml-test-snapshot.mjs`; rodar `node --env-file=/etc/import-erp/homologation-db.env check-hml-database.mjs` (esperado: exit 0) e `hml-test-snapshot.mjs take antes`. Conferir os schemas e colunas reais; ajustar a Tarefa 1 se divergirem. Conferir espaço livre (`df`) e memória (`free -m`).
- [ ] **Step 1b: Ficha da PO 022822.** Ainda antes da limpeza, exportar da consulta (só leitura) o dossiê da PO 022822 e dos IPs `NH-003/2026` e `NH-004/2026` (datas de cada etapa, canal, documentos) para o roteiro; conferir que o número 022822 pode ser criado de novo após a limpeza (a regra de PO excluída vale para exclusão pela API, não para a limpeza por SQL; se houver registro de número usado, parar e perguntar).
- [ ] **Step 2: Backup.** `backup-hml-db.sh`; registrar caminho, bytes e SHA-256. Esperado: "Restore check: N migrations".
- [ ] **Step 3: Banco de consulta.** `restore-hml-reference.sh <dump>`; provar que `INSERT` nele falha e que as contagens batem com a foto `antes`.
- [ ] **Step 4: Ensaio da limpeza.** Gerar o SQL sem `--commit`, rodar com `psql` no HML (termina em ROLLBACK); a foto `take ensaio` deve ser idêntica à `antes` (diff vazio).
- [ ] **Step 5: PORTÃO.** Apresentar ao usuário o backup, as contagens que serão apagadas e o que fica; só prosseguir com "pode apagar".
- [ ] **Step 6: Limpeza real** (`--commit`), `take depois-limpeza`, `diff antes depois-limpeza`: operacionais em 0, cadastros/usuários/cargas inalterados. Segunda execução da limpeza: sem erro.
- [ ] **Step 7: Verificar a plataforma.** Preview/HML abre e as telas respondem vazias, sem erro 500 (via `npx --yes vercel@50.1.6 curl ... --deployment` ou o domínio estável de HML, conforme AGENTS.md); API HML segue com health 200.
- [ ] **Step 8: Registrar e commitar** no README de `deploy/hostinger` e `git push production homologacao`.

### Task 5: Roteiro de teste T0–T5

**Files:**
- Create: `docs/ROTEIRO_TESTE_PROCESSO_T0_T5.md`
- Test: `apps/api/test/hml-test-roteiro.test.mjs` (também no script `test`)

- [ ] **Step 1: Write the failing test:** o roteiro tem uma seção `## Ciclo de vida da PO` com as transições `Encerrar PO`/`Reabrir PO`, `Cancelar PO`/`Reativar PO` e `Excluir da carteira`/`Restaurar PO` (rótulos de `pt-BR.ts`, chave `lifecycle`), os bloqueios `PO_HAS_ACTIVE_ALLOCATIONS`, `PO_NOT_ACTIVE`, `PO_NOT_CLOSED` e a coluna "Esperado × obtido"; tem uma seção `## T0` … `## T5`; cada uma contém as linhas `Tela:`, `Quem:`, `Preencher:`, `Conferir:` e `Foto:` com o comando `node hml-test-snapshot.mjs take <etapa>`; contém uma seção "Antes de começar" e outra "Como comparar" (`diff` entre fotos e consulta ao banco `erp_po_totvs_hml_antes_teste`).
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Escrever o roteiro** em português a partir do guia `/onboarding` (`apps/web/lib/onboarding.ts` e o capítulo 2 de `apps/web/lib/i18n/pt-BR.ts`) e de `apps/web/lib/e2e-flow.ts` (responsável e prazo por etapa): T0 plano comercial (data de recebimento e necessidade) → T1 SC no PCM (`/pcm`) → T2 PO e envio → T3 produção HQ (MTS ou Não MTS na PO) → T4 IP, invoice e transporte (BL, Departure, ETA, Arrival; auditoria de invoice) → T5 DUIMP, desembaraço e entrega. Cada etapa diz o que conferir em End to End, Pré e Pós Embarque. Só usar nomes de tela e campo que existam nos dicionários; conferir cada um por busca antes de citar. Usar a PO 022822 do spec como caso de teste: o roteiro traz a ficha com os valores a digitar (SC 014213, linhas, quantidades, preços, datas de T0, SC, PO, ETD, BL, ETA, DUIMP, entrega) lidos do HML na Tarefa 4 passo 1, antes da limpeza, e a tabela "esperado × obtido" por etapa.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit**: `docs: step-by-step roteiro to test the T0-T5 process on HML`.

---

## Verificação final

`cd apps/api && npm test` e `npx tsc -p tsconfig.json` (build) passam; os testes do `apps/web` não mudam (nenhum arquivo web alterado). Rodar `git diff --stat` e conferir que só há arquivos deste plano.

## Auto-revisão

- Spec: backup (T3/T4), limpeza (T2/T4), banco de consulta (T3/T4), foto (T1), roteiro (T5), aceite "plataforma abre vazia" (T4 passo 7). Sem lacunas.
- Nomes consistentes: `renderResetSql`, `buildSnapshot`, `diffSnapshots`, `erp_po_totvs_hml_antes_teste`.
- Risco aberto, declarado: nomes reais de schemas/colunas só se confirmam no HML na T4 passo 1; a T1 prevê o ajuste.
