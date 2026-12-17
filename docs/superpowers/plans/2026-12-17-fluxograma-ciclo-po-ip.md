# Fluxograma do ciclo da PO e do IP (`/fluxos`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publicar a seção `/fluxos`, que mostra o fluxograma da MRP à entrega (PO, IP, invoice, saldo, pagamentos e ciclo de vida) em pt-BR, en e zh-CN, com PDF por idioma.

**Architecture:** O fluxo é gerado no padrão da skill `eletra-fluxos` (HTML estático com `window.FLOW`, `flow.css`, `flow.js`, logo e fonte Nunito) e fica em `apps/web/public/fluxos/`. A rota `/fluxos` mostra o HTML do idioma ativo num `iframe` e oferece o PDF do mesmo idioma. Um teste `node --test` lê o `window.FLOW` dos três HTMLs e confere estrutura, prazos (contra `lib/e2e-flow.ts`), laço do saldo, tabelas e arquivos referenciados.

**Tech Stack:** Next.js 16 / React 19 (`apps/web`), `node --test` com `--experimental-strip-types`, Python 3 + Playwright (só para `check` e PDF, fora do repositório), skill `eletra-fluxos` em `~/.claude/skills/eletra-fluxos`.

Especificação: `docs/superpowers/specs/2026-12-17-fluxograma-ciclo-po-ip-design.md`. Branch: `homologacao` (AGENTS.md, Parte 2). Não há mudança de API, banco nem migrations.

## Convenções deste plano

- Comandos do web rodam em `apps/web` com `npm` (o `pnpm` não está instalado nesta máquina): `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build`.
- Scripts Python da skill: use `PYTHONUTF8=1` (o console do Windows quebra com `→` sem isso).
- Pasta de trabalho fora do repositório: `/tmp/fluxo-build/` (no Git Bash do Windows, é `%TEMP%\fluxo-build`).
- `apps/web/next-env.d.ts` e `eletra-fluxos.skill` aparecem como alterados/não rastreados e não fazem parte desta tarefa: nunca os inclua em `git add`.
- Todo commit termina com `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Os testes não são alterados para passar. Os dois testes de menu que mudam (Task 5) mudam porque o menu ganha um item por decisão do usuário.

## Estrutura de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `apps/web/public/fluxos/assets/flow.css`, `logo_oficial.webp`, `fonts/*` | Identidade visual da skill, copiada sem edição. |
| `apps/web/public/fluxos/assets/flow.pt-BR.js`, `flow.en.js`, `flow.zh-CN.js` | Motor `flow.js` da skill; as cópias en e zh-CN só traduzem a legenda e os títulos fixos. |
| `apps/web/public/fluxos/fluxo.pt-BR.html`, `fluxo.en.html`, `fluxo.zh-CN.html` | O fluxo: um objeto `window.FLOW` por idioma. É a fonte do conteúdo depois de gerado. |
| `apps/web/public/fluxos/fluxo.<idioma>.pdf` | PDF de página única por idioma (Task 8, só depois de você fechar o fluxo). |
| `apps/web/lib/flowcharts.ts` | `flowchartFiles(locale)`: endereços do HTML e do PDF do idioma. |
| `apps/web/components/FlowchartView.tsx` | Tela: `PageHeader`, botão de PDF e `iframe`. |
| `apps/web/app/fluxos/page.tsx` | Rota `/fluxos`. |
| `apps/web/app/styles/features/flowchart.css` | Estilo do `iframe` (só tokens). |
| `apps/web/lib/sidebar-menu.ts`, `components/SidebarIcon.tsx` | Item "Fluxograma" no grupo inicial do menu, com ícone novo. |
| `apps/web/lib/i18n/pt-BR.ts`, `en.ts`, `zh-CN.ts` | `sidebar.items.flowchart` e o bloco `flowchart`. |
| `apps/web/test/flowchart.test.mjs` | Testes novos. |
| `apps/web/test/sidebar-menu.test.mjs` | Ajuste das duas listas do menu. |
| `AGENTS.md` | Seção curta "Fluxograma (`/fluxos`)". |

---

### Task 1: Testes que falham (estrutura, prazos, laço do saldo, arquivos e rota)

**Files:**
- Create: `apps/web/test/flowchart.test.mjs`

- [ ] **Step 1: Criar o teste**

```js
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { DEFAULT_E2E_FLOW_CONFIG as config } from "../lib/e2e-flow.ts";
import { flowchartFiles } from "../lib/flowcharts.ts";
import { locales } from "../lib/i18n/locales.ts";

const root = new URL("../public/fluxos/", import.meta.url);
const source = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const exists = url => access(url).then(() => true, () => false);
const plain = value => JSON.parse(JSON.stringify(value));
const numbers = text => (String(text).match(/\d+/gu) ?? []).map(Number);
const pageUrl = locale => new URL(flowchartFiles(locale).html.replace("/fluxos/", ""), root);
const isStep = node => /^\d+$/u.test(node.id);
const areaName = area => typeof area === "string" ? area : area.n;

async function loadFlow(locale) {
  const html = await readFile(pageUrl(locale), "utf8");
  const match = html.match(/window\.FLOW = (\{[\s\S]*\});\s*<\/script>/u);
  assert.ok(match, `${locale}: window.FLOW not found`);
  return { html, flow: plain(vm.runInNewContext(`(${match[1]})`)) };
}

const flows = Object.fromEntries(await Promise.all(locales.map(async locale => [locale, await loadFlow(locale)])));
const pt = flows["pt-BR"].flow;
const link = (de, para) => pt.ligacoes.find(item => item.de === de && item.para === para);

test("flowchartFiles points to one page and one PDF per language", () => {
  assert.deepEqual(flowchartFiles("pt-BR"), { html: "/fluxos/fluxo.pt-BR.html", pdf: "/fluxos/fluxo.pt-BR.pdf" });
  assert.deepEqual(flowchartFiles("en"), { html: "/fluxos/fluxo.en.html", pdf: "/fluxos/fluxo.en.pdf" });
  assert.deepEqual(flowchartFiles("zh-CN"), { html: "/fluxos/fluxo.zh-CN.html", pdf: "/fluxos/fluxo.zh-CN.pdf" });
});

test("the three languages have the same stages, nodes and links", () => {
  const skeleton = flow => ({
    stages: flow.etapas.map(stage => [stage.id, stage.cor]),
    nodes: flow.nos.map(node => [node.id, node.etapa, node.tipo, Boolean(node.automatico)]),
    links: flow.ligacoes.map(item => [item.de, item.para, item.tipo ?? "", Boolean(item.tracejada)]),
    sizes: [flow.kpis.length, flow.tabelas.map(table => [table.colunas.length, table.linhas.length]),
      flow.atencao.length, flow.confirmar.length],
  });
  for (const locale of locales) assert.deepEqual(skeleton(flows[locale].flow), skeleton(pt), locale);
});

test("the page language matches the file", () => {
  for (const locale of locales) assert.match(flows[locale].html, new RegExp(`<html lang="${locale}">`, "u"), locale);
});

test("the flow starts at the MRP, has no SC approval decision and keeps the four decisions", () => {
  assert.deepEqual(pt.nos.filter(node => node.tipo === "inicio").map(node => node.id), ["I"]);
  assert.ok(link("I", "1"));
  assert.deepEqual(pt.nos.filter(node => node.tipo === "decisao").map(node => node.id), ["D1", "D2", "D3", "D4"]);
  // The SC arrives already approved: nothing between the start and the SC registration is a decision.
  assert.equal(pt.nos.find(node => node.id === "1").etapa, "e1");
});

test("every step is reachable from the start, and the payments chain starts at its first step", () => {
  const next = new Map();
  for (const item of pt.ligacoes) next.set(item.de, [...(next.get(item.de) ?? []), item.para]);
  const reach = from => {
    const seen = new Set([from]);
    const queue = [from];
    while (queue.length) for (const id of next.get(queue.shift()) ?? []) if (!seen.has(id)) { seen.add(id); queue.push(id); }
    return seen;
  };
  const fromStart = reach("I");
  const orphans = pt.nos.filter(node => node.tipo !== "doc" && node.etapa !== "e7" && !fromStart.has(node.id));
  assert.deepEqual(orphans.map(node => node.id), []);
  const payments = reach("26");
  assert.deepEqual(pt.nos.filter(node => node.etapa === "e7" && !payments.has(node.id)).map(node => node.id), []);
});

test("the saldo loop returns to the first step of the distribution stage, and the PO closes only from the final decision", () => {
  const stageThree = pt.nos.filter(node => node.etapa === "e3" && isStep(node)).map(node => Number(node.id)).sort((a, b) => a - b);
  assert.equal(stageThree[0], 8);
  assert.equal(link("D3", "8")?.tipo, "sim");
  assert.equal(link("D3", "16")?.tipo, "nao");
  assert.deepEqual(pt.ligacoes.filter(item => item.para === "21").map(item => [item.de, item.tipo]), [["D4", "sim"]]);
  assert.deepEqual(pt.ligacoes.filter(item => item.para === "D4").map(item => item.de), ["20"]);
  assert.equal(link("D4", "F2")?.tipo, "nao");
});

test("the invoice decision points are steps of the distribution stage", () => {
  for (const id of ["8", "9", "10", "11", "12", "13", "14", "15"]) {
    const node = pt.nos.find(item => item.id === id);
    assert.equal(node?.etapa, "e3", id);
    assert.ok(node.desc?.length > 10, id);
  }
  assert.equal(pt.nos.find(node => node.id === "9").automatico, true);
  const text = pt.nos.map(node => `${node.titulo} ${node.desc ?? ""}`).join(" ");
  for (const expected of [/motivo/u, /saldo/u, /PKL/u, /AUDITORIA/u, /Código ausente/u, /ilegível/u, /outra importadora/u]) assert.match(text, expected);
  for (const locale of ["en", "zh-CN"]) {
    const other = flows[locale].flow.nos.map(node => `${node.titulo} ${node.desc ?? ""}`).join(" ");
    assert.match(other, /PKL/u, locale);
    assert.match(other, /AUDITORIA/u, locale);
  }
});

test("the deadlines are the ones of the End to End model, counted from the MRP", () => {
  const days = (flow, id) => {
    const stage = flow.etapas.find(item => item.id === id);
    return numbers([stage.prazo ?? "", ...(stage.selos ?? [])].join(" ")).sort((a, b) => a - b);
  };
  const shortest = config.sc + config.po + config.prodMts + config.aereo + config.desembaraco;
  const longest = config.sc + config.po + config.prodNaoMts + config.maritimo + config.desembaraco;
  for (const locale of locales) {
    const { flow } = flows[locale];
    assert.deepEqual(days(flow, "e1"), [config.sc], locale);
    assert.deepEqual(days(flow, "e2"), [config.po], locale);
    assert.deepEqual(days(flow, "e3"), [config.prodMts, config.prodNaoMts], locale);
    assert.deepEqual(days(flow, "e4"), [config.aereo, config.maritimo].sort((a, b) => a - b), locale);
    assert.deepEqual(days(flow, "e5"), [config.desembaraco], locale);
    assert.deepEqual(numbers(flow.kpis.at(-1).v), [shortest, longest], locale);
    assert.deepEqual(numbers(flow.tabelas[2].linhas.at(-1)[1]), [shortest, longest], locale);
  }
});

test("indicators and conclusion tables match the nodes in every language", () => {
  for (const locale of locales) {
    const { flow } = flows[locale];
    assert.equal(flow.kpis[0].v, String(flow.nos.filter(isStep).length), locale);
    assert.equal(flow.kpis[1].v, String(flow.nos.filter(node => node.tipo === "decisao").length), locale);
    const internal = new Set(flow.nos.flatMap(node => [...(node.de ?? []), ...(node.para ?? [])]).map(areaName));
    assert.equal(flow.kpis[2].v, String(internal.size), locale);
    const [areas, systems] = flow.tabelas;
    const ids = nodes => nodes.map(node => node.id).join(", ");
    for (const [name, , steps] of areas.linhas.slice(0, 4)) {
      const expected = flow.nos.filter(node => [...(node.de ?? []), ...(node.para ?? [])].map(areaName).includes(name)
        || node.responsavel === name);
      assert.equal(steps, ids(expected), `${locale} ${name}`);
    }
    assert.equal(areas.linhas[4][2], ids(flow.nos.filter(node => node.automatico || node.id === "D2")), locale);
    const platform = flow.nos.find(node => node.id === "9").sistema[0];
    const protheus = flow.nos.find(node => node.id === "1").sistema[1];
    assert.equal(systems.linhas[0][0], platform, locale);
    assert.equal(systems.linhas[0][2], ids(flow.nos.filter(node => node.sistema?.includes(platform))), locale);
    assert.ok(systems.linhas[1][0].startsWith(protheus), locale);
    assert.equal(systems.linhas[1][2], ids(flow.nos.filter(node => node.sistema?.includes(protheus))), locale);
  }
});

test("the pages reference files that exist", async () => {
  for (const locale of locales) {
    const { html, flow } = flows[locale];
    const refs = [...html.matchAll(/(?:href|src)="([^"#]+)"/gu)].map(match => match[1]).filter(ref => !/^https?:/u.test(ref));
    refs.push(flow.logo);
    for (const ref of refs) assert.ok(await exists(new URL(ref, pageUrl(locale))), `${locale}: ${ref}`);
  }
  const cssUrl = new URL("assets/flow.css", root);
  const css = await readFile(cssUrl, "utf8");
  for (const [, ref] of css.matchAll(/url\('([^']+)'\)/gu)) assert.ok(await exists(new URL(ref, cssUrl)), ref);
  assert.ok(await exists(new URL("assets/fonts/LICENSE-Nunito-OFL.txt", root)));
});

test("/fluxos shows the flow of the active language in a frame, with the PDF of the same language", async () => {
  const [page, view, layout, styles] = await Promise.all(["app/fluxos/page.tsx", "components/FlowchartView.tsx",
    "app/layout.tsx", "app/styles/features/flowchart.css"].map(source));
  assert.match(page, /<FlowchartView \/>/u);
  assert.match(view, /flowchartFiles\(locale\)/u);
  assert.match(view, /<iframe className="flowchart-frame" src=\{files\.html\} title=\{t\.frameTitle\} \/>/u);
  assert.match(view, /<a className="button secondary" href=\{files\.pdf\} download>\{t\.download\}<\/a>/u);
  assert.match(layout, /import "\.\/styles\/features\/flowchart\.css";/u);
  assert.match(styles, /\.flowchart-frame \{/u);
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run (em `apps/web`): `node --experimental-strip-types --test test/flowchart.test.mjs`
Expected: FAIL (`Cannot find module '../lib/flowcharts.ts'`).

- [ ] **Step 3: Commit**

```bash
git add apps/web/test/flowchart.test.mjs
git commit -m "test(web): contract of the lifecycle flowchart section

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Assets da skill e motor traduzido por idioma

**Files:**
- Create: `apps/web/public/fluxos/assets/flow.css`, `logo_oficial.webp`, `fonts/*` (cópia da skill)
- Create: `apps/web/public/fluxos/assets/flow.pt-BR.js`, `flow.en.js`, `flow.zh-CN.js`
- Create (fora do repositório): `/tmp/fluxo-build/localize_flow_js.py`

- [ ] **Step 1: Copiar os assets sem edição**

```bash
cd "c:/eletra/ERP - Comex"
SKILL=~/.claude/skills/eletra-fluxos/assets
mkdir -p apps/web/public/fluxos/assets /tmp/fluxo-build
cp "$SKILL/flow.css" "$SKILL/logo_oficial.webp" apps/web/public/fluxos/assets/
cp -r "$SKILL/fonts" apps/web/public/fluxos/assets/fonts
cp "$SKILL/flow.js" apps/web/public/fluxos/assets/flow.pt-BR.js
ls apps/web/public/fluxos/assets apps/web/public/fluxos/assets/fonts
```
Expected: `flow.css`, `flow.pt-BR.js`, `logo_oficial.webp`, `fonts` e, dentro dela, quatro `.woff2` e `LICENSE-Nunito-OFL.txt`.

- [ ] **Step 2: Criar o localizador do motor** (`/tmp/fluxo-build/localize_flow_js.py`)

```python
"""Gera flow.en.js e flow.zh-CN.js a partir do flow.js da skill: só os textos fixos da legenda e dos títulos."""
import pathlib, sys

SRC = pathlib.Path(sys.argv[1])          # assets/flow.pt-BR.js (cópia do flow.js da skill)
OUT = SRC.parent

TEXTS = {
    'en': {
        '>Físico<': '>Physical<', '>Automático<': '>Automatic<', '>Prazo a definir<': '>Deadline to be defined<',
        '>Área interna<': '>Internal area<', '>Externo<': '>External<', '>Canal<': '>Channel<', '>Sistema<': '>System<',
        '>Prazo<': '>Deadline<',
        'Losango = decisão (responsável na etiqueta)': 'Diamond = decision (owner on the label)',
        'Selo da faixa = prazo total da etapa': 'Stage seal = total deadline of the stage',
        '<h2>Pontos de atenção</h2>': '<h2>Points of attention</h2>', '<h2>A confirmar</h2>': '<h2>To be confirmed</h2>',
    },
    'zh-CN': {
        '>Físico<': '>实物<', '>Automático<': '>自动<', '>Prazo a definir<': '>期限待定<',
        '>Área interna<': '>内部部门<', '>Externo<': '>外部<', '>Canal<': '>渠道<', '>Sistema<': '>系统<',
        '>Prazo<': '>期限<',
        'Losango = decisão (responsável na etiqueta)': '菱形 = 决策（标签为负责人）',
        'Selo da faixa = prazo total da etapa': '阶段标签 = 该阶段总期限',
        '<h2>Pontos de atenção</h2>': '<h2>注意事项</h2>', '<h2>A confirmar</h2>': '<h2>待确认</h2>',
    },
}

code = SRC.read_text(encoding='utf-8')
for locale, table in TEXTS.items():
    text = code
    for old, new in table.items():
        if old not in text:
            sys.exit(f'texto não encontrado no flow.js da skill: {old}')
        text = text.replace(old, new)
    (OUT / f'flow.{locale}.js').write_text(text, encoding='utf-8')
    print('gerado', f'flow.{locale}.js')
```

- [ ] **Step 3: Rodar**

Run: `PYTHONUTF8=1 python /tmp/fluxo-build/localize_flow_js.py apps/web/public/fluxos/assets/flow.pt-BR.js`
Expected: `gerado flow.en.js` e `gerado flow.zh-CN.js`.

- [ ] **Step 4: Conferir que só os textos fixos mudaram**

Run: `diff <(sed 's/\r$//' apps/web/public/fluxos/assets/flow.pt-BR.js) <(sed 's/\r$//' apps/web/public/fluxos/assets/flow.en.js) | grep -c '^>'`
Expected: um número pequeno (cerca de 12 linhas). Se passar de 20, o motor foi alterado além da legenda: pare e investigue.

- [ ] **Step 5: Commit**

```bash
git add apps/web/public/fluxos/assets
git commit -m "feat(web): assets of the Eletra flowchart standard and per-language engine

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Fluxo em pt-BR (gerador, `check` e conferência visual)

**Files:**
- Create (fora do repositório): `/tmp/fluxo-build/build_ptbr.py`
- Create: `apps/web/public/fluxos/fluxo.pt-BR.html`

- [ ] **Step 1: Criar o gerador** (`/tmp/fluxo-build/build_ptbr.py`). A posição de cada nó (`col`, `linha`) já foi validada com `render.py check` em 2026-12-17.

```python
import json, pathlib, sys

N = lambda id, etapa, col, linha, titulo, **kw: dict(id=id, etapa=etapa, col=col, linha=linha, tipo=kw.pop('tipo', 'passo'), titulo=titulo, **kw)
PRE, PCM, COMEX, POS = 'Analista de Pré Embarque', 'PCM', 'Comex', 'Analista do Pós-embarque'
PLAT = ['Plataforma']
PLAT_PROT = ['Plataforma', 'Protheus']

etapas = [
    dict(id='e1', nome='Etapa 1 · MRP e SC', subtitulo='T1 · da MRP concluída à SC aprovada registrada', cor='azul', prazo='8 dias'),
    dict(id='e2', nome='Etapa 2 · Emissão da PO', subtitulo='T2 · cadastro da PO, datas e conferência com o Protheus', cor='verde', prazo='7 dias'),
    dict(id='e3', nome='Etapa 3 · Distribuição e embarque', subtitulo='T3 · repete a cada embarque da PO', cor='ambar', selos=['Não MTS 45 dias', 'MTS 30 dias']),
    dict(id='e4', nome='Etapa 4 · Transporte', subtitulo='T4 · da saída do porto à chegada', cor='transito', selos=['Marítimo 55 dias', 'Aéreo 10 dias']),
    dict(id='e5', nome='Etapa 5 · Desembaraço e entrega', subtitulo='T5 · da chegada à entrega na empresa', cor='ambar', prazo='10 dias'),
    dict(id='e6', nome='Etapa 6 · Saldo e ciclo de vida', subtitulo='Fechamento da PO e ações de exceção', cor='cinza', prazo='Prazo a definir'),
    dict(id='e7', nome='Pagamentos', subtitulo='Em paralelo às etapas 3 a 5 · só o que a plataforma registra', cor='paralelo', prazo='Em paralelo'),
]

nos = [
    N('I', 'e1', 1, 1, 'MRP concluída', tipo='inicio'),
    N('1', 'e1', 2, 1, 'Registrar a SC', de=[PCM, PRE], desc='Importar a listagem do Protheus (mata110.xlsx) ou cadastrar. SC já cadastrada é pulada.', sistema=PLAT_PROT),
    N('2', 'e1', 3, 1, 'Informar a aprovação da SC e o plano comercial', de=[PCM, PRE], desc='Data de aprovação da SC e data de recebimento do plano comercial; a aprovação fecha o T1.', sistema=PLAT),

    N('3', 'e2', 3, 1, 'Cadastrar a PO pela planilha do Protheus', de=[COMEX], desc='Listagem do Browse. A plataforma valida produto, unidade, NCM e centro de custo, liga a SC e traz o fornecedor dela.', sistema=PLAT_PROT),
    N('4', 'e2', 4, 1, 'Informar tipo de demanda e analista', de=[COMEX], desc='MTS ou Não MTS; define o prazo da produção (T3).', sistema=PLAT),
    N('5', 'e2', 4, 2, 'Informar a conclusão da MRP', de=[PRE], desc='Data de conclusão da MRP no item da PO.', sistema=PLAT),
    N('6', 'e2', 3, 2, 'Informar a aprovação e o envio da PO', de=[COMEX], desc='Data de aprovação e data de envio da PO; o envio fecha o T2.', sistema=PLAT),
    N('D1', 'e2', 2, 2, 'PO difere do Protheus?', tipo='decisao', responsavel=COMEX),
    N('7', 'e2', 1, 2, 'Atualizar a PO pela planilha TOTVS', de=[COMEX], desc='Conferir as diferenças antes de aplicar: só descrição, quantidade, preço e moeda mudam.', sistema=PLAT_PROT),

    N('8', 'e3', 2, 1, 'Criar o IP pela invoice', de=[COMEX], desc='Enviar a invoice (abas INV e PKL) e escolher a importadora. O IP fica AGUARDANDO EMBARQUE.', sistema=PLAT),
    N('9', 'e3', 3, 1, 'Conferir a invoice', automatico=True, desc='Totais, PKL, unidades, fornecedor × Exporter, preço (só CNY) e volumes.', sistema=PLAT),
    N('D2', 'e3', 4, 1, 'Cada linha acha a PO, o código e o saldo?', tipo='decisao', responsavel='Plataforma'),
    N('10', 'e3', 3, 2, 'Tratar o ponto pendente', de=[COMEX], desc='Código ausente: corrigir a PO ou a invoice, ou destinar 0. Célula PO ilegível: dividir pelo saldo. PO em outra importadora: trocar a importadora.', sistema=PLAT),
    N('11', 'e3', 4, 2, 'Decidir a quantidade de cada linha', de=[COMEX], desc='Igual à invoice, menor, 0 ou maior até o saldo da PO. Diferente da invoice pede confirmação e motivo.', sistema=PLAT),
    N('12', 'e3', 4, 3, 'Decidir os pontos de auditoria', de=[COMEX], desc='NCM e descrição pela DATABASE; fabricante, endereço e país pela lista; preço; INV × PKL; fornecedor.', sistema=PLAT),
    N('13', 'e3', 3, 3, 'Baixar a invoice auditada', de=[COMEX], desc='Aba AUDITORIA; obrigatório antes de confirmar. Decisão nova exige baixar de novo.', sistema=PLAT),
    N('14', 'e3', 2, 3, 'Confirmar a distribuição', de=[COMEX], desc='Grava o IP e as alocações, baixa o saldo da PO e registra a auditoria.', sistema=PLAT),
    N('15', 'e3', 3, 4, 'Preencher os dados do IP', de=[COMEX], desc='Modal, incoterm, portos, agente de carga, despachante, contêiner, SI, ETD, BL e saída do porto. IP já embarcado: alteração com motivo.', sistema=PLAT),
    N('D3', 'e3', 2, 4, 'Há outro embarque do saldo da PO?', tipo='decisao', responsavel=PRE),

    N('16', 'e4', 2, 1, 'Informar a ETA confirmada e a chegada efetiva', de=[COMEX], desc='A chegada efetiva (Arrival) fecha o T4.', sistema=PLAT),
    N('17', 'e4', 3, 1, 'Calcular o status do IP pelas datas', automatico=True, desc='Entrega, BL e chegada, nesta ordem; nunca pela invoice.', sistema=PLAT),

    N('18', 'e5', 3, 1, 'Registrar a DUIMP e o canal aduaneiro', de=[POS], desc='Número e data de registro da DUIMP; canal aduaneiro.', sistema=PLAT),
    N('19', 'e5', 4, 1, 'Registrar o desembaraço e a solicitação da NF', de=[POS], desc='Data do desembaraço e data da solicitação da NF.', sistema=PLAT),
    N('20', 'e5', 4, 2, 'Registrar a entrega efetiva', de=[POS], desc='O IP vira ENTREGUE e fecha o T5.', sistema=PLAT),

    N('D4', 'e6', 4, 1, 'PO sem saldo e com todos os IPs ENTREGUES?', tipo='decisao', responsavel=PRE),
    N('21', 'e6', 2, 1, 'Encerrar a PO', de=[PRE], desc='Manual, com motivo e auditoria. A PO encerrada bloqueia edição e novas alocações.', sistema=PLAT),
    N('F', 'e6', 1, 1, 'PO entregue e encerrada', tipo='fim'),
    N('F2', 'e6', 4, 2, 'PO segue em aberto', tipo='fim'),
    N('22', 'e6', 1, 2, 'Reabrir a PO', de=[PRE], desc='Devolve a PO encerrada a ativa: edição e novas alocações voltam.', sistema=PLAT),
    N('23', 'e6', 2, 3, 'Cancelar ou excluir a PO', tipo='doc', de=[PRE], desc='Só sem alocações ativas (PO_HAS_ACTIVE_ALLOCATIONS). Pede motivo e grava auditoria.', sistema=PLAT),
    N('24', 'e6', 3, 3, 'Reativar ou restaurar a PO', tipo='doc', de=[PRE], desc='Reativa a PO cancelada ou restaura a excluída, com motivo e auditoria.', sistema=PLAT),
    N('25', 'e6', 4, 3, 'Cancelar, excluir ou reativar o IP', tipo='doc', de=[COMEX], desc='Excluir exige IP sem distribuições, documentos e POs vinculadas (IP_HAS_DEPENDENCIES).', sistema=PLAT),

    N('26', 'e7', 1, 1, 'Informar o prazo de pagamento da invoice', de=[COMEX], desc='Digitado na auditoria da invoice, junto da distribuição (etapa 3).', sistema=PLAT),
    N('27', 'e7', 2, 1, 'Registrar o frete do IP', de=[POS], desc='Moeda e valor do frete internacional.', sistema=PLAT),
    N('28', 'e7', 3, 1, 'Informar a estimativa de impostos do desembaraço', de=[POS], desc='Em reais, antes do registro da DUIMP.', sistema=PLAT),
    N('29', 'e7', 4, 1, 'Registrar os impostos pagos', de=[POS], desc='Valor pago no desembaraço, em reais (etapa 5).', sistema=PLAT),
    N('30', 'e7', 4, 2, 'Registrar multa, armazenagem e demurrage', de=[POS], desc='Em reais, quando houver.', sistema=PLAT),
]

lig = [
    dict(de='I', para='1'), dict(de='1', para='2'), dict(de='2', para='3'),
    dict(de='3', para='4'), dict(de='4', para='5'), dict(de='5', para='6'), dict(de='6', para='D1'),
    dict(de='D1', para='7', tipo='sim', rotulo='Sim'),
    dict(de='D1', para='8', tipo='nao', rotulo='Não'),
    dict(de='7', para='8'),
    dict(de='8', para='9'), dict(de='9', para='D2'),
    dict(de='D2', para='10', tipo='nao', rotulo='Não'),
    dict(de='10', para='9', tracejada=True, rotulo='Reconferir'),
    dict(de='D2', para='11', tipo='sim', rotulo='Sim'),
    dict(de='11', para='12'), dict(de='12', para='13'), dict(de='13', para='14'), dict(de='14', para='15'),
    dict(de='15', para='D3'),
    dict(de='D3', para='8', tipo='sim', rotulo='Sim', saida='l', entrada='l'),
    dict(de='D3', para='16', tipo='nao', rotulo='Não'),
    dict(de='16', para='17'), dict(de='17', para='18'),
    dict(de='18', para='19'), dict(de='19', para='20'), dict(de='20', para='D4'),
    dict(de='D4', para='21', tipo='sim', rotulo='Sim'),
    dict(de='D4', para='F2', tipo='nao', rotulo='Não'),
    dict(de='21', para='F'),
    dict(de='F', para='22', tracejada=True, rotulo='Reabrir'),
    dict(de='26', para='27'), dict(de='27', para='28'), dict(de='28', para='29'), dict(de='29', para='30'),
]

def steps_of(area):
    return [n['id'] for n in nos if area in n.get('de', []) or area in n.get('para', []) or n.get('responsavel') == area]

def meio(m):
    return [n['id'] for n in nos if m in n.get('sistema', [])]

fmt = lambda ids: ', '.join(ids)
numeric = [n for n in nos if n['id'].isdigit()]
decisions = [n for n in nos if n['tipo'] == 'decisao']

tabelas = [
    dict(titulo='Quem faz o quê', colunas=['Área', 'Tipo', 'Passos'], linhas=[
        [a, 'Interna', fmt(steps_of(a))] for a in [PRE, PCM, COMEX, POS]
    ] + [['Plataforma (passos automáticos)', 'Sistema', fmt([n['id'] for n in nos if n.get('automatico') or n['id'] == 'D2'])]]),
    dict(titulo='Sistemas e canais', colunas=['Meio', 'Tipo', 'Passos'], linhas=[
        ['Plataforma', 'Sistema', fmt(meio('Plataforma'))],
        ['Protheus (origem das planilhas)', 'Sistema', fmt(meio('Protheus'))],
    ]),
    dict(titulo='Dias por etapa e total', nota='Cenário padrão do End to End, contado da MRP concluída. A etapa 6 e os pagamentos não têm prazo no modelo.',
         colunas=['Etapa', 'Dias', 'Variação'], linhas=[
        ['1 · MRP e SC (T1)', '8', ''], ['2 · Emissão da PO (T2)', '7', ''],
        ['3 · Distribuição e embarque (T3)', '30 ou 45', 'MTS 30; Não MTS 45'],
        ['4 · Transporte (T4)', '55 ou 10', 'Marítimo 55; aéreo 10'],
        ['5 · Desembaraço e entrega (T5)', '10', ''],
        ['Total', '65 a 125', 'MTS aéreo 65; MTS marítimo 110; Não MTS marítimo 125']]),
    dict(titulo='Regras de saldo', colunas=['Regra', 'Como a plataforma trata'], linhas=[
        ['Saldo do item', 'Quantidade pedida menos as alocações ativas. O saldo sem IP aparece como AGUARDANDO PRODUÇÃO.'],
        ['PO dividida', 'Uma PO pode ter vários IPs (embarques parciais) e um IP pode atender várias POs.'],
        ['Destino da linha da invoice', 'A PO citada na linha e o mesmo código de produto; nunca o saldo de outra PO.'],
        ['Quantidade destinada', 'Pode diferir da invoice (menor, 0 ou maior até o saldo) só com confirmação e motivo por linha.'],
        ['A PO manda', 'A invoice é conferida contra a PO e nunca altera o item dela; correção de PO vem do Protheus.'],
        ['Confirmar a distribuição', 'Só habilita depois de baixar a invoice auditada das decisões atuais; a API confere de novo.'],
        ['PO entregue', 'Sem saldo sem IP e com todos os IPs ENTREGUES; só então a PO é encerrada, manualmente.']]),
]

flow = dict(
    logo='assets/logo_oficial.webp',
    titulo=['Ciclo da PO e do IP na plataforma', 'Da MRP à entrega, com o controle de saldo'],
    revisao='REV_00',
    kpis=[dict(v=str(len(numeric)), r='passos'), dict(v=str(len(decisions)), r='decisões'),
          dict(v='4', r='áreas internas'), dict(v='2', r='sistemas'),
          dict(v='65 a 125 dias', r='prazo total, T1 a T5')],
    rotuloMapa='Mapa das etapas', rotuloFluxo='Fluxo', rotuloConclusao='Conclusão',
    etapas=etapas, nos=nos, ligacoes=lig, tabelas=tabelas,
    atencao=[
        'A SC reprovada não é registrada na plataforma: ela só entra depois de aprovada.',
        'A PO é a referência: a invoice é conferida contra ela e nunca altera o item da PO.',
        'A quantidade destinada nunca passa do saldo da PO; diferença em relação à invoice pede confirmação e motivo por linha.',
        'O status do IP vem das datas (entrega, BL e chegada), nunca da invoice.',
        'O saldo que não será embarcado fica em aberto na PO (aguardando produção); não há passo de baixa.',
        'O encerramento da PO é manual, com motivo e auditoria. Cancelar ou excluir a PO exige não ter alocações ativas.',
    ],
    confirmar=[
        'Em qual tela o Analista de Pré Embarque informa a conclusão da MRP (campo do item da PO).',
        'Quem encerra a PO na prática e se há rotina de revisão.',
        'Pagamento ao fornecedor, aprovações financeiras e remessa: quem, quando e em qual sistema (a plataforma não os registra).',
        'Prazo de pagamento da invoice: condições e quem o confere.',
        'Quando o Analista do Pós-embarque digita multa, armazenagem e demurrage (a base de despesas ainda não existe).',
        'Quem informa o frete e a estimativa de impostos (assumido: Analista do Pós-embarque).',
    ],
    fonte='Fonte: telas e rotas da plataforma (Pré embarque, Pós embarque, Auditoria de invoice, Solicitações de Compra), modelo do End to End e docs/PLANO_INVOICE_DISTRIBUICAO_POS.md.',
)

js = json.dumps(flow, ensure_ascii=False, indent=2)
html = f'''<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Fluxo – ciclo da PO e do IP</title>
<link rel="stylesheet" href="assets/flow.css">
</head>
<body>
<div id="app"></div>
<script>
window.FLOW = {js};
</script>
<script src="assets/flow.pt-BR.js"></script>
</body>
</html>
'''
out = pathlib.Path(sys.argv[1])
(out / 'fluxo.pt-BR.html').write_text(html, encoding='utf-8', newline='\n')
print(len(numeric), 'passos', len(decisions), 'decisões')
```

- [ ] **Step 2: Gerar o HTML**

Run: `PYTHONUTF8=1 python /tmp/fluxo-build/build_ptbr.py apps/web/public/fluxos`
Expected: `30 passos 4 decisões`.

- [ ] **Step 3: Conferir o layout com a skill**

Run: `PYTHONUTF8=1 python ~/.claude/skills/eletra-fluxos/scripts/render.py check apps/web/public/fluxos/fluxo.pt-BR.html /tmp/fluxo-build/pt-BR.png`
Expected: `Layout OK: sem sobreposição de blocos, rótulos ou ligações.`
Se aparecer "cruza N bloco(s)": mude `col`/`linha` do nó ou use `rota` na ligação (ver `references/modelo-de-dados.md` da skill), regenere e repita. Ligações entre faixas entram pelas colunas 2 ou 3.

- [ ] **Step 4: Olhar a imagem**

Abra `/tmp/fluxo-build/pt-BR.png` (Read) e confira: início "MRP concluída" na faixa 1; o laço "Sim" do losango "Há outro embarque do saldo da PO?" volta ao passo 8; as quatro decisões têm "Sim" e "Não" legíveis; as tabelas de conclusão aparecem; nada cortado.

- [ ] **Step 5: Confirmar os nomes de prazo usados no teste**

Run (em `apps/web`): `node --experimental-strip-types -e "import('./lib/e2e-flow.ts').then(m => console.log(Object.keys(m.DEFAULT_E2E_FLOW_CONFIG).join(',')))"`
Expected: `horizonte,sc,po,prodMts,prodNaoMts,maritimo,aereo,desembaraco,intervaloMs`. O teste `flowchart.test.mjs` só carrega depois da Task 5 (precisa de `lib/flowcharts.ts` e dos HTMLs en e zh-CN); o conteúdo pt-BR é conferido por ele na Task 5.

- [ ] **Step 6: Commit**

```bash
git add apps/web/public/fluxos/fluxo.pt-BR.html
git commit -m "feat(web): lifecycle flowchart in Portuguese, from the MRP to the delivered PO

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Versões en e zh-CN

**Files:**
- Create (fora do repositório): `/tmp/fluxo-build/translate_fluxo.py`, `/tmp/fluxo-build/en.json`, `/tmp/fluxo-build/zh-CN.json`
- Create: `apps/web/public/fluxos/fluxo.en.html`, `apps/web/public/fluxos/fluxo.zh-CN.html`

- [ ] **Step 1: Criar o tradutor** (`/tmp/fluxo-build/translate_fluxo.py`). Ele troca só os textos do `window.FLOW` (nunca ids, tipos nem posições) e recusa strings sem tradução.

```python
import json, pathlib, re, sys

PT_HTML = pathlib.Path(sys.argv[1])       # fluxo.pt-BR.html
LOCALE = sys.argv[2]                       # en | zh-CN
MAPPING = json.loads(pathlib.Path(sys.argv[3]).read_text(encoding='utf-8'))   # {"texto em português": "tradução"}
OUT = pathlib.Path(sys.argv[4])

html = PT_HTML.read_text(encoding='utf-8')
match = re.search(r'window\.FLOW = (\{.*\});\n</script>', html, re.S)
flow = json.loads(match.group(1))

missing = []

def tr(text):
    # sem letra minúscula (ids, siglas, números): nada a traduzir
    if not re.search(r'[a-zà-ÿ]', text):
        return text
    if text in MAPPING:
        return MAPPING[text]
    missing.append(text)
    return text

def tr_list(items):
    return [tr(x) for x in items]

def tr_area(area):
    return tr(area) if isinstance(area, str) else dict(area, n=tr(area['n']))

flow['titulo'] = tr_list(flow['titulo'])
for key in ('rotuloMapa', 'rotuloFluxo', 'rotuloConclusao', 'fonte'):
    flow[key] = tr(flow[key])
for kpi in flow['kpis']:
    kpi['r'] = tr(kpi['r'])
    kpi['v'] = tr(kpi['v'])
for stage in flow['etapas']:
    for key in ('nome', 'subtitulo', 'prazo'):
        if key in stage:
            stage[key] = tr(stage[key])
    if 'selos' in stage:
        stage['selos'] = tr_list(stage['selos'])
for node in flow['nos']:
    for key in ('titulo', 'desc', 'prazo', 'responsavel'):
        if key in node:
            node[key] = tr(node[key])
    for key in ('de', 'para'):
        if key in node:
            node[key] = [tr_area(a) for a in node[key]]
    for key in ('canal', 'sistema'):
        if key in node:
            node[key] = tr_list(node[key])
for item in flow['ligacoes']:
    if 'rotulo' in item:
        item['rotulo'] = tr(item['rotulo'])
for table in flow['tabelas']:
    table['titulo'] = tr(table['titulo'])
    if 'nota' in table:
        table['nota'] = tr(table['nota'])
    table['colunas'] = tr_list(table['colunas'])
    table['linhas'] = [[tr(cell) for cell in row] for row in table['linhas']]
for key in ('atencao', 'confirmar'):
    flow[key] = tr_list(flow[key])

if missing:
    print('Faltam traduções em', LOCALE, ':')
    for text in dict.fromkeys(missing):
        print(json.dumps(text, ensure_ascii=False))
    sys.exit(1)

# as colunas "Passos" das tabelas de áreas e sistemas usam os nomes de áreas e meios traduzidos nos nós
js = json.dumps(flow, ensure_ascii=False, indent=2)
title = {'en': 'Flow – PO and IP lifecycle', 'zh-CN': '流程 – PO 与 IP 生命周期'}[LOCALE]
head = html[:match.start()].replace('lang="pt-BR"', f'lang="{LOCALE}"')
head = re.sub(r'<title>.*?</title>', f'<title>{title}</title>', head)
tail = html[match.end():].replace('flow.pt-BR.js', f'flow.{LOCALE}.js')
OUT.write_text(f'{head}window.FLOW = {js};\n</script>{tail}', encoding='utf-8', newline='\n')
print('gerado', OUT)
```

- [ ] **Step 2: Listar o que falta traduzir**

Run (em `/tmp/fluxo-build/`, com `echo '{}' > en.json && echo '{}' > zh-CN.json`):
`PYTHONUTF8=1 python translate_fluxo.py "c:/eletra/ERP - Comex/apps/web/public/fluxos/fluxo.pt-BR.html" en en.json /tmp/fluxo-build/fluxo.en.html`
Expected: `Faltam traduções em en :` seguido de cada texto em português, um por linha, e saída 1.

- [ ] **Step 3: Escrever `en.json` e `zh-CN.json`** com uma entrada por texto listado (chave = texto em português exato, valor = tradução). Regras:
  - Siglas e nomes que ficam sem tradução, segundo `references/idiomas-e-pdf.md` da skill: TOTVS, Protheus, SC, PO, IP, DUIMP, MTS, BL, NCM, PKL, INV, DATABASE, AUDITORIA (nome da aba), CNY, SI, ETD, ETA, NF, Comex, MRP. Devem aparecer iguais nas traduções.
  - Glossário da skill: Etapa → Stage / 阶段; Despachante → Customs broker / 报关行; Desembaraço → Customs clearance / 清关; Pós-embarque → Post-shipment / 装运后; Pré Embarque → Pre-shipment / 装运前; Prazo a definir → Deadline to be defined / 期限待定; Automático → Automatic / 自动.
  - Papéis: "Analista de Pré Embarque" → "Pre-shipment analyst" / "装运前分析师"; "Analista do Pós-embarque" → "Post-shipment analyst" / "装运后分析师"; "PCM" e "Comex" ficam; "Plataforma" → "Platform" / "平台".
  - Códigos de erro e status ficam como no sistema: `PO_HAS_ACTIVE_ALLOCATIONS`, `IP_HAS_DEPENDENCIES`, AGUARDANDO EMBARQUE, AGUARDANDO PRODUÇÃO, ENTREGUE (status em português na API; só a explicação é traduzida).
  - Chinês: ponto decimal e "N 天" para dias.
  - Textos que contêm números de prazo (`8 dias`, `Não MTS 45 dias`, `65 a 125 dias`) mantêm os mesmos números (o teste de prazos confere).

- [ ] **Step 4: Gerar as duas versões e conferir o layout**

```bash
cd /tmp/fluxo-build
PYTHONUTF8=1 python translate_fluxo.py "c:/eletra/ERP - Comex/apps/web/public/fluxos/fluxo.pt-BR.html" en en.json "c:/eletra/ERP - Comex/apps/web/public/fluxos/fluxo.en.html"
PYTHONUTF8=1 python translate_fluxo.py "c:/eletra/ERP - Comex/apps/web/public/fluxos/fluxo.pt-BR.html" zh-CN zh-CN.json "c:/eletra/ERP - Comex/apps/web/public/fluxos/fluxo.zh-CN.html"
cd "c:/eletra/ERP - Comex"
for l in en zh-CN; do PYTHONUTF8=1 python ~/.claude/skills/eletra-fluxos/scripts/render.py check apps/web/public/fluxos/fluxo.$l.html /tmp/fluxo-build/$l.png; done
```
Expected: `Layout OK` nas duas. Texto traduzido muda a largura: se houver "cruza" ou "Rótulo sobrepõe", encurte a tradução (de preferência) e regenere. Só mexa em `col`/`linha` se for impossível encurtar, e nesse caso repita a mesma mudança nos três HTMLs (e no gerador pt-BR).
Abra `en.png` e `zh-CN.png` (Read) e confira que o texto chinês usa a fonte de reserva (Noto Sans CJK SC) sem quadrados.

- [ ] **Step 5: Commit**

```bash
git add apps/web/public/fluxos/fluxo.en.html apps/web/public/fluxos/fluxo.zh-CN.html
git commit -m "feat(web): lifecycle flowchart in English and Simplified Chinese

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Rota `/fluxos`, menu, estilo e textos nos três idiomas

**Files:**
- Create: `apps/web/lib/flowcharts.ts`, `apps/web/components/FlowchartView.tsx`, `apps/web/app/fluxos/page.tsx`, `apps/web/app/styles/features/flowchart.css`
- Modify: `apps/web/app/layout.tsx`, `apps/web/lib/sidebar-menu.ts`, `apps/web/components/SidebarIcon.tsx`, `apps/web/lib/i18n/pt-BR.ts`, `en.ts`, `zh-CN.ts`, `apps/web/test/sidebar-menu.test.mjs`

- [ ] **Step 1: Endereços por idioma**

`apps/web/lib/flowcharts.ts`:

```ts
import type { Locale } from "./i18n/locales";

/** Files of the lifecycle flowchart, one page and one PDF per language (public/fluxos/). */
export function flowchartFiles(locale: Locale) {
  return { html: `/fluxos/fluxo.${locale}.html`, pdf: `/fluxos/fluxo.${locale}.pdf` };
}
```

- [ ] **Step 2: Tela**

`apps/web/components/FlowchartView.tsx`:

```tsx
"use client";

import { flowchartFiles } from "../lib/flowcharts";
import { useI18n } from "./I18nProvider";
import PageHeader from "./PageHeader";

/** The flowchart of the PO and IP lifecycle (public/fluxos/), in the language of the platform. */
export default function FlowchartView() {
  const { m, locale } = useI18n();
  const t = m.flowchart;
  const files = flowchartFiles(locale);
  return <main className="shell">
    <PageHeader title={t.title} actions={<a className="button secondary" href={files.pdf} download>{t.download}</a>}>
      <p>{t.lead}</p>
    </PageHeader>
    <iframe className="flowchart-frame" src={files.html} title={t.frameTitle} />
  </main>;
}
```

`apps/web/app/fluxos/page.tsx`:

```tsx
import FlowchartView from "../../components/FlowchartView";

export default function FlowchartPage() {
  return <FlowchartView />;
}
```

- [ ] **Step 3: Estilo** (só tokens). `apps/web/app/styles/features/flowchart.css`:

```css
/* Flowchart page (/fluxos): the page of the flow is a standalone document with its own white background and identity. */
.flowchart-frame {
  background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-md);
  display: block; height: 78vh; min-height: 480px; width: 100%;
}
```
Em `apps/web/app/layout.tsx`, depois de `import "./styles/features/onboarding.css";`, acrescente `import "./styles/features/flowchart.css";`.

- [ ] **Step 4: Menu e ícone**

Em `apps/web/lib/sidebar-menu.ts`:
- `SidebarIconName`: acrescente `"flow"` (`... | "users" | "events" | "flow"`).
- `startItems`: acrescente depois do item `onboarding`:

```ts
  { label: "flowchart", href: "/fluxos", icon: "flow" },
```
Em `apps/web/components/SidebarIcon.tsx`, no objeto `icons`, depois de `events:`:

```tsx
  flow: <><rect x="3" y="4" width="6" height="5" rx="1" /><rect x="15" y="4" width="6" height="5" rx="1" /><rect x="9" y="15" width="6" height="5" rx="1" /><path d="M9 6.5h6M6 9v3a1 1 0 0 0 1 1h3M18 9v3a1 1 0 0 1-1 1h-3M12 13v2" /></>,
```

- [ ] **Step 5: Textos nos três dicionários**

Em `apps/web/lib/i18n/pt-BR.ts`: em `sidebar.items`, depois de `onboarding: "Primeiros passos",` acrescente `flowchart: "Fluxograma",`; e, antes de `legacyQueue: {`, acrescente o bloco:

```ts
  flowchart: {
    title: "Fluxograma do ciclo da PO e do IP",
    lead: "Da MRP à entrega: o que é registrado na plataforma em cada etapa, com o controle de saldo da PO e das invoices.",
    download: "Baixar PDF",
    frameTitle: "Fluxograma do ciclo da PO e do IP",
  },
```
Em `en.ts`: `flowchart: "Flowchart",` depois de `onboarding: "Getting started",` e o bloco:

```ts
  flowchart: {
    title: "PO and IP lifecycle flowchart",
    lead: "From the MRP to the delivery: what is recorded on the platform at each stage, with the balance control of the PO and the invoices.",
    download: "Download PDF",
    frameTitle: "PO and IP lifecycle flowchart",
  },
```
Em `zh-CN.ts`: `flowchart: "流程图",` depois de `onboarding: "入门指南",` e o bloco:

```ts
  flowchart: {
    title: "PO 与 IP 生命周期流程图",
    lead: "从 MRP 到交付：每个阶段在平台中登记的内容，以及 PO 和发票的余量控制。",
    download: "下载 PDF",
    frameTitle: "PO 与 IP 生命周期流程图",
  },
```

- [ ] **Step 6: Atualizar as duas listas do teste de menu** (`apps/web/test/sidebar-menu.test.mjs`; o menu ganhou um item por decisão do usuário)

Troque:

```js
    ["start", ["indicators", "onboarding"]],
```
por:
```js
    ["start", ["indicators", "onboarding", "flowchart"]],
```
e troque:
```js
  assert.deepEqual(start.items.map(item => [item.label, item.href]), [["indicators", "/reports/pre"], ["onboarding", "/onboarding"]]);
```
por:
```js
  assert.deepEqual(start.items.map(item => [item.label, item.href]), [["indicators", "/reports/pre"], ["onboarding", "/onboarding"], ["flowchart", "/fluxos"]]);
```

- [ ] **Step 7: Rodar os testes novos e os de menu**

Run (em `apps/web`): `node --experimental-strip-types --test test/flowchart.test.mjs test/sidebar-menu.test.mjs test/onboarding.test.mjs`
Expected: PASS. Se algum teste de `flowchart.test.mjs` falhar por conteúdo (prazo, tabela, laço), corrija o HTML (nos três idiomas, e no gerador pt-BR), nunca o teste.

- [ ] **Step 8: Commit**

```bash
git add apps/web/lib/flowcharts.ts apps/web/components/FlowchartView.tsx apps/web/app/fluxos/page.tsx apps/web/app/styles/features/flowchart.css apps/web/app/layout.tsx apps/web/lib/sidebar-menu.ts apps/web/components/SidebarIcon.tsx apps/web/lib/i18n/pt-BR.ts apps/web/lib/i18n/en.ts apps/web/lib/i18n/zh-CN.ts apps/web/test/sidebar-menu.test.mjs
git commit -m "feat(web): /fluxos page with the lifecycle flowchart and its menu item

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Verificação completa (testes, lint, tipos, build)

- [ ] **Step 1: Suíte inteira do web**

Run (em `apps/web`): `npm test`
Expected: todos passam, inclusive `i18n-coverage`, `layout-consistency`, `tooltip` e `sidebar-menu`. Se `layout-consistency` reclamar da classe `flowchart-frame` ou de cor literal, ajuste o CSS (só `var(--…)`, sem `!important`, sem fonte ou raio literais).

- [ ] **Step 2: Lint e tipos**

Run: `npm run lint` e `npx tsc --noEmit`
Expected: sem erros. Corrija a causa; não desative regras.

- [ ] **Step 3: Build**

Run: `npm run build`
Expected: build concluído com a rota `/fluxos` listada. Confirme que o `next.config.ts` não define cabeçalhos que bloqueiem `iframe` (não define: não há `X-Frame-Options`).

- [ ] **Step 4: Abrir a tela de verdade** (skill `run`)

Suba `npm run dev` em `apps/web`, abra `/fluxos` e confira: item "Fluxograma" no topo do menu, iframe carregando o fluxo, botão "Baixar PDF" presente, troca de idioma (PT/EN/中文) trocando o fluxo. Sem sessão a tela pode redirecionar ao login: use a sessão do HML conforme `deploy/hostinger/README.md` ou valide no Preview (Task 7). O PDF ainda não existe: o botão só funciona na Task 8.

- [ ] **Step 5: Revisar o diff como se fosse de outra pessoa**

Run: `git diff production/homologacao --stat` e `git diff production/homologacao -- apps/web/lib apps/web/components apps/web/app`
Confirme: nenhum arquivo fora da tabela de estrutura, sem `console.log`, sem texto em português solto em `.tsx`.

---

### Task 7: Publicar na `homologacao` e validar o Preview

- [ ] **Step 1: Estado do repositório**

Run: `git status --short --branch`
Expected: branch `homologacao`, com `next-env.d.ts` e `eletra-fluxos.skill` fora do que vai ser enviado.

- [ ] **Step 2: Atualizar sem sobrescrever**

Run: `git fetch production homologacao && git log --oneline HEAD..production/homologacao`
Se houver commits novos, `git pull --ff-only production homologacao` (com a árvore limpa de alterações da tarefa; preserve as alterações alheias). Se não puder avançar em fast-forward, pare e inspecione a divergência.

- [ ] **Step 3: Push**

Run: `git push production homologacao`

- [ ] **Step 4: Acompanhar o Preview**

Run: `npx --yes vercel@50.1.6 ls erp-comex --environment preview`
Expected: deployment da branch `homologacao`, commit enviado, status `Ready`.

- [ ] **Step 5: Validar a página e os arquivos no domínio estável**

Run:
```bash
for f in /fluxos /fluxos/fluxo.pt-BR.html /fluxos/assets/flow.css; do
  MSYS_NO_PATHCONV=1 npx --yes vercel@50.1.6 curl $f --deployment https://erp-comex-git-homologacao-eletra-comex.vercel.app -- -sL -o /dev/null -w "$f %{http_code}\n"
done
```
Expected: `200` nas três. Confirme no navegador (domínio estável, com a autenticação da Vercel) que o iframe mostra o fluxo e que a troca de idioma funciona. Esta tarefa não muda API: não há nada a validar na VPS.

---

### Task 8: PDFs (somente depois que você disser que o fluxo está fechado)

**Files:**
- Create: `apps/web/public/fluxos/fluxo.pt-BR.pdf`, `fluxo.en.pdf`, `fluxo.zh-CN.pdf`
- Modify: `apps/web/test/flowchart.test.mjs`

- [ ] **Step 1: Esperar o aceite.** A skill só gera o PDF final quando o usuário diz que o fluxo está fechado. Revise o conteúdo com ele (Tasks 3 e 4) antes de seguir.

- [ ] **Step 2: Teste que falha**

Acrescente ao fim de `apps/web/test/flowchart.test.mjs`:

```js
test("each language has its PDF, a single continuous page", async () => {
  for (const locale of locales) {
    const url = new URL(flowchartFiles(locale).pdf.replace("/fluxos/", ""), root);
    assert.ok(await exists(url), locale);
    const bytes = await readFile(url);
    assert.equal(bytes.subarray(0, 5).toString("latin1"), "%PDF-", locale);
    assert.equal((bytes.toString("latin1").match(/\/Type\s*\/Page[^s]/gu) ?? []).length, 1, `${locale}: one page`);
  }
});
```
Run: `node --experimental-strip-types --test test/flowchart.test.mjs`
Expected: FAIL (PDF ausente).

- [ ] **Step 3: Gerar os três PDFs**

```bash
cd "c:/eletra/ERP - Comex"
for l in pt-BR en zh-CN; do
  PYTHONUTF8=1 python ~/.claude/skills/eletra-fluxos/scripts/render.py pdf apps/web/public/fluxos/fluxo.$l.html apps/web/public/fluxos/fluxo.$l.pdf
done
```
Expected: `PDF gerado: ... (altura ...px, escala 1.00)` três vezes e nenhuma linha "ATENÇÃO – problemas de layout". Abra um PDF e confira que é uma página contínua com a logo no topo.

- [ ] **Step 4: Rodar o teste**

Run: `node --experimental-strip-types --test test/flowchart.test.mjs`
Expected: PASS. Se a contagem de páginas der 0 porque o PDF guarda os objetos em fluxos comprimidos, troque essa verificação por `/\/Count 1\b/` (a árvore de páginas do PDF declara uma página); não relaxe nada além disso.

- [ ] **Step 5: Commit e publicação** (repita Task 7, passos 2 a 5, incluindo `curl` de `/fluxos/fluxo.pt-BR.pdf`)

```bash
git add apps/web/public/fluxos/*.pdf apps/web/test/flowchart.test.mjs
git commit -m "feat(web): PDFs of the lifecycle flowchart in the three languages

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Documentação do projeto

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1: Acrescentar a seção** (antes de "## Guia de primeiros passos (onboarding)" ou depois dela):

```markdown
## Fluxograma do ciclo da PO e do IP (`/fluxos`)

- A rota `/fluxos` ("Fluxograma", no topo do menu) mostra num `iframe` o fluxo da MRP à entrega, gerado no padrão da skill `eletra-fluxos` e guardado em `apps/web/public/fluxos/` (um HTML e um PDF por idioma, `assets/` compartilhado). Especificação e decisões em `docs/superpowers/specs/2026-12-17-fluxograma-ciclo-po-ip-design.md`.
- O conteúdo é o objeto `window.FLOW` de cada `fluxo.<idioma>.html`; o pt-BR é a fonte e en e zh-CN seguem os mesmos ids, ligações e números. Só entram passos em que a plataforma atua; papéis e permissões não aparecem. Mudou uma regra da PO, do IP, da invoice ou do saldo: atualize os três HTMLs e refaça os PDFs, confira com `render.py check` (da skill, com `PYTHONUTF8=1` no Windows) e rode `test/flowchart.test.mjs`, que compara estrutura, prazos (contra `lib/e2e-flow.ts`), laço do saldo e arquivos.
- A tela não usa `Tooltip`, tokens nem i18n dentro do `iframe`: o fluxo é um documento próprio, de fundo branco, para ir ao PDF. Só os textos em volta (título, botão, menu) vêm dos dicionários. O `iframe` e os PDFs são arquivos estáticos: não passam pela autenticação do app.
```

- [ ] **Step 2: Commit e publicação**

```bash
git add AGENTS.md
git commit -m "docs: rules of the lifecycle flowchart section

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
git push production homologacao
```

---

## Autorrevisão contra a especificação

| Requisito da especificação | Onde |
|---|---|
| Rota `/fluxos`, menu, iframe, botão de PDF, textos nos três dicionários | Task 5 |
| Conteúdo: faixas 1 a 6, laço do saldo (D3 → passo 8), encerramento só por D4 "Sim", pagamentos em faixa paralela | Task 3 (gerador) e Task 1 (testes) |
| Início na MRP, sem decisão "SC aprovada?" | Task 1 (teste "starts at the MRP"), Task 3 |
| Prazos do End to End, total 65 a 125 dias | Task 1 (teste de prazos), Task 3 |
| Áreas e papéis sem nomes de pessoas, sem permissões | Task 3 (só áreas), Task 9 (regra) |
| Conclusão: indicadores, tabelas, atenção, "A confirmar" | Task 3 |
| Três idiomas e três PDFs | Tasks 4 e 8 |
| `render.py check` sem problemas | Tasks 3 e 4 |
| Testes, lint, tipos, build, Preview | Tasks 6 e 7 |
| Sem mudança de API, banco, migrations | Nenhuma task toca `apps/api` |

Pontos que dependem de decisão humana durante a execução: a revisão do conteúdo com o usuário (Task 8, passo 1) e a confirmação de que o conteúdo da faixa 3 descreve o que a tela de IP faz hoje (passos 8 a 15 foram extraídos de `docs/PLANO_INVOICE_DISTRIBUICAO_POS.md`, `docs/PLANO_INVOICE_IP_AUDITORIA_DISTRIBUICAO.md` e do `AGENTS.md`; antes de publicar, abra a tela "Pós embarque · IPs > Novo IP" no HML e confira cada passo).
