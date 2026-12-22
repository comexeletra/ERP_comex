# Tarefa: Data da PO vem da emissão do Protheus e fica editável

## Objetivo

A "Data da PO" hoje é sempre o dia do cadastro na plataforma e não pode ser alterada. Passa a vir da coluna "Data Emissao" da planilha do Protheus ao cadastrar a PO, e continua editável, no cadastro e na tela da PO. O motivo: a "PO Date" do Follow Up e do End to End deve refletir a emissão real no Protheus, não o dia em que alguém cadastrou (decisão do usuário em 2026-12-22).

## Situação atual

- `order_date` tem como padrão o dia de hoje em São Paulo (M039). Não precisa de migration.
- `POST /api/v1/purchase-orders` aceita `orderDate` no esquema, mas grava sempre hoje (`apps/api/src/operations.ts`, INSERT). O `UPDATE` da PO nunca altera `order_date`.
- O leitor `apps/web/lib/totvs-po-xlsx.ts` ignora "Data Emissao". Na planilha de teste `022822 esse.xlsx` a coluna vale 2026-02-10 (serial Excel 46063) nas duas linhas.
- Na tela, o campo é somente leitura (`NewOperationalRecord.tsx` mostra "automática"; `OperationalPoPanel.tsx` tem `readOnly`).

## Requisitos

1. **Leitor:** no layout Browse, lê "Data Emissao" e devolve `issueDate` (`YYYY-MM-DD`) no cabeçalho da PO. Sem a coluna, ou com data inválida, `issueDate` vem vazio e a importação segue. Linhas com datas diferentes: o valor é ambíguo e `issueDate` vem vazio, sem barrar a importação (a emissão é uma só por PO).
2. **Cadastro (tela):** "Data da PO" é um campo de data editável, preenchido por `issueDate` quando há planilha; sem planilha fica vazio.
3. **Cadastro (API):** grava `orderDate` informado; se vier vazio, usa o dia de hoje (comportamento atual). Recusa data futura (`400 INVALID_PO`).
4. **Edição (API e tela da PO):** o campo é editável. `orderDate` informado altera `order_date`; vazio mantém a data gravada, nunca a apaga. Recusa data futura. A mudança entra na auditoria da PO, que já grava `orderDate`.
5. A data da PO não herda da SC e não depende da aprovação nem do envio da PO.

## Restrições

- Sem migration. Sem mudar a regra de `COALESCE(order_date, created_at)` das leituras.
- Textos novos nos três dicionários (`pt-BR`, `en`, `zh-CN`); funções de `lib/` recebem `m: Messages` por parâmetro.
- Contrato web × API coberto por teste. Testes da API usam banco falso e não executam o SQL: o `INSERT` e o `UPDATE` novos são ensaiados no HML.
- O cadastro pelo Follow Up (`apps/api/src/followup.ts`) segue com a data de hoje; só entra se a tela dele tiver o mesmo campo (verificar no plano, sem ampliar o escopo).

## Critérios de aceite

- A planilha `022822 esse.xlsx` entrega `issueDate = 2026-02-10`; uma planilha sem a coluna entrega vazio sem erro.
- Cadastrar a PO com a planilha grava `order_date = 2026-02-10`; sem planilha e sem digitar, grava hoje; com a data editada, grava a editada.
- Data futura é recusada no cadastro e na edição.
- Editar a data na tela da PO altera `order_date` e grava auditoria; salvar a PO sem mexer na data, ou com o campo vazio, mantém a data.
- No HML, a PO 022822 mostra 2026-02-10 depois de corrigida pela tela, e a "PO Date" do Follow Up e do End to End acompanha.

## Fora do escopo

- Corrigir em massa as datas das POs já cadastradas (a 022822 se corrige pela tela).
- "Atualizar PO pela planilha TOTVS" (continua só descrição, quantidade, preço e moeda).
- Ler emissão da PO no layout padrão, que não a traz.

## Abordagens consideradas

- **Escolhida:** data da planilha como valor inicial, editável nos dois lugares, com a API como autoridade (recusa futura, vazio vira hoje no cadastro).
- Gravar a data da planilha sem edição: descartada, o usuário quer o campo aberto.
- Campo novo separado (`protheus_issue_date`): descartada, duplica o que `order_date` já representa e exigiria migration.

## Plano

1. Teste e leitor: `issueDate` em `totvs-po-xlsx.ts`, com a planilha real e uma sem a coluna.
2. Teste e API de cadastro: `orderDate` gravado, padrão hoje, recusa futura.
3. Teste e API de edição: altera só quando informado, auditoria, recusa futura.
4. Tela de cadastro: campo editável preenchido pelo leitor; tela da PO: campo editável; i18n nos três idiomas; teste de contrato.
5. Verificação (testes, lint, type-check, build), commit, push em `homologacao`, validação do Preview e da API HML (ensaio do INSERT e do UPDATE com ROLLBACK).
