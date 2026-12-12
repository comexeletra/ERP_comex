# Tarefa: Menu lateral mais limpo e Indicadores como tela inicial

## Objetivo

Reduzir o ruído visual da sidebar (grupos de 1 item, acordeões, ícones repetidos, rodapé com 5 controles) e fazer a plataforma abrir em Indicadores, sem mudar rotas, permissões ou dados.

## Requisitos

1. **Tela inicial.** O login (sem troca de senha pendente) leva a `/reports/pre`, e a marca no topo da sidebar também. A carteira de POs continua em `/`; os links "voltar à carteira" não mudam.
2. **Estrutura do menu**, de cima para baixo:
   - `Indicadores` (`/reports/pre`, casa com `/reports/*`), sem cabeçalho.
   - `Primeiros passos` (`/onboarding`), sem cabeçalho.
   - `Operação`, cabeçalho fixo sem seta: Pré embarque · POs, Carteira por produto, Pós embarque · IPs, Follow Up, End to End, Auditoria de invoice e, para Master, Administrador e PCM, Solicitações de Compra.
   - `Cadastros`, sem cabeçalho.
   - `Apoio`, o único grupo recolhível, que abre sozinho quando a página atual é dele: Qualidade dos dados, Auditoria da planilha, Linhas sem IP, Linhas sem PO e, só para Master, Gerenciar acessos e Fila de eventos.
3. **Nomes.** "End-to-end" passa a "End to End" nos três idiomas. Os demais nomes ficam.
4. **Ícones.** Carteira por produto, Follow Up e Auditoria da planilha ganham ícone próprio; nenhum ícone se repete no menu.
5. **Conta.** O rodapé fica com o avatar e o nome numa linha. O clique abre um menu (portal, para não ser cortado pela sidebar) com nome, papel e importadoras, idioma, tema, trocar senha e sair. Fecha com `Esc` e clique fora, devolve o foco ao avatar e funciona com a sidebar recolhida.
6. Textos novos (grupo Apoio, menu da conta) nos três dicionários. As chaves `groups.management`, `groups.operation` e `items.*` continuam, porque eyebrows e o guia as usam.

## Restrições

- Segue o `AGENTS.md`: cores só por tokens, escalas `--fs-*`, `--radius-*`, `--z-*`, sem `!important`, toda classe do JSX com regra e regra sem uso removida, `Tooltip` em vez de `title`, textos por `useI18n()`.
- As chaves e os endereços dos itens continuam iguais aos de `ONBOARDING_SCREENS`. O guia continua acessível a todos os perfis.
- O menu recolhido por ícones e o layout abaixo de 760 px continuam funcionando.
- Sem mudança de rota, permissão, API ou banco.

## Critérios de aceite

- Login e marca levam a `/reports/pre`; com troca de senha pendente, o login ainda leva a `/change-password`.
- A ordem e a estrutura do requisito 2 estão no código e cobertas por teste; um grupo sem item visível não aparece.
- Nenhum ícone se repete entre os itens do menu (teste).
- O menu da conta abre, fecha com `Esc` e com clique fora, e contém idioma, tema, senha e sair (teste).
- `i18n`, `layout-consistency`, `onboarding`, `tooltip` e `theme-ripple` continuam passando, com ajuste apenas onde o código mudou de lugar.
- Lint, testes e build da web passam; Preview em `Ready`.

## Fora do escopo

- Mudar a carteira de POs de `/` para outro endereço.
- Renomear telas além de "End to End", ou mexer em textos do guia que citem menus.
- Remover telas, colunas ou funcionalidades.

## Plano

1. Testes novos e ajustados (estrutura do menu, ícones únicos, tela inicial, menu da conta).
2. Estrutura dos grupos, ordem e tela inicial (`AppSidebar`, `sidebar-groups`, login).
3. Ícones e nome nos três dicionários.
4. Menu da conta (componente próprio, CSS, dicionários).
5. Ciclo completo, push em `homologacao` e conferência do Preview.
