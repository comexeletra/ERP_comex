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

## Adendo (2026-12-18): Filial, necessidade e solicitante

Decisões do usuário depois da primeira versão (o `mata110` também traz Filial, Necessidade e Solicitante):

- **Filial → importadora, sem migration.** A planilha traz a Filial ("010101-ELETRA ENERGY SOLUTIONS - MATRIZ"), que o cadastro não conhece (o cadastro HML tem "Eletra Matriz" e "ELETRA ENERGY-MATRIZ", código 01). Na primeira importação a pessoa escolhe a importadora; depois da importação o navegador lembra a escolha por Filial (`lib/sc-import-memory.ts`, `localStorage`) e as próximas já vêm preenchidas. Planilha com mais de uma Filial é recusada ("importe uma Filial por vez"). Campo "Filial do Protheus" no cadastro da importadora ficou de fora (decisão do usuário).
- **Necessidade na SC, com migration M083.** Coluna opcional `procurement.purchase_request.necessity_date`. A necessidade da SC é a menor entre os seus itens. A API aceita `necessityDate` opcional na criação e na edição (na edição, ausente mantém o valor gravado; `null` limpa), devolve o campo na lista e registra-o na auditoria. A tela da SC mostra, edita e lista a necessidade. A necessidade dos itens da PO continua própria deles; sugerir a da SC aos itens fica para outra tarefa. A web só envia `necessityDate` na importação quando a SC tem necessidade; web e API sobem juntos (a API anterior à M083 recusa o campo).
- **Solicitante (responsável) sem migration.** O arquivo traz o login ("rudnick.pinheiro"), que o cadastro de solicitantes não tem. Texto igual ao cadastrado é ligado sozinho; senão a pessoa liga uma vez e o navegador lembra a ligação por login.
- Critérios: o `mata110.xlsx` real devolve Filial, necessidade 2026-04-25 e solicitante `rudnick.pinheiro`; M083 só adiciona a coluna; a API grava, edita (sem apagar quando o campo não vem) e audita a necessidade; o corpo montado na web é aceito pela rota.
