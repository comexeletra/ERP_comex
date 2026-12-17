# Tarefa: seção Fluxograma do ciclo de vida da PO e do IP (2026-12-17)

## Objetivo

Uma seção da plataforma (`/fluxos`) que explica, em um único fluxograma no padrão visual oficial da Eletra, **tudo o que quem opera a plataforma precisa fazer, da MRP até a PO ficar entregue**, incluindo o controle de saldo (PO × distribuição em IPs × invoice) e as decisões de auditoria da invoice. Só entra o que envolve a plataforma. O desenho é gerado pela skill `eletra-fluxos` (instalada em `~/.claude/skills/eletra-fluxos`) e embutido na plataforma. Indicadores, End to End como gráfico, Follow Up, cadastros e NCM ficam de fora.

## Decisões do usuário (2026-12-17)

1. Integração: página com o HTML da skill embutido num iframe, com botão de PDF. Os arquivos ficam em `apps/web/public/fluxos/`, fora das regras de tokens de cor e de i18n do app.
2. Escopo: um único fluxo, da MRP até a PO entregue.
3. Recorte: só os passos em que a plataforma atua (registra, calcula, valida, importa ou controla acesso). O que acontece fora dela (o Comercial elaborar o plano, a HQ produzir, a transportadora transportar, o pagamento ao fornecedor) não vira passo; aparece apenas como data que a plataforma registra ou como prazo da faixa.
4. O fluxo informa **tudo que o operador da plataforma passa** até a PO entregue, levando em conta os saldos (da PO e das invoices) e as decisões de cada linha da invoice.
5. Idiomas: pt-BR, en e zh-CN, seguindo o glossário de `references/idiomas-e-pdf.md` da skill. A página carrega a versão do idioma ativo.
6. SC reprovada nem entra na plataforma; por isso o fluxo não tem decisão "SC aprovada?": a SC chega já aprovada, e a nota fica em "Pontos de atenção".
7. O encerramento da PO é manual (motivo e auditoria); não há regra automática.
8. O pagamento entra como faixa paralela, só com o que a plataforma registra hoje. O que ela não registra vai para "A confirmar".
9. Saldo da PO que não será embarcado fica em aberto (decisão de 2026-12-17); não há passo de baixa do saldo.
10. Multa, armazenagem e demurrage são digitados no IP pelo Analista do Pós-embarque.
11. O início do fluxo (conclusão do MRP) é do Analista de Pré Embarque.
12. O registro da SC pode ser feito pelo PCM e pelo Analista de Pré Embarque, pelos meios que existem hoje (importação do `mata110.xlsx` e cadastro na tela de SC). O fluxo não muda permissões.

## Regras de saldo que o fluxo precisa mostrar

Fontes: `docs/PLANO_INVOICE_DISTRIBUICAO_POS.md`, `docs/PLANO_INVOICE_IP_AUDITORIA_DISTRIBUICAO.md`, seção "Carga de invoice" do `AGENTS.md`, `apps/api/src/operations.ts` e `apps/api/src/shipment-lines.ts`.

- A **PO é a referência** (vem do Protheus); a invoice é conferida contra ela e nunca altera o item da PO. Correção de PO entra pela planilha TOTVS ("Conferir diferenças" mostra o que muda antes de aplicar).
- **Saldo do item = quantidade pedida − alocações ativas.** O saldo sem IP aparece como linha AGUARDANDO PRODUÇÃO. Uma PO pode ser dividida em vários IPs (embarques parciais) e um IP pode atender várias POs.
- Cada linha da invoice vai para a **PO citada nela + o mesmo código de produto**, nunca para o saldo de outra PO. Código repetido na PO: preenche os itens na ordem das linhas.
- A quantidade destinada pode diferir da invoice (menor, 0 ou maior, até o saldo da PO) **só com confirmação e motivo por linha**; nunca acima do saldo. Código ausente na PO fica pendente até corrigir a PO (Protheus), corrigir a invoice ou destinar 0 com motivo. Célula PO ilegível: dividir pelo saldo do sistema (ordem da célula) ou manter sem destino com motivo. PO em outra importadora: trocar a importadora do IP ou abrir a PO.
- Conferências da invoice: soma das linhas × linha TOTAL e aba PKL; QTY × Price = Total; líquido ≤ bruto; volumes e CBM; unidades equivalentes; Exporter × fornecedor da PO (código, nome ou apelido ativo); preço × preço da PO só em CNY (outras moedas: informativo); divergência INV × PKL por linha pede confirmação e motivo; NCM e descrição pela DATABASE, fabricante, endereço e país pela lista de fabricantes (cargas de referência).
- **"Confirmar distribuição"** só habilita depois de baixar a invoice auditada das decisões atuais (Master, Administrador e Importação confirmam; Compras audita e baixa, sem confirmar). A API confere de novo, grava o IP e as alocações, baixa o saldo e registra auditoria; o cadastro do produto só recebe campos vazios.
- **Status do IP vem das datas** (nunca da invoice): CANCELADO, ENTREGUE (entrega efetiva), AGUARDANDO PRODUÇÃO, AGUARDANDO EMBARQUE (sem BL date), AGUARDANDO CHEGADA (sem chegada), DESEMBARAÇO (chegou, sem entrega).
- **PO entregue** = sem saldo sem IP e todos os seus IPs ENTREGUE (nenhuma linha aberta). Só depois a PO é encerrada, manualmente.

## Requisitos

1. **Rota `/fluxos`** com `PageHeader` (sem link "voltar"), item no menu lateral junto de "Primeiros passos", visível a todos os papéis. A página mostra o iframe da versão do idioma ativo e um botão para baixar o PDF do mesmo idioma. Textos da página (título, descrição, botão, nome no menu, título do iframe) nos três dicionários.
2. **Conteúdo do fluxo.** Início: "MRP concluído" (T1 do modelo, "MRP e SC"). A numeração final sai da skill, em sequência, sem número nas decisões. A lista abaixo é o conteúdo mínimo; cada passo é conferido na tela ou na rota antes de entrar no desenho.
   - **1 · MRP e SC (T1, azul):** o PCM ou o Analista de Pré Embarque registra a SC na plataforma pelos meios atuais (importar a listagem do Protheus `mata110.xlsx`, ou cadastrar; SC já existente é pulada) e informa a data de aprovação da SC e o recebimento do plano comercial; o Analista de Pré Embarque informa a conclusão do MRP na data do item da PO.
   - **2 · Emissão da PO (T2, verde):** Comex cadastra a PO pela planilha "Listagem do Browse" do Protheus (a plataforma valida produto, unidade, NCM e centro de custo, liga a SC e traz o fornecedor dela); informa tipo de demanda (MTS ou Não MTS), analista, data de aprovação e data de envio da PO (fecha o T2). Decisão "PO difere do Protheus?": Sim, atualizar pela planilha TOTVS depois de "Conferir diferenças" (só descrição, quantidade, preço e moeda).
   - **3 · Distribuição e embarque (T3, âmbar), repetida a cada embarque da PO:**
     1. Comex cria o IP pela invoice (arquivo INV e PKL) e escolhe a importadora; o IP é marcado como AGUARDANDO EMBARQUE.
     2. A plataforma lê e confere a invoice sozinha (passo automático): totais, PKL, unidades, fornecedor × Exporter, preço em CNY, volumes.
     3. Decisão "cada linha encontra a PO citada e o mesmo código, com saldo?". Não: tratar o ponto (código ausente, célula PO ilegível, PO em outra importadora, saldo insuficiente) e voltar.
     4. Decidir a quantidade de cada linha para a PO (igual à invoice, ou menor, 0 ou maior até o saldo, com confirmação e motivo).
     5. Decidir os pontos de auditoria: NCM e descrição pela DATABASE, fabricante e endereço pela lista, preço, INV × PKL, fornecedor do Exporter.
     6. Baixar a invoice auditada (aba `AUDITORIA`).
     7. Confirmar a distribuição (Master, Administrador e Importação): grava o IP, baixa o saldo e registra a auditoria.
     8. Preencher os dados do IP: modal, incoterm, portos, agente de carga, despachante, contêiner, SI, analista, ETD, BL nº e BL date, saída efetiva (Departure) e documentação conferida em. Alterar um IP já embarcado exige confirmação e motivo.
     O prazo da faixa é o da HQ (30 dias MTS, 45 Não MTS), mostrado só como selo.
   - **4 · Transporte (T4, trânsito):** Comex informa a ETA confirmada e a chegada efetiva (Arrival); a plataforma calcula sozinha o status do IP pelas datas (passo automático).
   - **5 · Desembaraço e entrega (T5, âmbar):** Pós-embarque registra DUIMP e a data de registro, canal aduaneiro, desembaraço, solicitação da NF e a entrega efetiva; o IP vira ENTREGUE.
   - **6 · Saldo e ciclo de vida (cinza):** decisão "A PO ainda tem saldo sem IP?". Sim: voltar à faixa 3 para o próximo embarque; o saldo que não será embarcado fica em aberto na PO (AGUARDANDO PRODUÇÃO), sem passo próprio de baixa. Não: decisão "todos os IPs da PO estão ENTREGUES?"; Sim: encerrar a PO (manual, com motivo). A PO encerrada bloqueia edição e novas alocações e pode ser reaberta. Cancelar ou excluir a PO exige não ter alocações ativas (`PO_HAS_ACTIVE_ALLOCATIONS`); reativar e restaurar são só de Master e Administrador. IP: cancelar, reativar, excluir e restaurar, com a recusa `IP_HAS_DEPENDENCIES`. Toda transição pede motivo e grava auditoria.
   - **Faixa paralela · Pagamentos:** prazo de pagamento da invoice (digitado pela analista na auditoria, T3); frete do IP (moeda e valor); estimativa de impostos do desembaraço (antes do registro da DUIMP); impostos pagos (R$) no T5; multa, armazenagem e demurrage (R$) quando houver, digitados no IP pelo Analista do Pós-embarque. Pagamento ao fornecedor, aprovações e remessa não são registrados na plataforma: entram em "A confirmar".
3. **Prazos** só os do modelo do End to End (`lib/e2e-flow.ts`, cenário padrão), contados do MRP: T1 8 dias; T2 7; T3 30 (MTS) ou 45 (Não MTS); T4 55 (marítimo) ou 10 (aéreo); T5 10. O T0 (120 dias antes da necessidade) não entra porque o fluxo começa no MRP. O total é soma dos prazos, conferida por script, com as variações MTS/Não MTS e marítimo/aéreo. Passo sem prazo no modelo é "Prazo a definir".
4. **Áreas e papéis, sem nomes de pessoas:** Analista de Pré Embarque, PCM, Comex, Compras, Analista do Pós-embarque, Master e Administrador, e o próprio sistema (passos automáticos). Sistemas: Plataforma e Protheus (como origem das planilhas). HQ e Transportadora aparecem só como responsáveis do prazo da faixa, não como passos. Canais não documentados não são inventados.
5. **Conclusão da skill:** indicadores do topo, tabelas (quem faz o quê, sistemas e canais, dias por etapa e total, e uma tabela "regras de saldo"), pontos de atenção e "A confirmar". Os números batem com o fluxo.
6. **Três idiomas e três PDFs** com os mesmos passos, decisões e ligações; o PDF só é gerado depois que o usuário disser que o fluxo está fechado.

## Restrições

- Usar os arquivos da skill sem editar `flow.css` nem `flow.js` para este fluxo; só o objeto `window.FLOW` e a legenda traduzida na cópia (regra da skill). Logo só `logo_oficial.webp`.
- Nada depende de passar o mouse; nada se sobrepõe; `render.py check` sem problemas.
- A página `/fluxos` segue as regras do projeto: `PageHeader`, tokens `var(--…)` em `app/styles/features/`, sem `title` nativo, textos nos três dicionários, `m` de `useI18n()`. Toda classe do JSX tem regra e toda regra tem uso.
- Não mudar API, banco, migrations nem permissões de acesso. Não mexer nas variáveis da Vercel.
- Os arquivos de `public/fluxos/` são dado versionado; as fontes (`.woff2`) e a licença OFL da Nunito acompanham.
- Cada passo descreve algo que a plataforma faz hoje; confira na tela ou na rota antes de incluir, nunca por suposição. Quando o código e a documentação divergirem, vale o código.

## Critérios de aceite

1. `/fluxos` abre no menu, mostra o fluxo no idioma ativo e troca de versão ao trocar o idioma; o botão baixa o PDF do idioma.
2. Os três HTMLs têm o mesmo conjunto de ids de nós, as mesmas ligações e as mesmas etapas (teste `node --test` da web).
3. Os prazos do fluxo e os totais coincidem com `DEFAULT_E2E_FLOW_CONFIG` do T1 ao T5 (teste).
4. Os arquivos que a página e o HTML referenciam (HTMLs, PDFs, `flow.css`, `flow.js`, logo, fontes) existem em `public/fluxos/` (teste).
5. O fluxo não cita nome de pessoa, não tem decisão "SC aprovada?" e começa em "MRP concluído" (teste de estrutura e de texto).
6. O laço do saldo existe: a decisão "A PO ainda tem saldo sem IP?" tem ramo "Sim" que volta ao primeiro passo da faixa 3, e o encerramento da PO só é alcançável pelo ramo "Não" das duas decisões (teste de estrutura).
7. Os pontos de decisão da invoice (quantidade diferente com motivo, código ausente, célula PO ilegível, PO em outra importadora, INV × PKL, baixar a auditada antes de confirmar) aparecem no fluxo (teste de texto nos três idiomas).
8. `python render.py check` retorna "Layout OK" nos três idiomas, e as imagens foram conferidas.
9. Type-check, lint, testes (inclusive `i18n-coverage` e `layout-consistency`) e build passam; o Preview da `homologacao` abre `/fluxos` com o iframe carregando (sem bloqueio por cabeçalho de segurança).

## Fora do escopo

Indicadores, End to End como gráfico, Follow Up, cadastros e NCM; o T0 (plano comercial antes do MRP) como etapa; passos de quem atua fora da plataforma (elaboração do plano, produção na HQ, transporte, pagamento ao fornecedor); as filas históricas "Linhas sem IP" e "Linhas sem PO" (resíduo da carga da planilha); capítulo no guia `/onboarding`; versão "As Is x To Be"; editor de fluxo na plataforma.

## A confirmar (entram no fluxo como pendências)

- Papel do Analista de Pré Embarque no sistema: hoje só Master, Administrador e PCM têm `purchase-requests.write`; o papel Importação só lê SC. Se o Analista de Pré Embarque é o papel Importação, ele não consegue registrar SC sem uma mudança de permissão, que é tarefa à parte (autorização) e precisa da sua aprovação.
- Em qual tela o Analista de Pré Embarque informa a conclusão do MRP (campo do item da PO).
- Quem encerra a PO na prática (papel) e se há rotina de revisão.
- Pagamento ao fornecedor, aprovações financeiras e remessa: quem, quando, em qual sistema.
- Prazo de pagamento da invoice: condições e quem o confere.
- Multa, armazenagem e demurrage: quando o Analista do Pós-embarque os digita (a base de despesas ainda não existe).

## Plano

1. Teste de estrutura (idêntica nos três idiomas), de prazos, do laço do saldo e de arquivos referenciados, falhando primeiro.
2. Conferir na plataforma cada passo do recorte (tela e rota) e montar o `window.FLOW` em pt-BR a partir de `template.html`; rodar `check` e conferir a imagem até limpar.
3. Revisão do conteúdo com o usuário (passo a passo, como na regra da skill).
4. Traduções en e zh-CN, com `check` em cada uma.
5. Rota `/fluxos`, item de menu, CSS em `app/styles/features/`, textos nos três dicionários.
6. PDFs, somente depois que o usuário fechar o fluxo.
7. Testes, lint, type-check e build; commit e push na `homologacao`; validar o Preview.
