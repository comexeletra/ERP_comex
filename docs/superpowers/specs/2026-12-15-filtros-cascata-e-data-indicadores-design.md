# Tarefa: listas em cascata e filtro de data Ano > Mês > Dia no Pós Embarque, Pré Embarque e End to End

Pedido do usuário em 2026-12-15: levar para as três telas de Indicadores os dois conceitos que o Follow Up já tem, e só eles:
(1) listas de filtro sincronizadas entre si (cascata, `7e6a040`); (2) filtro de data com De/Até fixo e árvore Ano > Mês > Dia
(`fccaf13`, `807e47e`; etapa 2 de `docs/PLANO_FILTRO_DATA_HIERARQUICO.md`). Fora esses dois, nada muda no Follow Up nem nas telas.

## Objetivo

Cada lista e cada data de filtro só mostra valores que existem nas linhas que passam pelos *outros* filtros, como no Excel e no
Power BI, e o campo de data troca atalhos e período relativo por De/Até + árvore pesquisável. Hoje as três telas carregam as
opções uma vez, sem relação com os filtros, e usam o `DateRangeFilter` com atalhos.

## Campos de cada tela (o que entra na consulta de opções)

| Tela | Listas | Data | Colunas na chamada |
|---|---|---|---|
| Pós Embarque (`/reports/post`) | Modal, Importadora, Status, Prioridade | Date (entrega ou hoje) | 5 |
| Pré Embarque (`/reports/pre`) | Demanda, Solicitante, Grupo, Fornecedor, Finalidade, Importadora, Modal, Status, Prioridade | Necessidade | 10 |
| End to End (`/reports/end-to-end`) | PO, Importadora, Produto, IP, Status, Grupo, Finalidade | Necessidade e ETA | 9 |

(Correção de 2026-12-15: o "11 listas + 9 datas" que citei antes é da aba *Pré Embarque do Follow Up*, não do painel Pré
Embarque. Nenhuma das três telas chega perto do limite de 20 colunas; o cuidado com as chamadas é outro e está abaixo.)

## Requisitos

### Cascata
1. Cada lista tem só os valores das linhas que passam pelos filtros dos outros campos do formulário; o próprio filtro da lista
   não a restringe (dá para ampliar a escolha). Contagens seguem a mesma regra. O De/Até da própria data restringe a árvore dela.
2. A tela envia o que está sendo editado, sem esperar o Aplicar, depois que os cliques param (`useDebouncedValue`); as listas
   antigas ficam na tela até as novas chegarem; falha das opções mostra o aviso e deixa os campos com os valores escolhidos.
3. O que estreita as listas: listas, Status, Prioridade e data do formulário. Escolhas só de gráfico (Pós: canal e tipo de
   desembaraço; Pré: aging; E2E: prazo, faixa de atraso, etapa) e campos de texto da Pré e do E2E (SC, IP, PO, código e
   descrição) **não** estreitam as listas (decisão minha, ver "Decisões minhas"). No Pós, o campo IP (texto) estreita, porque o
   cálculo já está em memória.

### Repartição das chamadas (o cuidado pedido pelo usuário)
4. **Uma só chamada de opções por tela**, com todos os campos dela (5, 10 e 9 colunas; teste garante ≤ 20, o limite da API), nunca
   uma por campo. Se uma tela passar de 20, a web reparte em chamadas de no máximo 20, **em sequência**, não em paralelo.
5. A chamada espera os cliques pararem (mesmo atraso do resumo e da tabela, 250 ms), cancela a anterior (`AbortController`) e só
   sai quando um filtro muda; a abertura da tela faz uma chamada.
6. **O banco é lido no máximo uma vez a cada 15 s por escopo**: a API guarda em memória (`createSharedCache`, como o Follow Up) o
   conjunto de valores distintos de cada tela, e a cascata de cada pedido é calculada em memória sobre ele. Pedidos simultâneos
   do mesmo escopo esperam um só cálculo; o cálculo só cancela quando todos os que o esperam saíram; erro não fica guardado.
7. A rota passa pela fila `work-gate.ts` já criada em `server.ts` (máx. 2 cálculos ao mesmo tempo) e usa o pool de 5 conexões
   sem segurar conexão entre pedidos. O cache guarda no máximo 4 escopos. Antes de implementar a Pré e o E2E, conferir no HML
   quantas combinações distintas existem (memória da API: heap de 2.240 MB, ver AGENTS.md).
8. Resumo e tabela continuam como estão (mesma fila); a consulta de opções não os substitui nem os atrasa.

### Filtro de data
9. `DateTreeFilter` no lugar do `DateRangeFilter` nas três telas, e no E2E também no lugar dos dois campos "ETA de / até" (o ETA vira um segundo filtro de data, com a mesma árvore; pedido do usuário em 2026-12-15): De/Até fixo, pesquisa, árvore Ano > Mês > Dia com contagem,
   "(Vazio)" quando há linhas sem data, calendário que se oculta. Saem os atalhos, o período relativo e o `datePeriod` /
   `necessityPeriod` da URL (link antigo abre normalmente, ignorando a parte relativa).
10. A API de cada tela passa a aceitar `dates` (prefixos `YYYY`, `YYYY-MM`, `YYYY-MM-DD`, até 200) e `blank`, somados ao De/Até
    (E). Prefixo malformado ou acima de 200 itens: 400. Linha sem data só passa com `blank`. A data do Pós (entrega ou hoje) nunca
    é vazia, então a opção "(Vazio)" não aparece nela.
11. **A exportação e o resumo/tabela leem o mesmo filtro**: o corpo da exportação de cada tela carrega `dates`/`blank`, para a
    planilha sair com as mesmas linhas da tabela. O formato na URL e na API (parâmetros repetidos) fica a cargo de quem
    implementa, com teste de ida e volta, inclusive o estado "nenhum item marcado".

### Comum
12. Textos nos três dicionários; funções de `lib/` recebem `m: Messages`; cores só em `tokens.css`; `Tooltip` sem `title`.
13. Web e API sobem juntas (a API antiga recusa `dates`/`blank`); API primeiro no HML, validada, depois a web.

## Abordagens consideradas (para a Pré e o E2E, que calculam em SQL)

- **A. Conjunto de valores distintos em cache + cascata em memória (escolhida).** Uma consulta lê, por escopo, as combinações
  distintas dos campos de filtro com a contagem de linhas; as listas de cada pedido saem de um filtro em memória. Banco: uma
  leitura por 15 s. Limite: campos de texto não entram na cascata.
- B. Uma consulta SQL por lista, com os outros filtros. Cascata completa (inclui texto), mas 8 a 10 consultas pesadas por clique,
  contra um pool de 5 conexões e uma fila de 2: reproduz o problema de carga que a fila existe para evitar.
- C. Reaproveitar o cálculo do resumo. Não serve: o resumo agrega por status e não guarda os valores dos campos.
  No Pós a abordagem A é ainda mais simples: o cálculo de IPs já é em memória, e basta guardá-lo.

## Restrições

- Segue `AGENTS.md`: teste primeiro, i18n, `layout-consistency`, `tooltip`, `i18n-coverage`, sem `!important`.
- Sem migration e sem escrita no banco. Leitura só no HML, com `--max-old-space-size=256` nos ensaios.
- Não importar valores entre módulos de `lib/`; o `DateTreeFilter` e `lib/date-tree.ts` são reaproveitados como estão.
- A exportação existente não muda de formato; só aceita os filtros novos (requisito 11).

## Critérios de aceite (cada um com teste)

- A) API de cada tela: a lista de uma coluna omite valores que os outros filtros excluem e ignora o próprio filtro; a data respeita o
  próprio De/Até e ignora os próprios `dates`/`blank`.
- B) API: `dates`/`blank` filtram por prefixo, somam com De/Até, recusam prefixo inválido e mais de 200 itens.
- C) Cache: duas consultas de opções dentro de 15 s leem o banco uma vez; erro não fica guardado; pedido cancelado não deixa
  cálculo órfão; passa pela fila de `work-gate`.
- D) Web: um único pedido de opções por mudança de filtro, depois do atraso, com cancelamento do anterior; nunca mais de 20
  colunas por chamada.
- E) Contrato web-API: a consulta de opções de cada tela e os parâmetros de data da web são os que a API lê (incluindo a
  exportação).
- F) Componente: sem atalhos nem período relativo nas três telas (teste de fonte); classes com regra de CSS.
- G) Ensaio no HML, só leitura: marcar um mês na data reduz as linhas e as listas acompanham; as três telas respondem pela
  função do `dist` do release, e um ensaio de rajada de cliques não passa de 2 cálculos simultâneos.

## Fora do escopo

- Follow Up (já feito), a leitura da tabela só depois do primeiro filtro, mudar a regra de cada data, novas colunas ou
  exportações novas, campos de texto na cascata da Pré e do E2E.

## Decisões minhas (podem ser trocadas)

1. Ordem: Pós Embarque, depois Pré Embarque, depois End to End, uma tela por publicação.
2. Escolhas só de gráfico não estreitam as listas na Pré e no E2E. (Os campos de texto da Pré eram excluídos da cascata; em 2026-12-15 o
   usuário pediu que PO, SC, IP, Código do produto e Descrição do produto deixem de ser texto livre e virem listas pesquisáveis com
   opções, "como já temos em outros casos" (End to End, Follow Up): na Pré eles passam a ser listas (`purchaseOrder`, `scNumber`,
   `ipNumber`, `productCode`, `productDescription`, valores exatos, até 500), entram nas 15 colunas da chamada de opções e na cascata.)
3. O ETA do E2E é a data da linha (`line_eta`: ETA confirmado ou ETD + 55 dias no marítimo / + 10 nos demais); linha sem IP tem ETA vazio e aparece em "(Vazio)". Os parâmetros `etaFrom`/`etaTo` da API continuam valendo e ganham `etaDates`/`etaBlank`.

## Plano

Para cada tela, nesta ordem (Pós, Pré, E2E):
1. Conferir no HML (só leitura) o volume de combinações distintas da tela.
2. Testes da API (A, B, C) e implementação: conjunto distinto em cache, cascata, `dates`/`blank`, exportação.
3. Testes da web (D, E, F): consulta de opções com os filtros, `DateTreeFilter`, URL, i18n, CSS.
4. Ciclo oficial (testes, lint, type-check, build), commit, `git push production homologacao`, Preview `Ready`.
5. Com autorização do usuário: release da API na VPS HML, ensaio (G) e verificação da tela no domínio estável.
Ao fim: sai o `DateRangeFilter` antigo se nenhuma tela o usar, e `PLANO_FILTRO_DATA_HIERARQUICO.md` e `AGENTS.md` são atualizados.
