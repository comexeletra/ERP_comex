# Tarefa: Limpeza do repositório (arquivos soltos, scripts e docs sem uso)

## Objetivo

Deixar o repositório só com o que o processo (PO do Protheus → IP → Follow Up → End to End T0–T5 → Pós Embarque) e a operação (deploy, testes, regras do `AGENTS.md`) realmente usam. Nada muda para o usuário final: é remoção de arquivos sem leitor.

## Requisitos

1. `.tmp/` (guarda chave SSH, pacotes de release e logs) entra no `.gitignore`. Hoje está como não rastreada e não ignorada.
2. Remover da raiz: `FluxoE2E.jsx`, `FluxoE2E.css` (protótipo descartado pela decisão D-02), `prints/` (47 imagens; as do produto estão em `apps/web/public/onboarding/`), `production-operational-values-batch/` (20 JSONs sem leitor), `hast.md` (vazio).
3. Remover `api-migration-test.tar.gz` (sem leitor; os checklists antigos só mandavam preservá-lo).
4. Remover `CHECKLIST_IMPLEMENTACAO.md`, `CHECKLIST_ATUAL_IMPLEMENTACAO.md` e `PROMPT_PROXIMA_SESSAO.md` (histórico de setembro e outubro). Ajustar os links em `README.md`, `TRABALHAR_EM_DUAS_MAQUINAS.md`, `VERCEL_SETUP.md`, `Plano_Implementacao_ERP_PO_TOTVS.md` e `apps/api/migrations/README.md`.
5. Remover de `deploy/hostinger/` os ensaios e releases pontuais de migrations já aplicadas (lista abaixo). Ficam os scripts vivos citados no `AGENTS.md`, usados por testes ou pelo CI.
6. Remover de `docs/` somente os arquivos que a pessoa marcar como entregues (lista abaixo).

## Restrições

- Branch `homologacao`, commits pequenos, um por grupo. Preservar `apps/web/next-env.d.ts` e o que não for da tarefa.
- Não tocar em banco, migrations, produção, `.local-keys/`, planilhas `.xlsx` ignoradas nem na pasta `data/`.
- Não apagar o log de releases de `deploy/hostinger/README.md`: é o registro que o `AGENTS.md` manda consultar.
- Não mostrar nem copiar o conteúdo de `.tmp/e2e-ssh-private-key`.

## Critérios de aceite

- `git status` não lista mais `.tmp/`.
- Nenhum arquivo versionado referencia caminho removido, exceto o log histórico do `deploy/hostinger/README.md` (verificado com `git grep`).
- Testes, lint, type-check e build da web e da API passam, e os testes Python do CI (`test_*.py` de `deploy/hostinger`) continuam passando.
- Preview da `homologacao` em `Ready` e `/login` respondendo.

## Fora do escopo

- Remover as tabelas `procurement.import_request*` (M011–M013): exige migration e aprovação própria.
- Remover telas, colunas ou funcionalidades (próximas etapas da conversa).
- Encurtar o log de releases do `deploy/hostinger/README.md`.
- Planilhas e `data/`, que já estão fora do Git.

## Listas exatas

### Scripts de `deploy/hostinger/` a remover

Ensaios e releases de migrations antigas, sem referência no CI, nos testes ou no `AGENTS.md`:

- `release-m010.sh`, `release-m011.sh`, `release-m012.sh`, `release-m013.sh`, `release-m014.sh`, `release-m015.sh`, `release-m017.sh`, `release-m018.sh`, `release-m020.sh`, `release-m021-api.sh`, `release-m024.sh`, `release-m025.sh`, `release-m026.sh`, `release-m027.sh`, `release-m031-api.sh`, `release-m031.sh`, `release-m032.sh`, `release-api-m026-followup.sh`, `release-portfolio-summary.sh`, `release-source-audit.sh`
- `validate-m008-on-copy.sh`, `validate-m009…m032-on-copy.py` (todos os existentes), `validate-m065-on-copy.sql`, `validate-m066-on-copy.sql`, `apply-m008-selected-db.sh`
- `verify-m010…m020-operational.*`, `verify-catalog-source.sh/.sql`, `verify-rf06-read.sh/.sql`

Ficam: `rehearse-*`, `verify-follow-up-load.mjs`, `verify-commercial-plan-dates.mjs`, `verify-homologation-db.sh`, `verify-api-ready.sh`, `verify-public-api.sh`, `verify-vercel-deploy.py`, `backup-*`, `import-*`, `export-*`, `seed-hml-*`, `check-hml-database.mjs`, `install-*`, `enable-*`, `create-*`, `provision-*`, `publish-*`, `pin-*`, `prepare-*`, `inspect-*`, `activate-pinned-db-tls.sh`, os `.service`, `nginx-api.conf.example`, `requirements-historical-import.txt`, `test_*.py` e, enquanto o CI os testa, `import-historical-workbook.py` e `preview-historical-workbook.py`.

### Docs de `docs/` candidatos (nenhum arquivo do repositório os cita)

Sem referência alguma: `ALINHAMENTO_ROTAS_E_TESTES`, `ANALISE_ADERENCIA_OPERACAO_COMEX`, `AUDITORIA_COMPATIBILIDADE_API`, `AUDITORIA_TABELA_ORIGEM`, `CAMPOS_SELECIONAVEIS_PO`, `CATALOGO_M010`, `ESCALABILIDADE_E_FILAS`, `HOMOLOGACAO`, `MAPEAMENTO_ENTIDADES_OPERACIONAIS`, `MONITOR_OUTBOX`, `PCM_SOLICITACOES_COMPRA`, `PLANO_CALENDARIO_CUSTOM`, `PLANO_E2E_GRAFICOS_VISUAL`, `PLANO_SC_NA_RESTAURACAO_PO`, `PREVIA_PLANILHA`, `PROMPT_ONBOARDING_CADASTROS`, `SOLICITACOES_M011`.

Citados só por outro doc: `EXPORTACAO_CARTEIRA`, `MAPA_COMPLETO_SC_PO_IP`, `MAPEAMENTO_SALVAMENTO_PO_IP`, `PLANO_ICMS_IMPORTACAO`, `PLANO_SC_NA_PO_EXISTENTE`, `VALIDACAO_DASHBOARDS_E_E2E_PO_IP`, `workbook_audit.py`.

Ficam todos os demais (citados no `AGENTS.md`, no código ou nos testes). A pessoa confirma quais dos candidatos já foram entregues e podem sair; o que não for confirmado fica.

## Plano

1. Corrigir o `.gitignore` (`.tmp/`) e confirmar com `git status`.
2. Remover protótipo, `prints/`, JSONs soltos, `hast.md` e o `.tar.gz`; rodar `git grep` pelos nomes.
3. Remover os scripts da lista; rodar os testes Python do CI.
4. Remover checklists e prompt e ajustar os links dos documentos que os citam.
5. Remover os docs confirmados; ajustar referências.
6. Ciclo completo (testes, lint, type-check, build), push em `homologacao` e conferência do Preview.
