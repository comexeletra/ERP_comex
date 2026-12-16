import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { en } from "../lib/i18n/en.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { zhCN } from "../lib/i18n/zh-CN.ts";
import { atLeastTone, atMostTone, changeTone, emptyPostShipmentFilters, formatAverageDays, formatChange, formatContainers,
  formatMonth, formatShareOf, parsePostShipmentFilters, postShipmentChannelColors, postShipmentChannels,
  postShipmentFilterCount, postShipmentLinesQuery, postShipmentPriorities, postShipmentStatusColors, postShipmentStatuses,
  postShipmentFilterBody, postShipmentOptionsQuery, postShipmentSlaTxtTarget, postShipmentSummaryQuery,
  postShipmentUrlQuery } from "../lib/post-shipment-dashboard.ts";
import { preShipmentStatusColors } from "../lib/pre-shipment-dashboard.ts";
import { choosableColumns, columnsBody } from "../lib/export-columns.ts";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const [dashboard, charts, reports, page, styles] = await Promise.all([read("components/PostShipmentDashboard.tsx"),
  read("components/PostShipmentCharts.tsx"), read("components/ReportsView.tsx"), read("app/reports/post/page.tsx"),
  read("app/styles/features/analysis.css")]);

test("a link keeps the filters and the chart selections; invalid values are left out", () => {
  const filters = parsePostShipmentFilters(new URLSearchParams("status=ENTREGUE&status=OUTRO&status=DESEMBARA%C3%87O"
    + "&channel=none&channel=blue&channel=green&priority=normal&priority=high&clearance=onWater&modes=%20SEA%20&modes=SEA"
    + "&ipNumber=015B/2026&ipNumber=%20061E/2025%20&ipNumber=015B/2026&dateFrom=2026-01-01&dateTo=31/01/2026&datePeriod=month:0:0&dateItems=2026-03&dateItems=2026-13&dateItems=2026-04-10"));
  // Categories in the order of the charts, whatever the order of the link.
  assert.deepEqual(filters.status, ["DESEMBARAÇO", "ENTREGUE"]);
  assert.deepEqual(filters.channel, ["green", "none"]);
  assert.deepEqual(filters.priority, ["normal"]);
  assert.deepEqual(filters.clearance, ["onWater"]);
  assert.deepEqual(filters.modes, ["SEA"]);
  assert.deepEqual(filters.ipNumber, ["015B/2026", "061E/2025"]);
  // The relative period of an older link is ignored; the items of the date tree are year, month or day prefixes.
  assert.deepEqual([filters.dateFrom, filters.dateTo, filters.dateItems], ["2026-01-01", "", ["2026-03", "2026-04-10"]]);
  assert.equal("datePeriod" in filters, false);
  assert.equal(parsePostShipmentFilters(new URLSearchParams("dateItems=")).dateItems?.length, 0);
  assert.equal(parsePostShipmentFilters(new URLSearchParams("dateFrom=2026-01-01")).dateItems, null);
  assert.deepEqual(parsePostShipmentFilters(new URLSearchParams()), emptyPostShipmentFilters);
});

test("the API query repeats a list key per value and leaves out empty fields", () => {
  const filters = { ...emptyPostShipmentFilters, status: ["ENTREGUE", "AGUARDANDO PRODUÇÃO"], importers: ["FOR", " ", "FOR"],
    ipNumber: ["  015B ", " "], dateFrom: "2026-01-01", dateTo: "2026-01-31" };
  assert.equal(postShipmentSummaryQuery(filters).toString(),
    "status=AGUARDANDO+PRODU%C3%87%C3%83O&status=ENTREGUE&importers=FOR&ipNumber=015B&dateFrom=2026-01-01&dateTo=2026-01-31");
  const lines = postShipmentLinesQuery(filters, 2, 50);
  assert.deepEqual([lines.get("page"), lines.get("pageSize")], ["2", "50"]);
  const url = postShipmentUrlQuery(filters, 1);
  assert.equal(url.has("datePeriod"), false);
  assert.equal(url.has("page"), false);
  assert.equal(postShipmentUrlQuery(filters, 3).get("page"), "3");
  assert.equal(postShipmentFilterCount(emptyPostShipmentFilters), 0);
  assert.equal(postShipmentFilterCount({ ...emptyPostShipmentFilters, modes: ["SEA", "AIR"], dateFrom: "2026-01-01",
    dateTo: "2026-01-31" }), 2);
  // The period and the items of the date tree are one filter of the form.
  assert.equal(postShipmentFilterCount({ ...emptyPostShipmentFilters, dateFrom: "2026-01-01", dateItems: ["2026-01"] }), 1);
  assert.equal(postShipmentFilterCount({ ...emptyPostShipmentFilters, dateItems: [] }), 1);
});

test("the items of the date tree go in the query as repeated keys, and none chosen is an empty key", () => {
  const some = { ...emptyPostShipmentFilters, dateItems: ["2026-03", "2026-04-10"] };
  assert.equal(postShipmentSummaryQuery(some).toString(), "dateItems=2026-03&dateItems=2026-04-10");
  assert.equal(postShipmentUrlQuery(some, 1).toString(), "dateItems=2026-03&dateItems=2026-04-10");
  assert.equal(postShipmentSummaryQuery({ ...emptyPostShipmentFilters, dateItems: [] }).toString(), "dateItems=");
  assert.equal(postShipmentSummaryQuery(emptyPostShipmentFilters).has("dateItems"), false);
  // What a link keeps is what the screen reads back, empty selection included.
  for (const dateItems of [["2026-03", "2026-04-10"], [], null]) {
    const filters = { ...emptyPostShipmentFilters, dateItems };
    assert.deepEqual(parsePostShipmentFilters(postShipmentUrlQuery(filters, 1)).dateItems, dateItems);
  }
});

test("one request asks for the options of every list and of the date, with the fields of the form only", () => {
  const filters = { ...emptyPostShipmentFilters, status: ["ENTREGUE"], priority: ["normal"], importers: ["FOR"], modes: ["SEA"],
    ipNumber: [" 015 "], dateFrom: "2026-01-01", dateItems: ["2026-03"], channel: ["green"], clearance: ["onWater"] };
  // The chart selections that are not fields of the form (channel, clearance) do not narrow the lists.
  assert.equal(postShipmentOptionsQuery(filters).toString(),
    "status=ENTREGUE&priority=normal&importers=FOR&modes=SEA&ipNumber=015&dateFrom=2026-01-01&dateItems=2026-03");
  assert.equal(postShipmentOptionsQuery(emptyPostShipmentFilters).toString(), "");
});

test("the targets colour the numbers: green within, red outside, and a falling lead time is good", () => {
  assert.deepEqual([atLeastTone(0.7, 0.7), atLeastTone(0.1757, 0.7), atLeastTone(null, 0.7)], ["good", "bad", null]);
  assert.deepEqual([atMostTone(7, 7), atMostTone(-31, 7), atMostTone(8, 7), atMostTone(null, 7)], ["good", "good", "bad", null]);
  assert.deepEqual([changeTone(-0.1789), changeTone(0.5682), changeTone(0), changeTone(null)], ["good", "bad", null, null]);
  // SLA TXT: green up to 20 days (negatives included), red above, as the BI rule; the table cell uses it.
  assert.equal(postShipmentSlaTxtTarget, 20);
  assert.deepEqual([atMostTone(-9, 20), atMostTone(20, 20), atMostTone(21, 20)], ["good", "good", "bad"]);
  assert.match(dashboard, /<DaysBadge days=\{line\.slaTxt\}/u);
});

test("the numbers follow the BI formats in the interface language", () => {
  assert.equal(formatAverageDays(17.534, "pt-BR"), "17,53");
  assert.equal(formatAverageDays(null, "pt-BR"), "—");
  assert.match(formatShareOf(39 / 222, "pt-BR"), /^17,57\s?%$/u);
  assert.match(formatChange(-0.1789, "pt-BR"), /^-17,89\s?%$/u);
  assert.match(formatChange(0.5682, "en"), /^\+56\.82%$/u);
  assert.equal(formatContainers("229.5", "pt-BR"), "229,50");
  assert.equal(formatMonth("2026-01", "en"), "Jan/2026");
});

test("the statuses take the colours of the pre-shipment charts, and every category has a label in the three languages", () => {
  for (const status of postShipmentStatuses) assert.equal(postShipmentStatusColors[status], preShipmentStatusColors[status], status);
  assert.deepEqual(Object.keys(postShipmentChannelColors), [...postShipmentChannels]);
  for (const m of [ptBR, en, zhCN]) {
    for (const status of postShipmentStatuses) assert.ok(m.statuses[status], status);
    for (const channel of postShipmentChannels) assert.ok(m.reports.postDashboard.channels[channel], channel);
    for (const priority of postShipmentPriorities) assert.ok(m.reports.postDashboard.priorities[priority], priority);
  }
});

test("the charts cross-filter by status, channel and priority, and the on water card filters the clearance", () => {
  assert.match(charts, /onClick=\{event => onSelect\(entry\.key, additive\(event\)\)\}/u);
  assert.match(dashboard, /nextChartSelection\(applied\[chart\] as string\[\], value, additive\)/u);
  assert.match(dashboard, /clearance: onWaterSelected \? \[\] : \["onWater"\]/u);
  // The summary and the table read the same applied filters, and wait for the clicks to stop.
  assert.match(dashboard, /useDebouncedValue\(postShipmentSummaryQuery\(applied\)\.toString\(\), fetchDelayMs\)/u);
  assert.match(dashboard, /useDebouncedValue\(postShipmentLinesQuery\(applied, page, pageSize\)\.toString\(\), fetchDelayMs\)/u);
  assert.match(dashboard, /fetchRetryingTransient/u);
  // The charts keep the visual style of the other dashboards: their cards, legend, tiles and tooltips.
  assert.match(charts, /from "\.\/E2eOverviewCharts"/u);
  assert.match(charts, /import \{ DashboardCard \} from "\.\/PreShipmentCharts"/u);
  assert.match(charts, /<Legend entries=\{entries\}/u);
  assert.match(charts, /e2e-status-step-tile/u);
  // The status bars show the whole name: the three waiting statuses only differ at the end.
  assert.match(charts, /<ul className="e2e-range-bars is-wide-labels">/u);
});

test("the screen shows the filters, the number cards, the table and then the charts", () => {
  const positions = ["<E2eCollapsible title={p.filtersLabel}", "<PostShipmentIndicators", 'className="card pre-dashboard-table"',
    "<PostShipmentCharts"].map(mark => dashboard.indexOf(mark));
  assert.ok(positions.every(position => position > 0), JSON.stringify(positions));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  assert.match(charts, /export function PostShipmentIndicators/u);
  assert.ok(styles.includes(".e2e-overview.post-dashboard-indicators {"));
  // The monthly charts say they keep the whole history, in the three languages.
  for (const m of [ptBR, en, zhCN]) {
    for (const key of ["monthHelp", "leadTimeHelp", "deliveredHelp"]) assert.ok(m.reports.postDashboard[key].length > 20, key);
  }
});

test("the table shows the columns of the BI table, in its order", () => {
  const columns = [...dashboard.matchAll(/<th>\{c\.(\w+)\}<\/th>/gu)].map(match => match[1]);
  assert.deepEqual(columns, ["necessity", "ip", "priority", "incoterm", "mode", "status", "duimpDate", "documentsOk", "arrival",
    "ltDoc", "etd", "eta", "ete", "delivery", "containers", "ltClearance", "clearanceType", "slaTxt"]);
  for (const m of [ptBR, en, zhCN]) for (const column of columns) assert.ok(m.reports.postDashboard.columns[column], column);
});

test("the post-shipment page shows the dashboard and keeps the load metrics in a collapsible section", () => {
  assert.match(page, /<ReportsView scope="post" initialQuery=\{query\.toString\(\)\} \/>/u);
  assert.match(reports, /\{scope === "post" && <PostShipmentDashboard initialQuery=\{initialQuery\} \/>\}/u);
  assert.match(reports, /<E2eCollapsible title=\{t\.loadSection\} storageKey="erp-comex-post-load-collapsed"/u);
  for (const rule of [".post-month-chart", ".post-month-plot", ".post-month-line",
    ".post-month-columns", ".post-month-column", ".post-month-figures", ".post-month-bar", ".post-month-label"]) {
    assert.ok(styles.includes(`${rule} {`), rule);
  }
});

test("the monthly charts draw only the target line, with its label beside the columns", () => {
  // The average is the total at the top of each card: the charts do not repeat it as a line.
  assert.doesNotMatch(charts, /average=\{/u);
  assert.match(charts, /<MonthlyColumns title=\{p\.dsaMonthTitle\} values=\{dsaMonths\}\s+target=\{summary\.targets\.dsa\}/u);
  // The label takes a column of its own on the right, so the value of the last month is never under it.
  assert.match(styles, /\.post-month-plot \{[^}]*padding-right: var\(--line-label-space\)/u);
  assert.match(styles, /\.post-month-line \{[^}]*right: var\(--line-label-space\)/u);
  assert.match(styles, /\.post-month-line > span \{[^}]*left: calc\(100% \+ /u);
  for (const m of [ptBR, en, zhCN]) {
    assert.equal(typeof m.reports.postDashboard.target, "string");
    assert.equal("average" in m.reports.postDashboard, false);
  }
});

test("the export offers the columns of the table, in its order, with the IP always written", () => {
  const columns = [...dashboard.matchAll(/<th>\{c\.(\w+)\}<\/th>/gu)].map(match => ptBR.reports.postDashboard.columns[match[1]]);
  assert.deepEqual(choosableColumns("post-shipment", {}).map(column => column.label(ptBR, {})), columns);
  assert.deepEqual(columnsBody("post-shipment", ["ltDoc"], en, {}), { context: "post-shipment",
    columns: [{ key: "ipNumber", header: "IP" }, { key: "ltDoc", header: "LT Doc" }] });
});

test("the export sends the filters and the chart selections of the table as the API body", () => {
  assert.deepEqual(postShipmentFilterBody({ ...emptyPostShipmentFilters, status: ["ENTREGUE", "DESEMBARAÇO"],
    clearance: ["onWater"], modes: [" SEA ", "SEA"], ipNumber: [" 015 "], dateItems: ["2026-03"] }),
  { status: ["DESEMBARAÇO", "ENTREGUE"], clearance: ["onWater"], modes: ["SEA"], ipNumber: ["015"], dateItems: ["2026-03"] });
  // The export keeps no item chosen as an empty list, so it writes the same IPs as the table.
  assert.deepEqual(postShipmentFilterBody({ ...emptyPostShipmentFilters, dateItems: [] }), { dateItems: [] });
  assert.deepEqual(postShipmentFilterBody(emptyPostShipmentFilters), {});
  assert.match(dashboard, /runExport\("\/api\/v1\/exports\/post-shipment", \{ \.\.\.postShipmentFilterBody\(applied\), \.\.\.columns \}\)/u);
  assert.match(dashboard, /<ExportColumnsDialog context="post-shipment"/u);
  assert.match(dashboard, /useExcelExport\("pos-embarque"\)/u);
  for (const m of [ptBR, en, zhCN]) assert.ok(m.reports.postDashboard.export);
});

test("the date is the tree of Year > Month > Day, and the lists follow the other fields with one request", () => {
  assert.match(dashboard, /import DateTreeFilter from "\.\/DateTreeFilter"/u);
  assert.match(dashboard, /<DateTreeFilter ariaLabel=\{p\.date\}/u);
  assert.doesNotMatch(dashboard, /DateRangeFilter|dateRangePresets|resolveDateRange|formatRelativeSpec|datePeriod/u);
  // The options come from the form being edited, after the clicks stop, in one request that the next one cancels.
  assert.match(dashboard, /useDebouncedValue\(postShipmentOptionsQuery\(draft\)\.toString\(\), fetchDelayMs\)/u);
  assert.match(dashboard, /apiFetch\(`\/api\/v1\/reports\/post-shipment\/filter-options\?\$\{optionsQuery\}`, \{ signal: controller\.signal \}\)/u);
  assert.equal([...dashboard.matchAll(/filter-options/gu)].length, 1);
  assert.match(dashboard, /return \(\) => controller\.abort\(\)/u);
  // Without the new lists (a failed request) the fields keep the values already chosen and say so.
  assert.match(dashboard, /optionsFailed/u);
  for (const m of [ptBR, en, zhCN]) assert.ok(m.reports.postDashboard.optionsFailed.length > 10);
});

test("the IP is a searchable list of the IPs left by the other fields, not a free text field", () => {
  assert.match(dashboard, /list\("ipNumber", p\.ipNumber, options\?\.ipNumbers\)/u);
  assert.doesNotMatch(dashboard, /<input value=\{draft\.ipNumber\}/u);
  assert.equal(dashboard.includes("p.searchPlaceholder"), false);
});
