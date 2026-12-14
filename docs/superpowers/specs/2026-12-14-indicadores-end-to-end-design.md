# Tarefa: End to End como aba de Indicadores

## Objetivo

Concentrar a análise num lugar só: todo o End to End passa a ser a terceira aba de Indicadores, ao lado de Pré e Pós Embarque, e o item "End to End" sai do menu lateral.

## Abordagens consideradas

- **A. Mover indicadores e tabela**, deixando na tela antiga o modelo, a análise por PO e as metas. Não duplica, mas divide o End to End em dois lugares.
- **B. Mover só cartões e gráficos.** Perde o filtro imediato da tabela.
- **C. Levar tudo para a aba nova e tirar o item do menu.** Escolhida pelo usuário: nada se perde e há um único caminho visível.

## Requisitos

1. Indicadores ganha a aba **End to End** em `/reports/end-to-end`, depois de Pré Embarque e Pós Embarque. As abas aparecem nas três.
2. A aba traz a tela inteira de hoje, sem mudar comportamento: barra de cenário e animação, modelo de referência, cartões T0–T5, régua e marcos, filtros, gráficos, tabela e exportação.
3. As subtelas acompanham: `Modelo`, `Análise por PO` (`/reports/end-to-end/po`) e `Metas` (`/reports/end-to-end/targets`). Essa segunda linha de navegação tem estilo menor que a das abas de Indicadores.
4. O item "End to End" sai do menu lateral. "Indicadores" fica ativo nas três abas e nas subtelas.
5. Os endereços antigos (`/end-to-end`, `/po`, `/targets`, `/model`) redirecionam para os novos, mantendo os filtros da URL.
6. Os links internos (PO na tabela, "Abrir no End to End" na PO, seletor de PO) e a URL gravada pelos filtros usam os endereços novos.
7. "Como usar esta tela" continua abrindo o passo a passo do End to End; o guia passa a tratá-lo como aba de Indicadores. Textos nos três idiomas.

## Restrições

- Só a web muda: mesmas rotas da API, permissões, banco e exportações.
- A tela inicial continua em `/reports/pre`.
- Segue o `AGENTS.md` (tokens, `.tabs`/`.tab`, textos por `useI18n()`).

## Mudança de regra e de testes

Hoje toda tela do guia precisa ser um item do menu com o mesmo endereço (`AGENTS.md` e `onboarding.test.mjs`). Passa a valer: item do menu **ou aba de Indicadores**. `onboarding.test.mjs`, `sidebar-menu.test.mjs` e os testes que leem os endereços antigos são ajustados a essa regra, e o `AGENTS.md` é atualizado.

## Critérios de aceite

- As três abas abrem, e a aba atual fica marcada (teste).
- O menu não tem "End to End"; "Indicadores" fica ativo em `/reports/end-to-end/**` (teste).
- Cada endereço antigo redireciona com a mesma consulta (teste).
- Nenhum link da web aponta para `/end-to-end` (teste).
- A ajuda do guia em `/reports/end-to-end` abre o End to End, não os Indicadores gerais (teste).
- Lint, testes, type-check e build passam; Preview em `Ready`.

## Fora do escopo

- Mudar cálculos, filtros, gráficos ou colunas do End to End.
- Mudar o desenho das abas Pré e Pós Embarque além da aba nova.

## Pendência

Os prints do guia (`e2e-*` e `reports-*`) mostram o layout antigo. Precisam ser refeitos no HML depois do deploy, numa sessão com login; até lá, as áreas destacadas do End to End podem ficar deslocadas.

## Plano

1. Testes novos e ajustados (abas, menu, redirecionamentos, links, guia).
2. Abas de Indicadores num componente próprio e rotas novas.
3. Redirecionamentos, links e URL dos filtros.
4. Menu lateral, guia, dicionários e `AGENTS.md`.
5. Ciclo completo, push em `homologacao`, conferência do Preview e prints.
