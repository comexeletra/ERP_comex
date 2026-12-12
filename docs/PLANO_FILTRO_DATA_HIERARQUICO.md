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

## Fora do escopo

- Pré Embarque, Pós Embarque e End to End nesta etapa (etapa 2, abaixo). Até lá, elas seguem com o `DateRangeFilter` atual, com os atalhos.
- Seleção de horas, semanas ou trimestres.
- Mudar a regra do que é a data de cada coluna.

## Plano

Etapa 1 — Follow Up (API e web, uma publicação em homologação):
1. Testes da API (C, D) e implementação de `dates` no filtro e na cascata.
2. Testes do modelo da árvore (A, B) e `lib/date-tree.ts` (funções puras, `m: Messages` por parâmetro).
3. Componente `DateTreeFilter` (substitui `DateRangeFilter` só no Follow Up), CSS, i18n; página sem `periods`; opções com colunas de data (E, F).
4. Ensaio do HML (G), liberação da API na VPS (com sua autorização) e verificação do Preview.

Etapa 2 — Pré Embarque, Pós Embarque e End to End: cada tela ganha a lista de datas (endpoint de opções) e aceita `dates` na API, uma tela por vez; ao fim sai o `DateRangeFilter` antigo, `dateRangePresets` e as mensagens de atalho.

## Pontos em aberto (a confirmar)

- Nenhum. Decididos em 2026-12-12: Follow Up primeiro e as demais telas depois; a lista tem a opção "(vazio)".
