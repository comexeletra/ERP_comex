# Tarefa: Follow Up vivo (Operação)

Aprovado pelo usuário em 2026-12-02.

## Objetivo

Criar a subseção **Operação › Follow Up** (`/follow-up`), que mostra os dados atuais da plataforma no layout da
planilha Follow Up original: abas Pré Embarque e Pós Embarque, colunas na ordem do Excel e filtros por cabeçalho
iguais aos da Auditoria da planilha. É o primeiro passo para a plataforma substituir a planilha.

## Requisitos

1. Aba **Pré Embarque**: uma linha por alocação produto × IP, mais o saldo sem IP (o grão de `shipment-lines`), com as
   colunas da planilha (Necessity … Rupture Risk, SI, Analyst, Group), cada uma com a letra e o cabeçalho originais.
   Os campos do IP se repetem em cada linha, como no Excel.
2. Aba **Pós Embarque**: uma linha por IP, com IP Number … Delivery Date e Fines/Storage/Demurrage, na ordem da planilha.
3. Grade como a da Auditoria da planilha: filtro em cada cabeçalho (valores distintos com contagem, busca na lista,
   texto por trecho, ordenação; **substituído em 2026-12-12 pelo bloco de filtros e pela ordenação no título da coluna,
   ver `docs/PLANO_FOLLOW_UP_FILTROS.md`**), vários filtros combinados por E, busca geral e importadora, paginação de 50 linhas e
   arrasto pelo `TableDragScroll`.
4. Dados ao vivo e só leitura. A grade tem só as colunas da planilha; as células PO Totvs e IP Number são links para a PO e
   o IP (decisão do usuário em 2026-12-02, no lugar de uma coluna fixa de identificação).
5. Escopo de importadoras do usuário e permissão `processes.read`, a mesma da Auditoria da planilha.
6. API: `GET /api/v1/follow-up/rows` e `GET /api/v1/follow-up/column-values`, com filtro, ordenação e paginação no
   servidor, na fila de `work-gate.ts` (recalculam todas as linhas). A tela espera os cliques pararem
   (`useDebouncedValue`).
7. Textos nos três dicionários. Os cabeçalhos do Excel ficam em inglês, como na planilha.

## Mapeamento das colunas

As letras são as da planilha aprovada (as mesmas de `migration.source_row` e da Auditoria da planilha). A coluna sem
cabeçalho (Pré `BA`, Pós `AO`) e a `BB` sem nome ficam de fora.

- Pré: o produto da PO dá Necessity, Priority, Demand (MTS quando a PO é MTS, senão a origem da demanda), Requester,
  SC, datas da SC e da PO, Finalidade, Cost Center, Draft PO, Category, código, descrição, NCM, preço, moeda, Remarks e
  Group; a PO dá Importer, PO Totvs, PO Date, Supplier, SI e Analyst; a linha dá Qty; o IP dá os campos de embarque e
  desembaraço.
- Pós: o IP dá todos os campos; Invoice, Currency e Total Amount vêm das invoices ativas do IP (`invoiceTotals`),
  NF, NF Issue Date e NF Homolog. das NFs ativas.
- Colunas calculadas pela plataforma, com as regras da planilha já usadas no sistema (`calculateFollowup`): Alert,
  Status, Total Price (Qty × Unit Price da linha), ETA, Transit Time, ETE, LT Total (PO Sent → entrega), Rupture Risk
  e Due Storage. A tela marca essas colunas como calculadas. O usuário dispensou trazer outras fórmulas do Excel.
- Fines, Storage, Demurrage e Qty Ctnr Dem mostram os campos do IP; a futura base de despesas os preencherá.

## Restrições

- Reaproveitar o cálculo de `shipment-lines` e o menu de filtro de `/source-audit`, sem duplicar lógica nem mudar o
  comportamento da Auditoria da planilha, que continua mostrando a carga histórica.
- Não carregar as linhas no navegador: filtros e paginação ficam no servidor.

## Critérios de aceite

- Teste da API: mapeamento de cada coluna, na ordem e com os cabeçalhos da planilha, nas duas abas.
- Teste da API: filtros por coluna (valores, texto, exclusão), ordenação, paginação, busca e escopo por importadora.
- Teste da API: a lista de valores ignora o filtro da própria coluna.
- Teste de contrato: a web chama as rotas novas com os parâmetros aceitos pela API.
- Testes de i18n, layout e tooltip passando.
- Conferência no HML de uma amostra de POs e IPs contra o banco.

## Fora do escopo

- Edição pela grade; exportação Excel (etapa futura, com catálogo próprio e worker); mudanças na Auditoria da planilha.
- Onboarding da tela: entra depois do deploy, com o print tirado no HML.

## Plano

1. Testes do mapeamento e das rotas.
2. Módulo `apps/api/src/follow-up.ts` e as rotas na fila `work-gate`.
3. Extrair o menu de filtro de `/source-audit` para um componente comum.
4. Página `/follow-up`, item no menu e textos.
5. Ciclo de verificação, commit, push na `homologacao`, release da API no HML e validação no Preview.
6. Onboarding com o print do HML.
