# Tarefa: Bloco de filtros do Follow Up

Aprovado pelo usuário em 2026-12-12. Complementa `docs/PLANO_FOLLOW_UP_VIVO.md`.

## Objetivo

Trocar os filtros de topo de coluna da tela `/follow-up` por um bloco de filtros recolhível, como o do Pré Embarque e
do End to End, com os campos principais do dia a dia. A tela fica mais limpa e os filtros ficam à vista.

## Requisitos

1. Sai a linha de filtros do cabeçalho da tabela (`source-grid-filters`) e o `ColumnFilterPopover` desta tela. O
   componente continua na Auditoria da planilha.
2. Entra um bloco recolhível (`E2eCollapsible`, com contador de filtros ativos, preferência guardada no navegador),
   acima da tabela, no lugar do card de Importadora e Busca. A Busca geral continua no bloco. A Importadora é um campo de lista como os outros (coluna F, `Importer`, nas duas abas), o primeiro do bloco, sem tratamento à parte; links antigos com `importer=` viram o filtro dessa coluna.
3. Campos da aba **Pré Embarque**, nesta ordem (coluna da planilha entre parênteses):
   - texto: Product Code (T);
   - lista: PO (N), IP (AB), Invoice (AL), Demand (G), Prioridade (C), Finalidade (K), Supplier (R), Mode (AD), Broker (AF), Group (BE);
   - período: ETA (AJ), ETD (AI), BL Date (AN), SC Appr. Date (J), PO Date (O), PO Appr. Date (P), PO Sent Date (Q),
     Arrival (AO), Delivery Date (AX).
4. Campos da aba **Pós Embarque**: IP (B) e Invoice (H) como listas, Prioridade (C), Supplier (G), Mode (K), Broker (O) e os
   períodos ETA (S), ETD (Q), BL Date (U), Arrival (AC), Delivery Date (AN). Ao trocar de aba, os filtros somem, como hoje.
5. Texto filtra por trecho; lista (`MultiSelectFilter`) filtra pelos valores marcados; período (`DateRangeFilter`)
   filtra pela data da coluna, incluindo as duas pontas. Linha sem data não passa quando o período está ativo. Os
   filtros se combinam por E.
6. Texto e listas esperam o botão Aplicar; o período aplica na hora, como no Pré Embarque. Limpar zera tudo.
7. Ordenação: clique no título da coluna alterna crescente, decrescente e sem ordem; o título é um botão com
   `aria-sort`. A ordenação continua na URL.
8. A URL guarda os filtros como hoje (`filters`). Um período relativo (ex.: "mês atual") é guardado em `periods`
   (coluna → especificação) e recalculado a partir de hoje ao abrir o link; a API recebe só `from` e `to`.
9. API: o filtro de coluna aceita `{ from?, to? }` (datas ISO, só em colunas de data; coluna de outro tipo é recusada
   com 400). Nova rota `GET /api/v1/follow-up/filter-options`, com os valores distintos de todas as listas da aba em um
   único recálculo, na fila de `work-gate.ts`, com o escopo de importadoras e a permissão `processes.read` das outras
   rotas. (Substituído pelo requisito 12: as opções acompanham os outros filtros.)
10. A rota `GET /follow-up/column-values` perde o consumidor e é removida junto com os testes dela, e `followUpValuesQuery` sai de `lib/follow-up.ts`.
11. Textos nos três dicionários (pt-BR, en, zh-CN). Cabeçalhos do Excel continuam em inglês.
12. **Listas em cascata (pedido do usuário em 2026-12-12), como os filtros de coluna do Excel e os segmentadores do
    Power BI.** Cada lista só traz os valores das linhas que passam pela Busca e pelos filtros dos *outros* campos
    (a Importadora é um deles); o próprio filtro da lista não a restringe, para dar para ampliar a escolha. As contagens seguem
    a mesma regra. A rota `filter-options` aceita `search` e `filters` (os da rota `rows`, sem página e
    ordem), e a tela os envia com o que está sendo editado, sem esperar o Aplicar, depois de a pessoa parar de clicar;
    as listas antigas ficam na tela até as novas chegarem. PO, IP e Invoice são listas com pesquisa (até 10000 valores
    por coluna; até 500 valores escolhidos por filtro de lista).

13. **A tabela só é lida depois do primeiro filtro (pedido do usuário em 2026-12-12).** Ao abrir a tela, o bloco e as
    listas aparecem e a tabela não: em seu lugar, um aviso ("Aplique um filtro para ler a tabela.") e nenhuma chamada a
    `rows`. A tabela passa a ser lida quando a pessoa clica em Aplicar (mesmo sem escolher nada, o que mostra todas as
    linhas) ou aplica um período, e quando o endereço já traz uma visão (`filters`, `search`, `sortColumn` ou `page`),
    para que links e recarga da página continuem funcionando. Limpar e trocar de aba voltam ao aviso, e o endereço
    guarda só a aba. As listas do bloco continuam carregando ao abrir.
14. **Cache curto do cálculo.** A API guarda por 15 s, em memória, as linhas calculadas de cada combinação de aba,
    importadora do pedido e importadoras do usuário (até 4 combinações), e `rows` e `filter-options` usam o mesmo
    cálculo; pedidos simultâneos da mesma combinação esperam um só cálculo. O cálculo só é cancelado quando todos os
    pedidos que o esperam saíram; erro não fica guardado. Os dados têm no máximo 15 s de atraso, e o cache fica na fila
    de `work-gate.ts`, que continua limitando os cálculos.

## Restrições

- Reaproveitar `E2eCollapsible`, `MultiSelectFilter`, `DateRangeFilter` e `useDebouncedValue`; nada de arrasto,
  tooltip ou confirmação próprios.
- Cores só por tokens; estilo no `app/styles/features/follow-up.css`; classes novas com regra e sem `!important`.
- Rota pesada na mesma fila `work-gate`; a tela espera os cliques pararem antes de pedir.
- Não mudar a Auditoria da planilha nem o `ColumnFilterPopover`; o filtro `{text, values, exclude}` das
  colunas continua valendo para links antigos.
- Não alterar o cálculo das linhas.

## Critérios de aceite

- Teste da API: filtro `from`/`to` (só início, só fim, intervalo, linha sem data fora, coluna que não é de data → 400).
- Teste da API: `filter-options` devolve os valores e a contagem de cada lista da aba, respeita o escopo de
  importadoras e se restringe pela busca e pelos filtros das outras colunas (a Importadora inclusive), nunca pelo da própria.
- Teste da web: montagem dos filtros do bloco a partir dos campos de cada aba, `periods` na URL e leitura de links
  antigos; ciclo da ordenação.
- Teste da API: o cache reaproveita o cálculo por 15 s (rows e filter-options juntos), separa aba e importadora, não guarda erro e só cancela quando ninguém espera.
- Teste da web: o endereço sem visão não lê a tabela; a página mostra o aviso até o primeiro filtro.
- Teste de contrato web × API: a tela chama `rows` e `filter-options` com os parâmetros aceitos pela API.
- Testes de i18n, layout e tooltip passando; type-check, lint e build.
- No HML: `filter-options` e um filtro por período respondem com a API nova; a tela no Preview mostra o bloco nas duas abas.

## Fora do escopo

- Exportação Excel do Follow Up, edição pela grade, mudança nas colunas e no cálculo.
- Filtros por outras colunas além das listadas; filtro de colunas numéricas.
- Mudanças na Auditoria da planilha.

## Plano

1. Testes da API (período, `filter-options`, remoção de `column-values`) e da web (modelo do bloco, ordenação).
2. API: filtro `from`/`to` e rota `filter-options`; remover `column-values`.
3. `lib/follow-up.ts`: campos por aba, conversão bloco ↔ filtros, `periods` na URL.
4. Página: bloco de filtros, cabeçalho com ordenação, remoção da linha de filtros; CSS e dicionários.
5. Ciclo de verificação, commits pequenos na `homologacao`, push, release da API no HML e validação no Preview.
