# Implementation plan: End to End como aba de Indicadores

> Execução inline, nesta sessão, tarefa por tarefa, com teste antes do código.

**Goal:** o End to End inteiro passa a ser a terceira aba de Indicadores e sai do menu lateral.

**Architecture:** as páginas mudam para `app/reports/end-to-end/**`; `components/ReportTabs.tsx` é a barra das três abas; os endereços antigos viram `redirects()` em `next.config.ts`, que preservam a consulta. Só a web muda.

**Spec:** `docs/superpowers/specs/2026-12-14-indicadores-end-to-end-design.md`

## Global Constraints

- Mesmas rotas da API, permissões, banco e exportações. Tela inicial continua `/reports/pre`.
- Textos nos três dicionários; `.tabs`/`.tab`; cores e tamanhos por tokens.

## Review Focus

- Link salvo com filtros (`/end-to-end?stage=T3&page=2`) abre a aba nova com os mesmos filtros.
- Mudar um filtro na aba nova não pode voltar a gravar `/end-to-end` na URL.
- A ajuda do guia em `/reports/end-to-end` abre o End to End, não os painéis.

### Task 1: abas, rotas, redirecionamentos e menu

**Files:** criar `components/ReportTabs.tsx` e `app/reports/end-to-end/{page,po/page,targets/page}.tsx`; apagar `app/end-to-end/**`; modificar `next.config.ts`, `components/{ReportsView,E2eTabs,E2eLinesView,E2ePoAnalysis,E2ePoPicker,E2eTargetsView,PurchaseOrderWorkspace,SidebarIcon}.tsx`, `lib/sidebar-menu.ts`, `app/styles/features/e2e.css`, dicionários. Teste novo `test/report-tabs.test.mjs`.

**Interfaces:** `ReportTabs({ current: "pre" | "post" | "endToEnd" })`.

- [ ] Testes: `nextConfig.redirects()` devolve `/end-to-end/model` → `/reports/end-to-end` e `/end-to-end/:path*` → `/reports/end-to-end/:path*`, `permanent: false`; `ReportTabs` tem as três abas na ordem; as três telas internas e `ReportsView` a usam; nenhum arquivo de `app/` ou `components/` contém `"/end-to-end`; o menu não tem `endToEnd` e `indicators` fica ativo em `/reports/end-to-end/po`.
- [ ] Ajustar os testes que fixam os endereços antigos; rodar e ver falhar.
- [ ] Implementar; rodar e ver passar; commit `feat: End to End is a tab of Indicadores and leaves the sidebar`.

### Task 2: guia e regra do projeto

**Files:** `lib/onboarding.ts`, dicionários, `test/onboarding.test.mjs`, `AGENTS.md`.

- [ ] Testes: a tela `endToEnd` do guia tem `href: "/reports/end-to-end"`; `onboardingHelpForPath("/reports/end-to-end/po") === "endToEnd"`; cada tela do guia é item do menu ou aba de Indicadores.
- [ ] Rodar e ver falhar; implementar (prefixo `/reports/end-to-end` antes de `/reports`; textos dos passos 1 de `endToEnd` e `indicators`); rodar e ver passar; commit.

### Task 3: verificar e publicar

- [ ] `pnpm lint`, `pnpm test`, `pnpm build` em `apps/web`.
- [ ] Revisar o diff; `git push production homologacao`; Preview `Ready` e endereços conferidos.
