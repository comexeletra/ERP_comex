# Tarefa: filtro de data com período fixo e lista hierárquica (Ano > Mês > Dia)

Decisões do usuário em 2026-12-12: o filtro de data perde "Este ano", "Ano passado" e os demais atalhos e o período relativo; fica o período fixo (De/Até) e uma lista pesquisável das datas existentes, em hierarquia como a de data do Power BI. Vale para todas as telas que usam `DateRangeFilter`, em etapas.

## Objetivo

Trocar o painel de período (atalhos + relativo + fixo) por um painel com De/Até fixo e uma árvore Ano > Mês > Dia com as datas que existem nas linhas, pesquisável e em cascata com os demais filtros. Marcar um ano ou mês marca tudo dentro dele; abrir a árvore permite escolher uma data específica.

## Requisitos

1. Painel: De/Até (campos de data e calendário, como hoje no modo fixo), campo de pesquisa, "Selecionar tudo" e a árvore. Botões Cancelar e Aplicar; o filtro de data aplica na hora, como hoje, sem esperar o Aplicar do bloco.
2. Árvore: Ano > Mês > Dia, cada nível com caixa de seleção (marcada, vazia ou parcial), seta para abrir/fechar e a contagem de linhas. Anos e meses começam fechados; a pesquisa abre os níveis que combinam. A pesquisa aceita o dia, o mês (número ou nome) e o ano, no idioma da tela.
3. Só aparecem datas que existem nas linhas. Em cascata: a lista de uma coluna mostra as datas das linhas que passam pela busca, pelos demais filtros e pelo De/Até da própria coluna; os itens marcados da própria coluna não a restringem (como nas listas dos outros campos).
4. De/Até e itens marcados se somam (AND). Linha sem data fica fora de qualquer De/Até, como hoje. A lista tem a opção "(vazio)", no fim, com a contagem das linhas sem data que passam pelos demais filtros; por isso, com um De/Até na própria coluna ela não aparece (linha sem data nunca está num período).
5. Seleção compacta: o filtro guarda, em `dates`, prefixos `YYYY`, `YYYY-MM` ou `YYYY-MM-DD` (`dates` presente, mesmo vazio, ativa o filtro de itens; `blank: true` inclui as linhas sem data; o filtro de itens fica ativo quando há `dates` ou `blank: true`), não uma data por linha, para a URL não crescer e uma data nova de um mês marcado entrar sozinha. Desmarcar um dia de um mês marcado troca o mês pelos dias restantes que existem na lista.
6. Rótulo do botão: "Todas as datas", "01/03/2026 – 30/06/2026", "2026" ou "3 itens" conforme o filtro; combinação mostra o período e a contagem.
7. Saem do filtro de data: atalhos (`dateRangePresets`), período relativo, `excludeOpen` e a parte `periods` da URL do Follow Up. Links antigos com período relativo na URL ignoram a parte relativa e não quebram.
8. Textos nos três dicionários (pt-BR, en, zh-CN); nomes de mês pelo `Intl` do idioma.
9. Acessibilidade e layout: teclado (setas abrem/fecham, espaço marca), `role="tree"`, tokens e classes do `components.css`, sem `title` nativo, sem `!important`.
10. Calendário minimizável (pedido do usuário em 2026-12-12, depois de ver o painel num monitor baixo): um botão "Ocultar calendário" / "Mostrar calendário" (`aria-expanded`), logo abaixo de De/Até, esconde só o calendário; os campos De/Até continuam e valem igual. Com o calendário oculto o painel deixa de rolar inteiro (classe `is-compact` no corpo): a pesquisa e o rodapé ficam fixos e a lista de datas ocupa o espaço liberado, até a altura máxima do painel. Abre com o calendário visível; a escolha dura enquanto a tela não for recarregada. O botão é uma opção de `DateRangeFixed` (`calendarOpen`, `onToggleCalendar`): sem `onToggleCalendar` (filtro antigo das outras telas) o botão não aparece.

## Restrições

- Segue `AGENTS.md`: i18n nos três dicionários, cores só em `tokens.css`, `Tooltip` no lugar de `title`, módulos de `lib/` sem importar valores entre si.
- Valores trocados com a API continuam como estão (datas ISO). A API aceita `dates` só em coluna de data e recusa prefixo inválido (`400 INVALID_COLUMN_FILTER`).
- A consulta de opções (`filter-options`) passa a incluir as colunas de data; o limite de 20 colunas por chamada já comporta a Pré (11 listas + 9 datas = 20) e a Pós.
- Nada de banco: nenhuma migration; só leitura em memória, na mesma fila `work-gate` e no mesmo cache de 15 s.

## Critérios de aceite (cada um com teste)

- A) Modelo da árvore (`lib/`): agrupa datas em Ano > Mês > Dia com contagens, estado marcado/parcial/vazio a partir dos prefixos, e desmarcar um dia de um mês marcado expande o mês nos dias restantes; "(vazio)" é um item à parte.
- B) Pesquisa: "mar", "03/2026", "2026" e "10/03" abrem e mostram só o que combina, nos três idiomas.
- C) API: `dates` filtra por prefixo e `blank` inclui as linhas sem data; os dois somam com `from`/`to`, é recusado em coluna de texto, em prefixo malformado e acima de 200 itens.
- D) API: na cascata, as opções de uma coluna de data respeitam o De/Até dela e ignoram os `dates` dela.
- E) Contrato web-API: a consulta de opções do Follow Up inclui as colunas de data (Pré e Pós) e a view lida da URL não tem mais `periods`.
- F) Componente: não existem mais atalhos nem período relativo no painel do Follow Up (teste de fonte), e as classes novas têm regra de CSS (`layout-consistency`).
- G) Ensaio no HML (só leitura): `rehearse-follow-up.mjs` confere que marcar um mês de ETA reduz as linhas e que a lista de Broker acompanha.
- H) Calendário minimizável: os textos existem nos três idiomas e são diferentes entre si; `DateRangeFixed` só desenha o calendário quando aberto e mantém De/Até; o botão informa o estado em `aria-expanded`; o painel passa o estado e põe `is-compact` no corpo (`test/date-tree.test.mjs`).

## Fora do escopo

- Pré Embarque, Pós Embarque e End to End na etapa 1 (a etapa 2, abaixo, as levou para o mesmo filtro em 2026-12-15).
- Seleção de horas, semanas ou trimestres.
- Mudar a regra do que é a data de cada coluna.

## Plano

Etapa 1 — Follow Up (API e web, uma publicação em homologação):
1. Testes da API (C, D) e implementação de `dates` no filtro e na cascata.
2. Testes do modelo da árvore (A, B) e `lib/date-tree.ts` (funções puras, `m: Messages` por parâmetro).
3. Componente `DateTreeFilter` (substitui `DateRangeFilter` só no Follow Up), CSS, i18n; página sem `periods`; opções com colunas de data (E, F).
4. Ensaio do HML (G), liberação da API na VPS (com sua autorização) e verificação do Preview.

Etapa 2 — Pré Embarque, Pós Embarque e End to End: cada tela ganha a lista de datas (endpoint de opções) e aceita `dates` na API, uma tela por vez; ao fim sai o `DateRangeFilter` antigo, `dateRangePresets` e as mensagens de atalho. Entregue em 2026-12-15, na ordem Pós, Pré e End to End (spec em `docs/superpowers/specs/2026-12-15-filtros-cascata-e-data-indicadores-design.md`).

## Pontos em aberto (a confirmar)

- Nenhum. Decididos em 2026-12-12: Follow Up primeiro e as demais telas depois; a lista tem a opção "(vazio)".

## Situação (2026-12-12)

Etapa 1 (Follow Up) entregue em homologação em 2026-12-12. Etapa 2 (2026-12-15): Pós Embarque (`f03572e` e `07f5208`), Pré Embarque (`1661580`, `7dc0cbe` e as listas de PO, SC, IP e produto em `1061c81`) e End to End (`4d37bfd`, com a Necessidade e a ETA como duas árvores). As telas mandam `necessityDates`/`etaDates` (chave repetida; `?chave=` é a árvore sem item) e `necessityBlank`/`etaBlank` (`true`); as listas seguem os outros campos em uma única chamada de opções por tela, que a API responde de uma leitura por escopo a cada 15 s. O `DateRangeFilter`, os atalhos, o período relativo e suas mensagens e estilos foram removidos; `lib/date-range.ts` ficou só com o calendário do De/Até (`DateRangeFixed`). Um link antigo com `necessityPeriod` abre sem o período relativo (as datas De/Até que ele também levava continuam).

| Parte | Commits | Onde está |
|---|---|---|
| Especificação | `c63aa84` | este arquivo |
| API: `dates`/`blank`, cascata das colunas de data, ensaio | `ff6cbe8` | `apps/api/src/follow-up.ts`, `apps/api/test/follow-up.test.mjs`, `deploy/hostinger/rehearse-follow-up.mjs`; API ativa na VPS HML no release `fccaf13` |
| Web: árvore, De/Até fixo, "(Vazio)", sem atalhos nem `periods` | `fccaf13` | `components/DateTreeFilter.tsx`, `components/DateRangeFixed.tsx`, `lib/date-tree.ts`, `lib/column-filters.ts`, `lib/follow-up.ts`, `app/follow-up/page.tsx`, `FollowUpFilters.tsx` |
| Registro do release | `dbe52ca` | `deploy/hostinger/README.md` |
| Calendário minimizável (requisito 10) | `807e47e` | só web, sem release na VPS |

Como o código se organiza:

- **API** (`follow-up.ts`): `inDateItems` decide a linha pelo prefixo e por `blank`; o esquema valida o prefixo (regex e dia real) e `dates`/`blank` só valem em coluna de data. Em `filter-options` a coluna mantém só o `from`/`to` do próprio filtro; `dates` e `blank` dela são descartados.
- **Modelo** (`lib/date-tree.ts`, funções puras): `buildDateTree` monta Ano > Mês > Dia com contagens; `toggleDateItems` reescreve a seleção a partir dos dias marcados (mês inteiro vira `YYYY-MM`, ano inteiro vira `YYYY`, tudo marcado com o vazio vira sem filtro; prefixos que não cobrem nenhuma data da lista atual são mantidos); `filterDateOptions` faz a pesquisa sem acento e sem diferenciar maiúsculas (data ISO, dd/mm/aaaa, mm/aaaa, nome do mês); `withinPeriod` aplica o De/Até do painel à lista antes do Aplicar; `dateTreeLabel` gera o texto do botão.
- **Formato dos dias**: dd/mm/aaaa, como todas as datas da plataforma desde 2026-12-22 (antes era MM/DD/AAAA); meses pelo `Intl` do idioma (em zh-CN, numérico, "3月").
- **Pesquisa**: tira o item "(Vazio)" e transforma "Selecionar tudo" em "Selecionar resultados", que age só nos dias mostrados.
- **Link antigo** com `periods=` na URL abre normalmente; a parte relativa é ignorada.
- **Compatibilidade web–API**: a web nova manda `dates`/`blank`, que a API anterior (`4d2e146`) recusa com 400; por isso web e API sobem e voltam juntas (rollback no README de deploy).

Testes: `apps/api/test/follow-up.test.mjs` (itens, recusas, cascata), `apps/web/test/date-tree.test.mjs` (modelo, pesquisa, rótulos, calendário minimizável), `apps/web/test/follow-up.test.mjs` (contrato web–API e fonte da tela), `apps/web/test/e2e-lines-view.test.mjs` (o seletor antigo usa `DateRangeFixed`) e `deploy/hostinger/rehearse-follow-up.mjs` no HML. Alterações em testes existentes decorrem do novo desenho: colunas esperadas das opções passaram a incluir as de data, `withFieldPeriod` virou `withFieldDate`, a URL do Follow Up não tem mais `periods` e as verificações do calendário leem `DateRangeFixed`.

Não verificado por mim: o Preview da Vercel (sem credenciais na sessão) e a tela num navegador; a validação visual é do usuário.

Pendência combinada: depois da aprovação dos testes, Pull Request de `homologacao` para `main`.
