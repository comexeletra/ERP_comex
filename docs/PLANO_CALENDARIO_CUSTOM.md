# Plano de implementação — Calendário próprio em todos os campos de data

| Item | Valor |
|---|---|
| Data | 2026-11-04 |
| Branch de trabalho | `homologacao` (base: `e527a60`) |
| Referência visual | calendário do filtro de período do End to End (`components/DateRangeFilter.tsx`, commit `e527a60`) |
| Ambiente de validação | Preview Vercel da `homologacao` (só web; a API não muda) |
| Status | **Planejado; aguardando implementação** |

## 1. Resumo

Hoje a aplicação tem dois tipos de calendário:

- **Nativo do navegador** (`<input type="date">`): o campo mostra `dd/mm/aaaa` e um ícone, e o calendário que abre é o do Chrome/Edge (título "novembro de 2026" com setas ↑ ↓, botões "Limpar" e "Hoje" em azul do sistema). Não segue as cores, fontes e raios da aplicação nem o tema escuro, e muda de navegador para navegador.
- **Próprio da aplicação**: o calendário do filtro de período do End to End, com cabeçalho "Novembro De 2026", botões ‹ › no padrão `.date-range-nav`, dias da semana abreviados ("Dom.", "Seg." …), dia de hoje com contorno e dia escolhido em `--color-primary`.

Esta entrega troca **todos** os campos de data nativos pelo calendário próprio. Para isso:

1. O calendário do `DateRangeFilter` vira um componente reutilizável (`components/Calendar.tsx`).
2. Um componente novo, `components/DateField.tsx`, substitui `<input type="date">`: campo de texto com máscara no formato do idioma, botão de calendário e um painel (portal) com o `Calendar` e os botões "Limpar" e "Hoje".
3. Os campos "De" e "Até" do próprio `DateRangeFilter` (que também são nativos) passam a usar o campo de texto do `DateField`, sem painel, porque o calendário já está logo abaixo.
4. Um teste impede que `type="date"` volte em `app/` ou `components/`.

O valor trocado com a tela continua **igual ao do input nativo**: texto `YYYY-MM-DD`, ou `""` quando vazio. Nenhum payload, rota ou contrato com a API muda.

## 2. Contexto para quem vai implementar

### 2.1 Regras do projeto (leia o `AGENTS.md` inteiro antes)

- Trabalhe na `homologacao`. Preserve as alterações locais alheias à tarefa: `apps/web/next-env.d.ts`, `FluxoE2E.css`, `FluxoE2E.jsx`, `docs/PLANO_CAMPOS_FORMULARIO.md`, `docs/PLANO_CICLO_VIDA_PO.md` e `eletra-logo.png`. Não as inclua nos commits. Commite este arquivo junto com a primeira etapa.
- Todo texto de tela nos três dicionários (`apps/web/lib/i18n/pt-BR.ts`, `en.ts`, `zh-CN.ts`). No render use `m` de `useI18n()`.
- Módulos de `lib/` **não importam valores entre si** (`node --test` não resolve imports sem extensão). Funções de `lib/` que geram texto recebem `m: Messages` com `import type`.
- Cores só por token (`var(--…)`), escalas `--fs-*`, `--radius-*`, `--z-*`; breakpoints 480, 760 e 1100 px; sem `!important`. Cada classe usada no JSX tem uma única regra, e regra sem uso é removida (`test/layout-consistency.test.mjs`).
- Nada de `title` nativo: dicas usam `Tooltip` (`test/tooltip.test.mjs`).
- Tabelas rolam por arrasto (`TableDragScroll`); botões e campos não iniciam arrasto, então o `DateField` dentro de tabela funciona sem nada extra. O painel vai em portal, fora da tabela.
- Não há mudança de API nem de banco: não é preciso publicar nada na VPS.

### 2.2 Comandos (em `apps/web`)

O `pnpm` pode não estar no `PATH` do Git Bash; os scripts por `npm` são equivalentes.

| Verificação | Comando |
|---|---|
| Testes | `npm test` |
| Lint | `npm run lint` |
| Type-check | `npx tsc --noEmit` |
| Build | `npm run build` (descarte a mudança que o build fizer em `next-env.d.ts`) |

### 2.3 Peças existentes a reaproveitar

| Peça | Onde | Uso |
|---|---|---|
| Grade do mês | `calendarWeeks(year, month)` em `lib/date-range.ts` | semanas completas, domingo primeiro, dias do mês vizinho marcados |
| Data ISO válida | `isIsoDate` em `lib/date-range.ts` | validação do valor |
| Formato de exibição | `formatDateRangeDay(value, locale)` em `lib/date-range.ts` | `dd/mm/aaaa` no pt-BR via `Intl` |
| Hoje em Brasília | `e2eToday()` em `lib/e2e-analysis.ts` | botão "Hoje" e marca do dia atual |
| Painel em portal, posição, fechar ao clicar fora / rolar / redimensionar, `Escape` | `DateRangeFilter.tsx` (`show`, `useEffect`) e `SearchableSelect.tsx` | copiar o mesmo padrão |
| Validação nativa de formulário | `setCustomValidity` em `SearchableSelect.tsx:81` | `required` e data inválida bloqueiam o submit |
| Ícones | `Icon` de `components/E2eFlowParts.tsx` (`prev`, `next`) | setas do cabeçalho |
| Estilos do calendário | `.date-range-calendar*`, `.date-range-nav`, `.date-range-month`, `.date-range-weekday`, `.date-range-day*` em `app/styles/components.css` | viram as classes genéricas `.calendar-*` |

## 3. Decisões

| # | Decisão |
|---|---|
| D1 | Visual e comportamento do calendário iguais ao do filtro de período (segunda imagem enviada pelo usuário), nos dois temas. |
| D2 | Valor `YYYY-MM-DD` ou `""`, com `onChange(value: string)`. Os chamadores trocam `event.target.value` por `value` e nada mais. |
| D3 | O campo aceita digitação com máscara no formato do idioma (pt-BR `dd/mm/aaaa`, en `mm/dd/aaaa` conforme `Intl`, zh-CN `aaaa/mm/dd`). O formato vem de `Intl.DateTimeFormat(locale).formatToParts`, não de texto fixo; só o placeholder vem do dicionário. |
| D4 | O painel tem, abaixo do mês, "Limpar" (à esquerda) e "Hoje" (à direita), como no nativo, com `.button secondary` pequeno ou estilo de link existente. "Hoje" escolhe a data de hoje em Brasília e fecha; "Limpar" envia `""` e fecha. |
| D5 | Para datas distantes (vigência de NCM, datas antigas de PO), clicar no título do mês alterna para a visão de meses: ano com ‹ › e os 12 meses em grade 3 × 4. Escolher um mês volta à visão de dias. A digitação também resolve datas distantes. |
| D6 | `min` e `max` continuam existindo: dias fora do intervalo aparecem desabilitados (`aria-disabled`, cor `--color-text-subtle`, sem clique) e uma data digitada fora dele fica inválida pela `setCustomValidity`. |
| D7 | `readOnly` mostra só o texto formatado, sem botão de calendário; `disabled` desabilita campo e botão. |
| D8 | Os campos "De"/"Até" do `DateRangeFilter` usam o mesmo campo de texto (`DateInput`, seção 4.2), sem painel próprio. |

## 4. Especificação

### 4.1 `lib/calendar.ts` (lógica pura, testável com `node --test`)

Mover para cá, sem mudar comportamento, `calendarWeeks` (de `lib/date-range.ts`) e acrescentar:

- `datePattern(locale)`: ordem das partes (`day`, `month`, `year`) e separador, a partir de `Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" }).formatToParts`.
- `formatIsoDate(value, locale)`: `YYYY-MM-DD` → texto do idioma; `""` para valor vazio ou inválido.
- `parseTypedDate(text, locale)`: texto digitado → `YYYY-MM-DD`, `""` para campo vazio, ou `null` para data incompleta/inexistente (31/02, 00/13 etc.). Aceita só dígitos e o separador; ano com 4 dígitos.
- `maskTypedDate(text, locale)`: insere o separador enquanto a pessoa digita (`04112026` → `04/11/2026`) e limita ao tamanho do padrão.
- `isWithin(value, min, max)` e `clampDate`.
- `moveDate(value, key)`: navegação do teclado na grade (`ArrowLeft/Right` ±1 dia, `ArrowUp/Down` ±7, `PageUp/PageDown` ±1 mês preservando o dia quando existe, `Home/End` início/fim da semana).
- `monthGrid(year)` ou equivalente para a visão de meses (D5), se precisar de lógica.

`lib/date-range.ts` deixa de exportar `calendarWeeks`; `isIsoDate` e `formatDateRangeDay` ficam onde estão. Como `lib/` não importa valores de `lib/`, `calendar.ts` pode ter seu próprio `isIsoDate` privado (é uma linha); não crie import entre os dois.

### 4.2 Componentes

**`components/Calendar.tsx`** — a grade do mês extraída de `DateRangeFilter.tsx` (linhas do bloco `date-range-calendar`):

```ts
type CalendarProps = {
  view: { year: number; month: number };          // mês mostrado
  onViewChange: (view: { year: number; month: number }) => void;
  today: string;                                   // YYYY-MM-DD
  isSelected: (day: string) => boolean;            // dia escolhido / bordas do período
  isInRange?: (day: string) => boolean;            // só o filtro de período usa
  isDisabled?: (day: string) => boolean;           // min / max
  focusDate?: string;                              // dia com tabIndex 0 (roving tabindex)
  onPick: (day: string) => void;
  onFocusDate?: (day: string) => void;
};
```

- Cabeçalho: ‹, título (`month: "long", year: "numeric"` do idioma, `text-transform: capitalize`) como botão que alterna a visão de meses (D5), ›.
- Dias da semana e dias como hoje no `DateRangeFilter` (`aria-label` com `dateStyle: "full"`, `aria-pressed` no escolhido).
- Teclado: a grade tem um único dia focável (`tabIndex 0`); setas, `PageUp/PageDown`, `Home/End` movem o foco por `moveDate`, trocando de mês quando preciso; `Enter`/espaço escolhe.
- Sem texto próprio além dos rótulos já existentes; os rótulos "Mês anterior"/"Mês seguinte" passam de `m.dateRange` para um grupo novo `m.calendar` (seção 4.4), e o `DateRangeFilter` passa a lê-los dali.

**`components/DateField.tsx`** — exporta dois componentes:

```ts
// Campo de texto com máscara; sem painel. Usado pelo DateRangeFilter e pelo DateField.
export function DateInput(props: {
  value: string; onChange: (value: string) => void;
  min?: string; max?: string; required?: boolean; disabled?: boolean; readOnly?: boolean;
  ariaLabel?: string; id?: string;
}): JSX.Element;

// Substituto de <input type="date">: DateInput + botão de calendário + painel.
export default function DateField(props: Same as DateInput): JSX.Element;
```

Comportamento de `DateInput`:

- Mostra `formatIsoDate(value, locale)`; enquanto a pessoa digita, guarda o texto local e aplica `maskTypedDate`.
- Envia `onChange` quando `parseTypedDate` devolve uma data completa (ou `""` ao apagar tudo). Texto incompleto não envia nada e, ao sair do campo (`blur`), volta ao valor atual formatado.
- `setCustomValidity`: `required` vazio → `m.calendar.required`; texto inválido → `m.calendar.invalid`; fora de `min`/`max` → `m.calendar.outOfRange(...)`. Assim o submit nativo dos formulários continua bloqueado como hoje.
- `inputMode="numeric"`, `autoComplete="off"`, placeholder `m.calendar.placeholder` (pt-BR `dd/mm/aaaa`, en `mm/dd/yyyy`, zh-CN `yyyy/mm/dd`). O placeholder do dicionário precisa bater com `datePattern(locale)`; cubra isso no teste.
- Um `value` vindo de fora que não seja ISO (por exemplo `2026-11-04T00:00:00`) é mostrado vazio, como o nativo faz. Não normalize dentro do componente.

Comportamento de `DateField`:

- Botão de calendário à direita, dentro da borda do campo, com `aria-label={m.calendar.open}`, `aria-haspopup="dialog"`, `aria-expanded`. Ícone SVG de calendário inline (como a seta do `.date-range-trigger`), `aria-hidden`.
- Abre também com `Alt + ArrowDown` no campo.
- Painel em `createPortal(..., document.body)`, `role="dialog"`, `aria-label` do campo, posição calculada como em `DateRangeFilter.show()` (abaixo; acima se não couber; largura `min(320, innerWidth - 16)`), fecha ao clicar fora, ao rolar a página fora do painel, ao redimensionar e com `Escape`, devolvendo o foco ao campo.
- Ao abrir, mostra o mês do valor (ou de hoje) e foca o dia escolhido (ou hoje). Escolher um dia envia `onChange` e fecha.
- Rodapé com "Limpar" e "Hoje" (D4). "Hoje" respeita `min`/`max`: desabilitado se hoje estiver fora.
- `readOnly`/`disabled` conforme D7.

### 4.3 CSS (`app/styles/components.css`)

- Renomear as regras do calendário para classes genéricas, uma regra cada: `.calendar`, `.calendar-head`, `.calendar-title` (botão do título), `.calendar-nav`, `.calendar-month`, `.calendar-weekday`, `.calendar-day`, `.calendar-day.is-outside`, `.is-today`, `.is-in-range`, `.is-selected` (atual `.is-edge`), `.is-disabled`, e `.calendar-months` / `.calendar-month-option` para a visão de meses. Remova as `.date-range-*` que deixarem de ser usadas.
- Novas: `.date-field` (wrapper `position: relative`), `.date-field input` (padding à direita para o botão), `.date-field-toggle` (botão do ícone, 32 × 32, `--color-text-muted`, hover `--color-primary-strong`), `.date-field-panel` (mesmos tokens de `.date-range-panel`: `--color-surface`, `--color-border`, `--radius-md`, `--shadow-lg`, `position: fixed`, `z-index: var(--z-popover)`), `.date-field-footer` (flex, `justify-content: space-between`).
- Se `.date-range-panel` e `.date-field-panel` ficarem idênticas, use um seletor agrupado numa única regra em vez de duplicar.
- O campo segue o padrão visual dos inputs (`min-height: 44px`, `--color-field-bg`, foco com `--focus-ring-soft`), herdando a regra base de `input` — não redefina.

### 4.4 Textos (três dicionários)

Grupo novo `calendar` em `pt-BR.ts` (e equivalentes em `en.ts` e `zh-CN.ts`):

| Chave | pt-BR |
|---|---|
| `placeholder` | `dd/mm/aaaa` |
| `open` | `Abrir calendário` |
| `previousMonth` / `nextMonth` | `Mês anterior` / `Mês seguinte` (movidos de `dateRange`) |
| `previousYear` / `nextYear` | `Ano anterior` / `Ano seguinte` |
| `chooseMonth` | `Escolher mês e ano` |
| `clear` / `today` | `Limpar` / `Hoje` |
| `required` | `Informe a data.` |
| `invalid` | `Data inválida.` |
| `outOfRange` | `(min, max) => …` — "A data deve ser a partir de {min}", "até {max}" ou "entre {min} e {max}" |

### 4.5 Inventário — o que trocar

Troque cada `<input type="date" …>` por `<DateField …>`, mantendo `required`, `min`, `max`, `readOnly` e trocando `onChange={event => X(event.target.value)}` por `onChange={value => X(value)}` (ou `onChange={X}` quando for o setter direto). O `<label>` em volta continua; passe `ariaLabel` com o mesmo texto do rótulo.

| Arquivo | Linha(s) | Campo(s) |
|---|---|---|
| `app/catalog/ncm-rates/page.tsx` | 141 | data de referência |
| `app/catalog/values/NcmTaxTreatments.tsx` | 56 | data (required) |
| `app/catalog/values/page.tsx` | 809, 811, 897 | vigência de/até da NCM (`min`) |
| `app/pcm/page.tsx` | 224, 225, 229 | data da SC, plano comercial, aprovação |
| `components/DateRangeFilter.tsx` | 124, 127 | "De"/"Até" → `DateInput` (D8) |
| `components/E2eLinesView.tsx` | 362, 363 | ETA de/até |
| `components/E2eTargetsView.tsx` | 89 | vigência |
| `components/FollowupPanel.tsx` | 65 (genérico por `field.type`), 267, 339, 340 | campos do produto, embarque fábrica, emissão/homologação de documento |
| `components/IcmsRatesPanel.tsx` | 152, 153 | vigência de/até |
| `components/NcmRateDetail.tsx` | 154, 156 | vigência de/até |
| `components/NewOperationalRecord.tsx` | 1070, 1071, 1073, 1229 | SC, aprovação, plano comercial, data da invoice (mantém a guarda por regex do valor) |
| `components/OperationalPoPanel.tsx` | 698 | data da PO (`readOnly`) |
| `components/ProcessPostShipmentPanel.tsx` | 236 (genérico), 275, 276, 299, 300 | campos pós-embarque, emissão/homologação |
| `components/ProductLinesView.tsx` | 87, 88 | ETA de/até |
| `components/PurchaseOrderItemFields.tsx` | 81 (genérico) | `necessityDate`, `scDate`, `scApprovalDate`, `commercialPlanReceivedDate`, `poApprovalDate`, `poSentDate`, `mrpCompletedDate` |
| `components/PurchaseOrderScLink.tsx` | 49, 50, 51 | SC, aprovação, plano comercial |

Os três renderizadores genéricos (`FollowupPanel.tsx:65`, `ProcessPostShipmentPanel.tsx:236`, `PurchaseOrderItemFields.tsx:81`) hoje fazem `type={field.type === "date" ? "date" : …}`. Separe o caso `date` num ramo próprio que renderiza `DateField`, e deixe o `<input>` só para `number` e `text`. Os campos vêm de `lib/ip-post-shipment-fields.ts` e da lista em `PurchaseOrderItemFields.tsx`; essas listas não mudam.

Antes de começar, rode de novo a busca para confirmar que o inventário está completo (as linhas podem ter mudado):

```bash
grep -rn 'type="date"\|"date" ? "date"' apps/web/app apps/web/components
```

## 5. Critérios de aceite

| # | Critério | Como verificar |
|---|---|---|
| A1 | Nenhum `type="date"` (nem o ternário `"date" ? "date"`) em `app/` ou `components/`. | teste novo `test/date-field.test.mjs` (varre os `.tsx`, como `tooltip.test.mjs`) |
| A2 | `formatIsoDate`, `parseTypedDate`, `maskTypedDate`, `datePattern`, `moveDate`, `isWithin` corretos nos três idiomas, incluindo 29/02 em ano bissexto e não bissexto, 31/04 inválido, mês 00/13 inválido, ano com menos de 4 dígitos incompleto, troca de mês/ano em `PageUp`/`PageDown` (31/01 → 28 ou 29/02). | `test/calendar.test.mjs` |
| A3 | `calendarWeeks` mantém o resultado de hoje depois de mudar para `lib/calendar.ts`. | o teste atual de `date-range.test.mjs` passa a importar de `lib/calendar.ts`, com as mesmas asserções |
| A4 | Placeholder de cada dicionário coerente com `datePattern` do idioma. | `test/calendar.test.mjs` |
| A5 | `DateField` usa portal com `role="dialog"`, `z-index: var(--z-popover)`, `setCustomValidity`, `aria-haspopup`/`aria-expanded` no botão e os rótulos de `m.calendar`. | teste de fonte em `test/date-field.test.mjs` (mesmo estilo de `e2e-lines-view.test.mjs:160-174`) |
| A6 | O `DateRangeFilter` continua igual para a pessoa: mesmas opções, mesma seleção em dois cliques, mesma URL. Os testes atuais passam. As asserções de CSS em `e2e-lines-view.test.mjs:173-174` passam a apontar para `.calendar-day.is-selected` e `.calendar-day.is-in-range` com os mesmos tokens — é renomeação intencional desta tarefa, não ajuste para o teste passar. | `npm test` |
| A7 | Regras CSS novas usam só tokens, sem regra órfã ou classe sem regra; contraste AA nos dois temas. | `test/layout-consistency.test.mjs` |
| A8 | Textos novos nos três dicionários, sem português solto. | `npx tsc --noEmit` e `test/i18n-coverage.test.mjs` |
| A9 | Lint, type-check e build passam. | comandos da seção 2.2 |
| A10 | Validação visual no Preview (com login): abrir o calendário em ao menos um campo de cada tela do inventário; digitar uma data; "Hoje" e "Limpar"; data fora de `min` bloqueia o salvar; `required` vazio bloqueia o salvar; tema escuro; largura de 375 px; um campo dentro de tabela (pós-embarque) abre o painel por cima da tabela. | manual, pelo usuário |

## 6. Fora do escopo

- Mudar o formato dos valores trocados com a API ou os campos dos payloads.
- Campos de data e hora (`datetime-local`) ou de mês: não existem hoje.
- Exibição de datas em tabelas e cartões (só os campos de edição/filtro mudam).
- Bibliotecas de calendário de terceiros: não adicione dependência.
- Qualquer mudança em `apps/api`.

## 7. Plano (etapas, um commit cada)

1. **Lógica pura.** Criar `lib/calendar.ts` movendo `calendarWeeks` e escrevendo as funções da seção 4.1. Escrever `test/calendar.test.mjs` antes (A2, A4) e ajustar o import em `date-range.test.mjs` (A3). Rodar o ciclo completo. Commit com este plano.
2. **`Calendar` extraído.** Criar `components/Calendar.tsx`, trocar o bloco do `DateRangeFilter` por ele, renomear as classes CSS para `.calendar-*`, mover `previousMonth`/`nextMonth` para `m.calendar` nos três dicionários e atualizar `e2e-lines-view.test.mjs:173-174` (A6). Acrescentar a visão de meses (D5) e o teclado. O filtro de período deve ficar visualmente igual.
3. **`DateField` e `DateInput`.** Criar `components/DateField.tsx`, CSS da seção 4.3, textos da seção 4.4 e `test/date-field.test.mjs` com os testes de fonte de A5 (ainda **sem** a varredura de A1). Trocar os campos "De"/"Até" do `DateRangeFilter` por `DateInput`.
4. **Migração das telas.** Trocar os campos do inventário (seção 4.5). Se o diff ficar grande, divida em dois commits: (a) catálogo, PCM e ICMS/NCM; (b) PO, follow-up, pós-embarque, End to End e linhas de produto.
5. **Guarda.** Acrescentar a varredura de A1 em `test/date-field.test.mjs`. Rodar o ciclo completo.
6. **Publicação.** `git push production homologacao`; acompanhar o deployment Preview (`npx --yes vercel@50.1.6 ls erp-comex --environment preview`) até `Ready` com o commit certo. Atualizar o status deste arquivo e pedir ao usuário a validação A10. Não abrir o PR para `main` antes da aprovação.

## 8. Riscos

| Risco | Mitigação |
|---|---|
| Perder a validação nativa (`required`, `min`) que hoje bloqueia o submit. | `setCustomValidity` no `DateInput`, como o `SearchableSelect`; A10 testa nos formulários. |
| Formato de digitação do `en` diferente do esperado. | Formato derivado do `Intl` (D3) e teste por idioma (A2, A4). |
| Painel cortado dentro de tabela ou modal com `overflow: hidden`. | Portal em `document.body` com `position: fixed`; fecha ao rolar a página. |
| Hidratação divergente por "hoje". | Calcular `e2eToday()` só ao abrir o painel (no cliente), não no render inicial. |
| Regressão no filtro de período do End to End. | Etapa 2 isolada, testes atuais mantidos e validação visual no Preview. |
