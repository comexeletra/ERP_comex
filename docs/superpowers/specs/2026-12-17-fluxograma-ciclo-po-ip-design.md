# Tarefa: seção Fluxograma do ciclo de vida da PO e do IP (2026-12-17)

## Objetivo

Uma seção da plataforma (`/fluxos`) que explica, em um único fluxograma no padrão visual oficial da Eletra, todo o ciclo da SC à entrega: SC, PO, IP, invoice, embarque, desembaraço, entrega, pagamentos e o ciclo de vida da PO e do IP. O desenho é gerado pela skill `eletra-fluxos` (instalada em `~/.claude/skills/eletra-fluxos`) e embutido na plataforma. Indicadores, End to End como gráfico, Follow Up, cadastros e NCM ficam de fora.

## Decisões do usuário (2026-12-17)

1. Integração: página com o HTML da skill embutido num iframe, com botão de PDF. Os arquivos ficam em `apps/web/public/fluxos/`, fora das regras de tokens de cor e de i18n do app.
2. Escopo: um único fluxo da SC à entrega (não um fluxo por ciclo).
3. Idiomas: pt-BR, en e zh-CN, seguindo o glossário de `references/idiomas-e-pdf.md` da skill. A página carrega a versão do idioma ativo.
4. SC reprovada nem entra na plataforma: a decisão "SC aprovada?" acontece antes do registro, e o ramo "Não" termina o fluxo.
5. O encerramento da PO é manual (motivo e auditoria); não há regra automática.
6. O pagamento entra como faixa paralela, só com o que a plataforma registra hoje. O que ela não registra vai para "A confirmar".

## Requisitos

1. **Rota `/fluxos`** com `PageHeader` (sem link "voltar"), item no menu lateral junto de "Comece aqui", visível a todos os papéis. A página mostra o iframe da versão do idioma ativo e um botão para baixar o PDF do mesmo idioma. Textos da página (título, descrição, botão, nome no menu, título do iframe) nos três dicionários.
2. **Conteúdo do fluxo** (faixas e passos; a numeração final sai da skill, em sequência, sem número nas decisões):
   - **1 · Plano e SC (T0–T1, azul):** Comercial entrega o plano com a data de necessidade; PCM decide "SC aprovada?" (Não: a SC não entra na plataforma e o fluxo termina); PCM registra a SC (importar a listagem do Protheus `mata110.xlsx` ou cadastrar) e informa a data de aprovação e o recebimento do plano comercial.
   - **2 · Emissão da PO (T2, verde):** Comex cria e aprova a PO no Protheus; cadastra a PO na plataforma pela planilha "Listagem do Browse" (a SC é ligada e o fornecedor vem dela); informa tipo de demanda (MTS ou Não MTS), analista, data de aprovação e data de envio à HQ.
   - **3 · Produção e embarque (T3, âmbar):** HQ produz (prazo pelo tipo da PO); Comex cria o IP e distribui as quantidades, com a decisão automática "quantidade dentro do saldo da PO?" (Não: corrigir a distribuição); a invoice e a packing list passam pela auditoria e são gravadas no IP por "Confirmar distribuição"; Comex registra BL e ETD. O T3 termina na saída efetiva do porto ou, sem ela, na BL date.
   - **4 · Transporte (T4, trânsito):** transporte marítimo ou aéreo; Comex registra a chegada efetiva (Arrival).
   - **5 · Desembaraço e entrega (T5, âmbar):** DUIMP e canal aduaneiro, desembaraço, NF e entrega efetiva; o IP vira ENTREGUE. O status do IP vem das datas (entrega, BL e chegada), nunca da invoice.
   - **6 · Ciclo de vida da PO e do IP (cinza):** decisão "Todos os IPs entregues e saldo zerado?"; Sim: encerrar a PO (manual, com motivo); a PO encerrada bloqueia edição e novas alocações e pode ser reaberta. Cancelar ou excluir a PO exige não ter alocações ativas (`PO_HAS_ACTIVE_ALLOCATIONS`); reativar e restaurar são só de Master e Administrador. IP: cancelar, reativar, excluir e restaurar, com a recusa `IP_HAS_DEPENDENCIES`. Toda transição pede motivo e grava auditoria.
   - **Faixa paralela · Pagamentos:** prazo de pagamento da invoice (digitado pela analista na auditoria, T3); frete do IP (moeda e valor); estimativa de impostos do desembaraço (antes do registro da DUIMP); impostos pagos (R$) no T5. Pagamento ao fornecedor, aprovações e remessa não são registrados na plataforma: entram em "A confirmar". Fines, Storage e Demurrage virão da futura base de despesas.
3. **Prazos** só os do modelo do End to End (`lib/e2e-flow.ts`, cenário padrão): T0 120 dias antes da necessidade; T1 8; T2 7; T3 30 (MTS) ou 45 (Não MTS); T4 55 (marítimo) ou 10 (aéreo); T5 10. O total é soma dos prazos, conferida por script, com as variações MTS/Não MTS e marítimo/aéreo. Passo sem prazo no modelo é "Prazo a definir".
4. **Áreas e papéis, sem nomes de pessoas:** Comercial, PCM, Comex, HQ (externa), Transportadora (externa), Pós-embarque, Despachante (externo, se a fonte o citar), Master e Administrador. Sistemas: Protheus, Plataforma. Canais não documentados (por exemplo, como a PO chega à HQ) não são inventados.
5. **Conclusão da skill:** indicadores do topo, tabelas (quem faz o quê, sistemas e canais, dias por etapa e total), pontos de atenção e "A confirmar". Os números batem com o fluxo.
6. **Três idiomas e três PDFs** com os mesmos passos, decisões e ligações; o PDF só é gerado depois que o usuário disser que o fluxo está fechado.

## Restrições

- Usar os arquivos da skill sem editar `flow.css` nem `flow.js` para este fluxo; só o objeto `window.FLOW` e a legenda traduzida na cópia (regra da skill). Logo só `logo_oficial.webp`.
- Nada depende de passar o mouse; nada se sobrepõe; `render.py check` sem problemas.
- A página `/fluxos` segue as regras do projeto: `PageHeader`, tokens `var(--…)` em `app/styles/features/`, sem `title` nativo, textos nos três dicionários, `m` de `useI18n()`. Toda classe do JSX tem regra e toda regra tem uso.
- Não mudar API, banco nem migrations. Não mexer nas variáveis da Vercel.
- Os arquivos de `public/fluxos/` são dado versionado; as fontes (`.woff2`) e a licença OFL da Nunito acompanham.

## Critérios de aceite

1. `/fluxos` abre no menu, mostra o fluxo no idioma ativo e troca de versão ao trocar o idioma; o botão baixa o PDF do idioma.
2. Os três HTMLs têm o mesmo conjunto de ids de nós, as mesmas ligações e as mesmas etapas (teste `node --test` da web).
3. Os prazos do fluxo e os totais coincidem com `DEFAULT_E2E_FLOW_CONFIG` (teste).
4. Os arquivos que a página e o HTML referenciam (HTMLs, PDFs, `flow.css`, `flow.js`, logo, fontes) existem em `public/fluxos/` (teste).
5. O fluxo não cita nome de pessoa; o ramo "Não" de "SC aprovada?" termina em "SC não entra na plataforma" e não leva a nenhum passo da plataforma (teste de estrutura e de texto).
6. `python render.py check` retorna "Layout OK" nos três idiomas, e as imagens foram conferidas.
7. Type-check, lint, testes (inclusive `i18n-coverage` e `layout-consistency`) e build passam; o Preview da `homologacao` abre `/fluxos` com o iframe carregando (sem bloqueio por cabeçalho de segurança).

## Fora do escopo

Indicadores, End to End como gráfico, Follow Up, cadastros e NCM; capítulo no guia `/onboarding` (a tela é um mapa do processo, não uma tela de operação); fluxo de pagamento ao fornecedor e outros passos financeiros que a plataforma não registra; versão "As Is x To Be"; editor de fluxo na plataforma.

## A confirmar (entram no fluxo como pendências)

- Como a PO chega à HQ (canal) e quem a aprova além do Comex.
- Quem encerra a PO na prática (papel) e se há rotina de revisão.
- Pagamento ao fornecedor, aprovações financeiras e remessa: quem, quando, em qual sistema.
- Prazo de pagamento da invoice: condições e quem o confere.

## Plano

1. Teste de estrutura (idêntica nos três idiomas), de prazos e de arquivos referenciados, falhando primeiro.
2. Montar o `window.FLOW` em pt-BR a partir de `template.html`, rodar `check` e conferir a imagem até limpar.
3. Revisão do conteúdo com o usuário (passo a passo, como na regra da skill).
4. Traduções en e zh-CN, com `check` em cada uma.
5. Rota `/fluxos`, item de menu, CSS em `app/styles/features/`, textos nos três dicionários.
6. PDFs, somente depois que o usuário fechar o fluxo.
7. Testes, lint, type-check e build; commit e push na `homologacao`; validar o Preview.
