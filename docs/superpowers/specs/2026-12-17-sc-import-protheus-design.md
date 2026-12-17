# Tarefa: importar SCs do Protheus (`mata110.xlsx`) em Solicitações de Compra (2026-12-17)

## Objetivo

A SC precisa poder entrar na plataforma sem passar pela digitação no PCM (decisão do usuário: o PCM nem sempre registrará na plataforma). Nova via: "Importar SCs do Protheus", na tela Solicitações de Compra (`/pcm`), que lê a listagem de SCs do Protheus (`mata110.xlsx`, "Listagem do Browse") e cria as SCs que ainda não existem. É a opção A escolhida pelo usuário; a opção B (SC sem fornecedor, com migration) foi descartada.

## Requisitos

1. Leitor `apps/web/lib/protheus-sc-xlsx.ts`: aceita a listagem cujo cabeçalho tem `Numero da SC`, `DT Emissao`, `Solicitante` e `Num. Pedido` (a linha de título acima do cabeçalho é ignorada). Agrupa as linhas por número da SC: uma SC por número, com data de emissão, solicitante, os números de pedido citados e a quantidade de itens. Dois valores diferentes de data ou de solicitante na mesma SC, arquivo sem SC, mais de 2.000 linhas ou arquivo que não é `.xlsx` são recusados com mensagem.
2. Na tela de SC, só para quem pode gerenciar (Master, Administrador e PCM, como hoje): escolher a importadora, escolher o arquivo e ver uma prévia: SC, data de emissão, solicitante do arquivo, pedido citado, itens e situação.
3. A planilha não traz fornecedor nem solicitante cadastrado: a pessoa escolhe o **fornecedor** de cada SC (lista de fornecedores da importadora, com "aplicar a todas") e o **solicitante cadastrado** de cada solicitante distinto do arquivo (lista de solicitantes; pré-selecionado se o texto bater, sem diferenciar maiúsculas). SC sem fornecedor ou sem solicitante escolhido não é importada.
4. SC que já existe para a importadora (mesmo número) é pulada e mostrada como "já cadastrada"; nada é sobrescrito.
5. "Importar" cria cada SC pela rota existente `POST /api/v1/purchase-requests` (uma chamada e uma chave de idempotência por SC; `reason` automático), sem data de aprovação nem de recebimento do plano comercial (o PCM as completa pela edição da SC ou o envio da PO as informa). Mostra o resultado por SC (criada ou o erro) e recarrega a lista. Falha em uma SC não impede as outras.
6. Textos nos três idiomas. Sem mudança de API, banco ou migration.

## Restrições

- Funções de `lib/` recebem `m: Messages` por parâmetro e não importam valores de outros módulos de `lib/`.
- Sem CSS novo: só classes que já têm regra. Sem `title` nativo.
- Teste de contrato: o corpo montado pela web é aceito pela rota real da API (teste em `apps/api/test`, com o mesmo banco falso de `purchase-requests.test.mjs`).
- O arquivo real do usuário não entra no repositório (`*.xlsx` é ignorado); fixture sintético com a mesma estrutura.

## Critérios de aceite

- O `mata110.xlsx` real é lido: SC 014213, emissão 2026-02-05, solicitante `rudnick.pinheiro`, pedido 022822, 2 itens.
- SC já cadastrada aparece como "já cadastrada" e não é enviada; SC sem fornecedor ou solicitante escolhido não é enviada.
- O corpo enviado tem exatamente os campos do schema da rota (`importer`, `scNumber`, `supplierText`, `scDate`, `commercialPlanReceivedDate: null`, `requester`, `approvalDate: null`, `reason`) e a API responde 201.

## Fora do escopo

Preencher o fornecedor pela PO do "Num. Pedido" (a lista de POs da API não devolve o fornecedor; exigiria rota nova e release da API), importar os itens da SC, aprovação e plano comercial pela planilha, ligar a PO à SC (continua pelo envio da PO).

## Plano

1. Leitor e funções de plano/corpo, com testes e fixture. 2. Textos nos três idiomas. 3. Componente `PurchaseRequestImport` na tela `/pcm`. 4. Teste de contrato na API. 5. Roteiro T1 atualizado. 6. Testes, lint, tipos e build; commit e push na `homologacao`.
