# Acompanhamento operacional da PO (M019–M020)

O preenchimento é feito na página da PO. O cadastro principal da PO, seus itens e as quantidades por IP continuam no painel **Preenchimento operacional da PO**. O painel **Acompanhamento da PO** registra os dados complementares do item e do IP e os documentos individuais. IPs já vinculados pelo histórico também aparecem para preenchimento de seus dados gerais, mesmo antes de haver distribuição operacional de itens. Um IP pode conter itens de várias POs; os dados do IP são compartilhados, enquanto a quantidade e as conferências da Invoice são calculadas para cada item/IP. Nenhum desses campos grava no TOTVS ou substitui a observação histórica da planilha.

| Origem da planilha | Onde preencher | Resultado automático |
| --- | --- | --- |
| Necessidade, SC, solicitante, finalidade, centro de custo, aprovação/envio da PO, categoria, NCM, metas e marcos internos | Item da PO | Prazo comercial, intervalos SC/PO, metas e desvios T0–T5, lead time e risco de ruptura |
| Modal, Incoterm, portos, despachante, ETD/ETA, chegada, DUIMP, canal, desembaraço, solicitação de NF, entrega, frete, containers e custos | IP vinculado ao item | ETA/ETE, trânsito previsto, vencimento de armazenagem, status e alertas |
| Invoice, BL e NF | Documentos individuais do IP, com item opcional | Total das Invoices por moeda no IP; quantidade e preço da Invoice conferidos por item/IP; data do BL/NF e homologação |
| Quantidade e preço unitário do item | Cadastro do item da PO | Valor total do item (quantidade pedida × preço unitário) |

## PO dividida entre IPs e eventos

O item da PO representa o produto e sua quantidade total. Cada distribuição é um
vínculo próprio entre esse item e um IP, com sua quantidade; por isso a mesma
linha pode aparecer em vários IPs, e o mesmo IP pode receber itens de várias
POs. A aplicação rejeita a soma distribuída acima da quantidade pedida e mantém
cancelamentos e alterações anteriores na auditoria.

Datas logísticas como ETD, Arrival e entrega pertencem ao IP. Ao consultar uma
PO dividida, cada vínculo item/IP apresenta a quantidade daquela divisão e usa
as datas do respectivo IP nos cálculos. Assim, divisões em IPs diferentes podem
ter chegadas e entregas diferentes sem copiar esses marcos para o cadastro-base
da PO. Alterações de PO, distribuição, datas do IP e documentos aparecem no
registro de eventos com data, justificativa e valores anteriores/novos. Os
eventos do IP também são visíveis nas POs associadas, pois descrevem o mesmo
processo logístico.

## Regras automáticas

- ETA confirmada prevalece. Sem confirmação, é ETD + 55 dias para modal `SEA`/marítimo ou + 10 dias para outros modais. ETE confirmada prevalece; sem ela, é ETA + 10 dias.
- Vencimento da armazenagem confirmado prevalece. Sem ele, é chegada + 9 dias para modal marítimo ou + 5 dias para outros modais.
- O status por item/IP segue os marcos: cancelado, entregue, aguardando produção, aguardando embarque, aguardando chegada, desembaraço. Os alertas apontam o próximo marco vencido ou pendente.
- Há risco de ruptura quando a ETE ultrapassa a data de necessidade menos sete dias. Sem ETE ou necessidade informada, o risco fica indeterminado.
- O prazo do plano comercial no End to End é quatro meses antes da necessidade mais quatro dias, com meta de oito dias, como na aba `End-to-End` do Follow Up (regra confirmada pelo usuário em 2026-10-30; a coluna `TARGET RECEBIMENTO PLANO` da planilha MRP, cinco meses antes no dia 5, não é usada). As etapas T0–T5 calculam duração real, meta e desvio em dias corridos somente quando os dados necessários existem. O maior desvio preenchido identifica a etapa gargalo. O atraso total é a soma dos desvios das etapas preenchidas, como o `SOMA` da coluna `Total Delay Days` da aba: uma data ausente tira só a sua etapa, e a linha fica sem dados apenas quando nenhuma etapa tem desvio (decisão do usuário em 2026-12-14).
- A conferência de quantidade compara a soma das linhas de Invoice vinculadas ao item com a quantidade desse item no IP. A conferência de preço usa o preço da Invoice quando as linhas têm um preço uniforme. Invoices gerais do IP não são atribuídas a um item para essa conferência.
- O total das Invoices pertence ao IP, separado por moeda. Para cada linha, usa o valor informado ou, se ausente, quantidade × preço. Linhas sem moeda/valor aparecem como incompletas. Custos do IP não são rateados entre POs.
- Campos sem insumo suficiente retornam vazio/indeterminado; a API não grava valores calculados. A data corrente para alertas usa `America/Sao_Paulo`.

As buscas da planilha em arquivos externos para plano comercial, MRP e valores de Invoice foram substituídas por campos operacionais e documentos próprios. Algumas fórmulas antigas de T0–T5 apresentavam condições inconsistentes ou apenas valores fixos; as etapas agora usam datas e metas explícitas, de forma que os desvios representem `dias reais − dias de meta`.

## Integridade e validação

M019–M020 adicionam colunas tipadas, documentos individuais, auditoria via rotas existentes e bloqueio de cancelamento de uma distribuição que ainda possui documento ativo ligado ao item. As migrações passaram em PostgreSQL local isolado e em uma cópia restaurada do banco operacional; depois foram publicadas na VPS em 2026-10-04. `apps/api/test/followup.integration.mjs` exerce as rotas reais e reverte todas as gravações ao final. O backup, a reversão da API e a verificação pública estão registrados em `deploy/hostinger/README.md`. A carga do histórico atualizado da planilha fica para uma etapa posterior, conforme definido com o usuário.
