# Tarefa: Leitor de invoice aceita o modelo antigo, sem perder o atual

## Objetivo

A invoice `NH-003.2026 - Invoice + PL - Gabi 02.03.26.xlsx` (modelo anterior, Hexing) não abre na plataforma: o leitor da aba INV recusa o cabeçalho ("Não encontrei o cabeçalho de produtos esperado na aba INV"). Passa a ler os dois modelos, o atual e o antigo, para que as invoices NH-003/2026 e NH-004/2026 (T3 do teste do processo) e as demais históricas possam ser carregadas e auditadas (decisão do usuário em 2026-12-22: "1, mas sem perder o modelo atual").

## Diferenças encontradas (arquivo real, comparado com o modelo atual)

| Onde | Modelo atual | Modelo antigo |
|---|---|---|
| INV, quantidade | `QTY (PCS/KGS/MTS)` | `QTY (PCS/KGS)` |
| INV, unidade | `QTY Unit` | `QTD Unit` |
| INV, peso líquido | `NET Weight (KG)` | `NET Weight (KG TOTAL)` |
| INV, peso bruto | `Gross Weight (KG)` | `Gross Weight (KG total)` |
| INV, célula PO | `PO 022822` | `PO 022822-2026` (ano depois do número) |
| INV, célula PO dividida | `PO 030321 = 412 unit` | `PO 022659-2026 21 UNID` (sem `=`, unidade `UNID`) |
| PKL, pesos | `Net Weight (KG)` / `Gross Weight (KG)` | `Net Weight TOTAL (KG)` / `Gross Weight TOTAL (KG)` |

O restante da INV (No., NCM, Material Code, Product description, Manufacturer e endereço/país, Price (CNY), Total (CNY), PO) é igual. A `DATE:` da INV vem vazia nesse arquivo (a data está só na PKL); o leitor já aceita isso e a data fora do escopo.

## Requisitos

1. **Cabeçalhos da INV:** o leitor reconhece, para cada coluna obrigatória, o nome atual e o antigo da tabela acima. A coluna lida e o restante do modelo interno (`ChinaInvoiceLine`, `layout.columns`) não mudam.
2. **Cabeçalhos da PKL:** os pesos aceitam `Net/Gross Weight (KG)` e `Net/Gross Weight TOTAL (KG)`.
3. **Célula PO:** `PO nnnnnn` pode vir seguido de `-aaaa` (ano `20aa`, quatro dígitos); o sufixo é ignorado e o número da PO é só `nnnnnn`. A quantidade de uma célula dividida pode vir com `=` (`PO 022822-2026 = 20 UNIT`, forma atual) ou sem ele (`PO 022822-2026 250 UNID`), e a unidade aceita `UNID`/`UNIDS` e `UN`, além de `unit(s)` e `pc(s)`. Uma célula com várias POs continua exigindo a quantidade de cada uma e a soma igual à da linha. Outro texto depois do número continua sendo "PO ilegível".
4. **Espelho da API:** `apps/api/src/invoice-po-cell.ts` recebe a mesma regra no mesmo commit (`test/invoice-po-cell.test.mjs` compara os dois).
5. **Modelo atual intacto:** todos os testes e arquivos do modelo atual (IPH034A/B etc.) continuam lendo como antes.

## Restrições

- `lib/` não importa valores de outros módulos de `lib/`. Textos de tela não mudam; sem texto novo.
- A auditoria (`/invoices/audit`) e a gravação do IP usam o mesmo leitor: não duplicar a lista de apelidos de cabeçalho.
- Os arquivos reais são ignorados pelo Git (`*.xlsx`): os testes deles rodam só quando existem na raiz.

## Critérios de aceite

- A invoice NH-004 (real) lê sem erro: 6 linhas, soma 828, total CNY 1.826.953,69; a linha 4 (5901017704, 271) divide em PO 022659 = 21 e PO 022822 = 250; a PKL é lida.
- A invoice NH-003 (real) lê sem erro: 3 linhas (177, 71 e 200), PO 022822, 021067 e 021881, soma 448, total CNY 77.798,16, PKL lida (3 linhas, total 448, 154,4 kg líquido, 192,4 kg bruto), sem ponto "PO ilegível".
- Um fixture sintético no layout antigo lê igual a um no layout atual, linha a linha.
- `PO 022822-2026` e `PO 022822-2026 = 20 UNIT` lidos na web e na API dão o mesmo resultado; `PO 022822-12` e `PO 022822-20267` continuam recusados; `PO 022659-2026 21 UNID\nPO 022822-2026 250 UNID` dá duas partes (21 e 250).
- Cabeçalho misto (alguns nomes antigos, outros atuais) também lê; cabeçalho com coluna realmente ausente continua recusado com o nome da coluna.

## Fora do escopo

- Data da invoice vinda da PKL quando a INV está vazia.
- Como as linhas 2 e 3 (POs 021067 e 021881, que não existem no HML) serão destinadas: continuam como ponto de auditoria, pela regra já existente.
- Destino das linhas das POs que não existem no HML (NH-004: 021071, 014141 e 022659; NH-003: 021067 e 021881): continuam pontos de auditoria. Só 022822 existe no HML.

## Abordagem

Uma função de apelidos de cabeçalho em `china-invoice-xlsx.ts` (`normalizeHeader` seguida de um mapa de apelido para nome canônico), usada pela INV e pela PKL, e o sufixo de ano opcional no padrão da célula PO nos dois arquivos. Descartada: um segundo leitor para o modelo antigo (duplica a regra e a auditoria).

## Plano

1. Teste e correção dos cabeçalhos da INV e da PKL (fixture sintético antigo + atual + misto).
2. Teste e correção da célula PO (web e API, paridade).
3. Teste com o arquivo real NH-003 (pula se ausente), ciclo completo (web e API), commit e push em `homologacao`; sem mudança de API na VPS além do espelho da célula PO, então release da API só do arquivo `invoice-po-cell`.
