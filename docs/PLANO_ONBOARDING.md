# Tarefa: Guia de primeiros passos (onboarding)

## Objetivo

Uma tela que explica a quem chega para que serve a plataforma, como funciona o processo de
importação (T0–T5, Brasil → China → Brasil), qual tela usar em cada etapa, como funcionam os
cadastros e o que a plataforma faz com a NCM.

## Requisitos

1. Rota `/onboarding`, no grupo "Comece aqui", no topo do menu, visível a todos os papéis.
2. Capítulo 1 – Para que serve: entradas → plataforma → áreas, benefícios e glossário (SC, PO,
   produto, IP, invoice e packing list, DUIMP, MTS/Não MTS, data de necessidade).
3. Capítulo 2 – O processo: no mesmo layout dos capítulos 3 a 5 (pedidos do usuário em 2026-11-25
   e 2026-11-30). À esquerda, as seções do processo: Visão geral, T0 a T5 e Acompanhamento
   (`ONBOARDING_PROCESS_SECTIONS`); ao lado, o cartão da seção escolhida com o botão que abre a
   tela, resumo, "Quando usar" e a parte do passo a passo sobre os prints do HML que mostra onde a
   etapa é registrada (`ONBOARDING_PROCESS_STEPS`, agrupados por `onboardingProcessSections`).
   Nome, responsável e prazo de cada etapa vêm do modelo do End to End (`lib/e2e-flow.ts`). Todos
   os capítulos usam o mesmo componente, `OnboardingWalkthrough`.
   Listas laterais (decisão do usuário em 2026-11-30): cada item diz em uma linha curta para que
   serve (`hint`, até 48 caracteres, nos três idiomas). Os chips têm rótulo visível: "Etapas" nos
   capítulos 3 a 5, "Responsável" e "Prazo" no capítulo 2. Cada código T0–T5 mostra o nome da
   etapa ao passar o mouse (`OnboardingStageChips`, com `Tooltip`), e uma tela de todas as etapas
   diz "Usada em todas as etapas" em texto, sem chip. No capítulo 2, uma nota informa o cenário
   padrão dos prazos (PO Não MTS, transporte marítimo); o T0 mostra o início ("120 dias antes da
   necessidade", calculado pelo horizonte do modelo); T3 e T4 trazem o cenário no prazo, e o T4 se
   chama só "Transporte", com a "Transportadora" como responsável. Passar o mouse muda só a borda:
   o fundo colorido marca apenas o item escolhido.
4. Capítulo 3 – As telas: uma tela por vez, com resumo, "quando usar" e o passo a passo sobre prints
   do HML. Em cada passo a área do controle fica iluminada, o resto escurece, um contorno pulsa e o
   número do passo fica ao lado; o destaque desliza entre áreas do mesmo print, e o print troca com
   um fade quando o passo usa outro. A animação percorre os passos e para com movimento reduzido.
4a. Capítulo 4 – Cadastros (2026-11-25, `ONBOARDING_CATALOG_STEPS`): com um exemplo genérico, a pedido
   do usuário, porque os demais cadastros são intuitivos. O passo a passo mostra os atalhos e a lista de
   produtos de Cadastros e um campo de Valores das entidades (Importadora): escolher o campo, a lista e a
   busca, editar e excluir, e incluir um valor. O aviso diz que toda alteração fica na auditoria e quem
   mantém os valores. As perguntas frequentes trazem as regras que surpreendem: fornecedor da PO vem da
   SC, tipo de demanda é da PO, a invoice só preenche o que está vazio, unidades equivalentes, Cargas de
   referência e o vínculo importadora → UF do ICMS pelo nome. Sem tabela das 25 entidades.
4b. Capítulo 5 – NCM (2026-11-25, `ONBOARDING_NCM_STEPS`): no padrão do
   capítulo 2, um passo a passo sobre os prints do HML que percorre o ciclo da NCM. Começa nos atalhos de
   Cadastros e segue pela lista e pelo histórico, pela NCM em Valores das entidades (sincronização,
   vigência, informações exigidas, busca oficial e cadastro manual), por Alíquotas por NCM (fontes, II
   aplicado e condicionais, ICMS por UF e "não revisado") e termina na auditoria de invoice, onde a
   DATABASE manda na NCM. Cada passo abre a tela do print (`ONBOARDING_NCM_TARGETS`). Antes do passo a
   passo, um aviso diz que a alíquota é de referência e não é o imposto devido; depois dele vêm as
   perguntas frequentes (NCM do produto que mudou, IPI NT, estimativa, limite do Siscomex, qualidade
   dos dados e quem altera cada parte). Os capítulos 4 e 5 usam o mesmo componente,
   `components/OnboardingTopic.tsx`.
4c. Layout dos capítulos 4 e 5 (decisão do usuário, 2026-11-25): iguais ao capítulo 3. A lista lateral
   mostra as telas que o capítulo percorre, com as etapas em chips (as de cadastro servem a todas as
   etapas; Auditoria de invoice mantém T3), e ao lado ficam o nome, o botão Abrir, o resumo, "Quando
   usar" e só os passos daquela tela. `onboardingTopicScreens` agrupa os passos consecutivos que abrem
   a mesma tela; resumo e "Quando usar" ficam em `onboarding.<capítulo>.screens` nos três dicionários.
   Aviso, perguntas frequentes e vídeo continuam no capítulo.
5. Espaço para vídeo em cada capítulo e em cada tela, aberto por link.
5a. Ajuda dentro das telas (2026-11-25): o `PageHeader` mostra "Como usar esta tela" nas telas do
   capítulo 3, inclusive nas de detalhe (PO, IP, análise por PO). O link abre
   `/onboarding?tela=<chave>`, que vai direto para o passo a passo daquela tela. A tela é descoberta
   pelo endereço (`onboardingHelpForPath`); telas sem passo a passo não mostram o link. `?tela=catalog`
   e `?tela=ncm` abrem os capítulos Cadastros e NCM. As páginas de `/catalog` abrem Cadastros, menos
   Alíquotas por NCM, que abre NCM; Cadastros e Valores das entidades passam `help="ncm"` ao
   `PageHeader` enquanto a NCM está escolhida, porque o endereço delas não diz o que a tela mostra.
6. Capítulo aberto e capítulos vistos lembrados no navegador (`localStorage`), sem gravar no banco.
7. Três idiomas, tema claro e escuro, tokens e breakpoints do projeto.

## Decisões do usuário (2026-11-25)

- Imagens: a primeira versão usava desenhos SVG esquemáticos; o usuário preferiu prints do HML, que
  ele mesmo tirou (tema escuro, pt-BR). Os prints mostram dados da homologação e ficam iguais nos três
  idiomas; os textos dos passos são traduzidos.
- Vídeos: animações na própria página e espaço para vídeo gravado pela equipe, aberto por link.
- NCM (pedido do usuário): os prints de NCM entraram primeiro, num capítulo próprio, sem nada
  borrado.
- Cadastros (pedido do usuário): um exemplo genérico só, com os prints de Importadora que ele tirou
  (mostram os CNPJs das importadoras da empresa, dado de empresa, sem borrar); sem passo a passo por
  entidade nem tabela das 25 entidades.

## Prints

- Ficam em `apps/web/public/onboarding/<nome>.png`, recortados sem o menu lateral (e sem a barra da
  Vercel e avisos do Windows). O tamanho de cada um está em `ONBOARDING_SHOT_SIZES`, e o teste confere
  que o arquivo existe com esse tamanho e que nenhum arquivo da pasta fica sem uso.
- Cada passo aponta um print e a área destacada em porcentagem da imagem (`x`, `y`, `w`, `h`). Para
  medir a área, abra o print num editor de imagem, anote os pixels do canto superior esquerdo e do
  inferior direito e divida pela largura e altura do print.
- Quando uma tela mudar, tire o print de novo, recorte do mesmo jeito, mantenha o nome do arquivo e
  confira as áreas dos passos que usam esse print.

## Onde fica

- Conteúdo que não é texto (ordem dos capítulos, etapas de cada tela, prints e áreas de cada passo e
  links dos vídeos): `apps/web/lib/onboarding.ts`.
- Textos: `onboarding` nos três dicionários de `apps/web/lib/i18n/`.
- Componentes: `apps/web/components/Onboarding*.tsx`. Estilos: `app/styles/features/onboarding.css`.
- Testes: `apps/web/test/onboarding.test.mjs`.

## Como acrescentar um vídeo

Grave o vídeo, publique-o no SharePoint ou no Microsoft Stream da empresa e cole o link
compartilhado no espaço correspondente de `ONBOARDING_VIDEO_URLS` (`purpose`, `process` ou a chave
da tela). Só links HTTPS desses domínios são aceitos; o teste falha com outro endereço. Vídeos não
entram no repositório.

## Como manter o guia em dia

- Tela nova no menu que faça parte do dia a dia: acrescente-a a `ONBOARDING_SCREENS` com a mesma
  chave e o mesmo endereço do item do menu, as etapas que ela acompanha, um print e uma área por
  passo, e os textos nos três dicionários. O teste confere chave, endereço e número de passos.
- Prazo de etapa muda só em `lib/e2e-flow.ts`; os textos do guia não citam prazos em dias.

## Fora do escopo

Tour sobreposto às telas reais, guia obrigatório no primeiro acesso, conteúdo por papel e controle
de conclusão no banco.
