# Tarefa: planilha de PO no layout "Listagem do Browse" do Protheus (2026-12-17)

## Objetivo

"Cadastrar PO do TOTVS" passa a aceitar também a exportação "Listagem do Browse" dos itens do pedido (ex.: `022822 esse.xlsx`), que o usuário consegue exportar do Protheus. Hoje só o layout "Pedido de Compras / Autorização de Entrega" é lido, e a tela recusa o Browse com "Não encontrei as colunas de itens…".

## Requisitos

1. O leitor (`apps/web/lib/totvs-po-xlsx.ts`) reconhece dois layouts. O padrão não muda. No Browse, os cabeçalhos equivalentes são: `Unidade` (UM), `Vlr.Total` (Valor Total), `Centro Custo` (CC), `Numero` (PC / AE), `Fornecedor` (Codigo, o código EX), `Desc Fornec` (Razao Social) e `Numero da SC` (Nro.SC); `Item`, `Produto`, `Descricao` e `Quantidade` são iguais. A linha de título ("Listagem do Browse") antes do cabeçalho é ignorada, como o leitor já ignora linhas acima do cabeçalho.
2. O Browse não traz CNPJ (só a `Filial`, "010101-ELETRA ENERGY SOLUTIONS - MATRIZ"). O cabeçalho devolvido tem `importerCnpj: ""`. O layout padrão continua exigindo o CNPJ.
3. Sem CNPJ, a tela não resolve a importadora sozinha: avisa "a planilha não traz CNPJ, escolha a importadora" e usa o seletor de importadoras que já existe. Escolhida a importadora, o restante do fluxo (SC achada ou criada, fornecedor, produtos, unidades, centros de custo) é o mesmo. Com CNPJ, nada muda.
4. O centro de custo continua obrigatório e a regra de uma só PO por planilha continua valendo.
5. Textos nos três idiomas; nenhuma mudança de API, banco ou migration.

## Restrições

- Funções de `lib/` recebem `m: Messages` por parâmetro e não importam valores de outros módulos de `lib/`.
- Teste do layout Browse com um fixture sintético que reproduz a estrutura real (título na linha 1 mesclada, cabeçalho na linha 2, colunas extras); o arquivo real do usuário não entra no repositório (`*.xlsx` é ignorado).
- Não alterar o teste do layout padrão para passar.

## Critérios de aceite

- Um arquivo Browse com 2 itens é lido: PO 022822, fornecedor EX000219, SC 014213, centro de custo 1202027, preço unitário derivado de Vlr.Total ÷ Quantidade (117,17 e 243,7), `importerCnpj` vazio.
- Browse sem a coluna `Centro Custo` é recusado e nomeia a coluna; Browse com duas POs é recusado.
- O layout padrão continua lido e ainda exige o CNPJ.
- Sem CNPJ na planilha, a importadora escolhida na tela basta para seguir; com CNPJ, só vale a que casa com ele.

## Fora do escopo

Ler data de emissão, comprador, data de entrega e incoterm do Browse; cadastrar a filial do Protheus nas importadoras (opção B, descartada pelo usuário); a planilha de SC `mata110.xlsx`.

## Abordagens consideradas

- **Escolhida (A):** aceitar o Browse e deixar a pessoa escolher a importadora quando não há CNPJ. Sem migration.
- Descartada (B): campo "filial do Protheus" no cadastro de importadora, para resolver sozinho. Exige migration e carga no HML.
- Descartada: gerar um arquivo no layout padrão a partir do Browse. Só resolve o arquivo de hoje.
