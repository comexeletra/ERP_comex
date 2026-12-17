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
  assert.match(view, /<iframe className="flowchart-frame" src=\{files\.html\} aria-label=\{t\.frameLabel\} \/>/u);
  assert.match(view, /<a className="button secondary" href=\{files\.pdf\} download>\{t\.download\}<\/a>/u);
  assert.match(layout, /import "\.\/styles\/features\/flowchart\.css";/u);
  assert.match(styles, /\.flowchart-frame \{/u);
});
