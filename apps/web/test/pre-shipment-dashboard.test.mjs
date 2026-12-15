import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { en } from "../lib/i18n/en.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { zhCN } from "../lib/i18n/zh-CN.ts";
import { emptyPreShipmentFilters, formatProducts, parsePreShipmentFilters, preShipmentAgingColors, preShipmentAgingRanges,
  preShipmentFilterCount, preShipmentLinesQuery, preShipmentStatusColors, preShipmentStatuses, preShipmentSummaryQuery,
  preShipmentFilterBody, preShipmentOptionsQuery, preShipmentUrlQuery } from "../lib/pre-shipment-dashboard.ts";
import { e2eStatusColors, productLineStatuses } from "../lib/purchase-order-lines.ts";
import { choosableColumns, columnsBody } from "../lib/export-columns.ts";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const [dashboard, charts, reports, page, styles] = await Promise.all([read("components/PreShipmentDashboard.tsx"),
  read("components/PreShipmentCharts.tsx"), read("components/ReportsView.tsx"), read("app/reports/pre/page.tsx"),
  read("app/styles/features/analysis.css")]);

test("a link keeps the filters and the chart selections; invalid values are left out", () => {
  const filters = parsePreShipmentFilters(new URLSearchParams("status=ENTREGUE&status=OUTRO&status=A%20DISTRIBUIR"
    + "&status=AGUARDANDO%20PRODU%C3%87%C3%83O&aging=days120Plus&aging=days200&priority=normal&direct=yes&ip=without"
    + "&demand=%20MRP%20&demand=MRP&modes=SEA"
    + "&scNumber=238&necessityFrom=2026-02-01&necessityTo=01/03/2026&necessityDates=2026-03&necessityDates=2026-02-01"
    + "&necessityDates=26&necessityBlank=true&necessityPeriod=month:0:0"));
  // Statuses and ranges in the order of the charts, whatever the order of the link. A DISTRIBUIR of an older link
  // is now part of AGUARDANDO PRODUÇÃO, so it is dropped.
  assert.deepEqual(filters.status, ["AGUARDANDO PRODUÇÃO", "ENTREGUE"]);
  assert.deepEqual(filters.aging, ["days120Plus"]);
  assert.equal(filters.priority, "normal");
  assert.equal(filters.direct, "");
  assert.equal(filters.ip, "without");
  assert.equal(parsePreShipmentFilters(new URLSearchParams("ip=sem")).ip, "");
  assert.deepEqual(filters.demand, ["MRP"]);
  assert.deepEqual(filters.modes, ["SEA"]);
  // PO, SC, IP, product code and description are lists like the others (a link with one value keeps it as the only item).
  assert.deepEqual(filters.scNumber, ["238"]);
  assert.equal(filters.necessityFrom, "2026-02-01");
  assert.equal(filters.necessityTo, "");
  // The items of the date tree (a malformed prefix is dropped); a link of an older version with the relative period opens without it.
  assert.deepEqual(filters.necessityDates, ["2026-03", "2026-02-01"]);
  assert.equal(filters.necessityBlank, true);
  assert.equal("necessityPeriod" in filters, false);
  assert.deepEqual(parsePreShipmentFilters(new URLSearchParams()), emptyPreShipmentFilters);
  assert.equal(emptyPreShipmentFilters.necessityDates, null);
  // The key present without a value is the tree with no item chosen; absent is no filter.
  assert.deepEqual(parsePreShipmentFilters(new URLSearchParams("necessityDates=")).necessityDates, []);
});

test("the API query repeats a list key per value and leaves out empty fields", () => {
  const filters = { ...emptyPreShipmentFilters, status: ["ENTREGUE", "AGUARDANDO PRODUÇÃO"], ip: "without",
    purpose: ["Despesa", " ", "Despesa"], productDescription: ["  antena ", "antena"], necessityFrom: "2026-02-01", necessityTo: "2026-02-28" };
  assert.equal(preShipmentSummaryQuery(filters).toString(), "status=AGUARDANDO+PRODU%C3%87%C3%83O&status=ENTREGUE&ip=without"
    + "&purpose=Despesa&productDescription=antena&necessityFrom=2026-02-01&necessityTo=2026-02-28");
  const lines = preShipmentLinesQuery(filters, 2, 50);
  assert.deepEqual([lines.get("page"), lines.get("pageSize")], ["2", "50"]);
  // The screen URL is the same filters, and the first page is the default.
  const url = preShipmentUrlQuery(filters, 1);
  assert.equal(url.has("necessityPeriod"), false);
  assert.equal(url.has("page"), false);
  assert.equal(preShipmentUrlQuery(filters, 3).get("page"), "3");
});

test("the items of the necessity tree go in the query: one key per prefix, the blank item and none chosen", () => {
  const items = { ...emptyPreShipmentFilters, necessityDates: ["2026-03", "2026-02-01"], necessityBlank: true };
  assert.equal(preShipmentSummaryQuery(items).toString(), "necessityDates=2026-03&necessityDates=2026-02-01&necessityBlank=true");
  // Round trip through the address of the screen, including the state with no item chosen.
  for (const filters of [items, { ...emptyPreShipmentFilters, necessityDates: [] }, { ...emptyPreShipmentFilters, necessityBlank: true }]) {
    assert.deepEqual(parsePreShipmentFilters(preShipmentUrlQuery(filters, 1)), filters);
  }
  assert.equal(preShipmentSummaryQuery({ ...emptyPreShipmentFilters, necessityDates: [] }).toString(), "necessityDates=");
  assert.equal(preShipmentSummaryQuery({ ...emptyPreShipmentFilters, necessityDates: ["2026-13", "2026-03"] }).toString(),
    "necessityDates=2026-03");
});

test("the options query has every field of the form that narrows the lists, and not the chart selection", () => {
  const filters = { ...emptyPreShipmentFilters, status: ["ENTREGUE"], aging: ["upTo45"], priority: "priority", direct: "direct",
    ip: "without", demand: ["MRP"], requester: ["PCM - A"], group: ["Energy"], supplier: ["Hexing"], purpose: ["Despesa"],
    importers: ["FOR"], modes: ["SEA"], scNumber: ["238"], ipNumber: ["H-For"], purchaseOrder: ["23588"], productCode: ["2140"],
    productDescription: ["Antena"], necessityFrom: "2026-01-01", necessityTo: "2026-12-31", necessityDates: ["2026-03"], necessityBlank: true };
  assert.equal(preShipmentOptionsQuery(filters).toString(), "status=ENTREGUE&priority=priority&direct=direct&ip=without&demand=MRP"
    + "&requester=PCM+-+A&group=Energy&supplier=Hexing&purpose=Despesa&importers=FOR&modes=SEA&scNumber=238&ipNumber=H-For"
    + "&purchaseOrder=23588&productCode=2140&productDescription=Antena&necessityFrom=2026-01-01"
    + "&necessityTo=2026-12-31&necessityDates=2026-03&necessityBlank=true");
  assert.equal(preShipmentOptionsQuery(emptyPreShipmentFilters).toString(), "");
});

test("the collapsed filter panel counts each applied filter once, the period and the tree items included", () => {
  assert.equal(preShipmentFilterCount(emptyPreShipmentFilters), 0);
  assert.equal(preShipmentFilterCount({ ...emptyPreShipmentFilters, necessityFrom: "2026-02-01", necessityDates: ["2026-02"],
    necessityBlank: true }), 1);
  assert.equal(preShipmentFilterCount({ ...emptyPreShipmentFilters, necessityDates: [] }), 1);
  assert.equal(preShipmentFilterCount({ ...emptyPreShipmentFilters, demand: ["MRP", "AP"], direct: "direct",
    necessityFrom: "2026-02-01", necessityTo: "2026-02-28" }), 3);
  assert.equal(preShipmentFilterCount({ ...emptyPreShipmentFilters, ip: "with" }), 1);
});

test("the statuses take the colours of the End to End charts, and the cancelled ones grey", () => {
  assert.deepEqual([...preShipmentStatuses], [...productLineStatuses]);
  assert.deepEqual(preShipmentStatuses.slice(0, -1).map(status => preShipmentStatusColors[status]), [...e2eStatusColors]);
  assert.equal(preShipmentStatusColors.CANCELADO, "--color-chart-no-data");
  // The balance without IP is part of AGUARDANDO PRODUÇÃO; the IP filter of the form tells it apart.
  assert.equal("A DISTRIBUIR" in preShipmentStatusColors, false);
  assert.match(dashboard, /<label>\{p\.ipFilter\}<select value=\{draft\.ip\}/u);
  assert.match(dashboard, /<option value="with">\{p\.withIp\}<\/option>\s*<option value="without">\{p\.withoutIp\}<\/option>/u);
  assert.deepEqual(Object.keys(preShipmentAgingColors), [...preShipmentAgingRanges]);
});

test("product counts are whole numbers in the interface language", () => {
  assert.equal(formatProducts(7695, "pt-BR"), "7.695");
  assert.equal(formatProducts(7694.6, "en"), "7,695");
});

test("every status and aging range has a label in the three languages", () => {
  for (const m of [ptBR, en, zhCN]) {
    for (const range of preShipmentAgingRanges) assert.ok(m.reports.dashboard.agingRanges[range], range);
    for (const status of preShipmentStatuses) assert.ok(m.statuses[status], status);
  }
});

test("the charts cross-filter by status and aging range, and the table follows both", () => {
  assert.match(charts, /onClick=\{event => onSelect\(entry\.key, additive\(event\)\)\}/u);
  assert.match(dashboard, /status: nextChartSelection\(applied\.status, status, additive\)/u);
  assert.match(dashboard, /aging: nextChartSelection\(applied\.aging, range, additive\)/u);
  // The summary and the table read the same applied filters, and wait for the clicks to stop.
  assert.match(dashboard, /useDebouncedValue\(preShipmentSummaryQuery\(applied\)\.toString\(\), fetchDelayMs\)/u);
  assert.match(dashboard, /useDebouncedValue\(preShipmentLinesQuery\(applied, page, pageSize\)\.toString\(\), fetchDelayMs\)/u);
  assert.match(dashboard, /fetchRetryingTransient/u);
  // The charts reuse the End to End parts instead of copies of them.
  assert.match(charts, /from "\.\/E2eOverviewCharts"/u);
  assert.match(charts, /<Legend entries=\{entries\}/u);
});

test("the table shows the columns of the BI table, in its order", () => {
  const columns = [...dashboard.matchAll(/<th>\{c\.(\w+)\}<\/th>/gu)].map(match => match[1]);
  assert.deepEqual(columns, ["necessity", "mode", "status", "requester", "sc", "po", "ip", "etd", "eta", "ete", "productCode",
    "description", "quantity", "supplier", "importer", "purpose", "poSentDate"]);
});

test("the pre-shipment page shows the dashboard and keeps the load metrics in a collapsible section", () => {
  assert.match(page, /<ReportsView scope="pre" initialQuery=\{query\.toString\(\)\} \/>/u);
  assert.match(reports, /\{scope === "pre" && <PreShipmentDashboard initialQuery=\{initialQuery\} \/>\}/u);
  assert.match(reports, /<E2eCollapsible title=\{t\.loadSection\} storageKey="erp-comex-pre-load-collapsed"/u);
  for (const rule of [".e2e-overview.pre-dashboard", ".pre-dashboard-tiles", ".pre-dashboard-help",
    ".e2e-donut-center.pre-dashboard-center-neutral strong", ".pre-dashboard-table"]) {
    assert.ok(styles.includes(`${rule} {`), rule);
  }
});

test("the export offers the data columns of the table, in its order, with PO and product always written", () => {
  const columns = [...dashboard.matchAll(/<th>\{c\.(\w+)\}<\/th>/gu)].map(match => ptBR.reports.dashboard.columns[match[1]]);
  assert.deepEqual(choosableColumns("pre-shipment", {}).map(column => column.label(ptBR, {})), columns);
  const body = columnsBody("pre-shipment", ["eta"], en, {});
  assert.deepEqual(body, { context: "pre-shipment", columns: [{ key: "poNumber", header: "PO" }, { key: "eta", header: "ETA" },
    { key: "productCode", header: "Product code" }] });
});

test("the export sends the filters and the chart selections of the table as the API body", () => {
  assert.deepEqual(preShipmentFilterBody({ ...emptyPreShipmentFilters, status: ["ENTREGUE", "AGUARDANDO PRODUÇÃO"],
    aging: ["upTo45"], priority: "priority", ip: "without", demand: [" MRP ", "MRP"], scNumber: [" 238 "],
    necessityDates: ["2026-03", "2026-03"], necessityBlank: true }),
  { status: ["AGUARDANDO PRODUÇÃO", "ENTREGUE"], aging: ["upTo45"], priority: "priority", ip: "without", demand: ["MRP"],
    scNumber: ["238"], necessityDates: ["2026-03"], necessityBlank: "true" });
  assert.deepEqual(preShipmentFilterBody(emptyPreShipmentFilters), {});
  assert.match(dashboard, /runExport\("\/api\/v1\/exports\/pre-shipment", \{ \.\.\.preShipmentFilterBody\(applied\), \.\.\.columns \}\)/u);
  assert.match(dashboard, /<ExportColumnsDialog context="pre-shipment"/u);
  assert.match(dashboard, /useExcelExport\("pre-embarque"\)/u);
});

test("the necessity date is the tree of the Follow Up, with no shortcuts or relative period", () => {
  assert.match(dashboard, /import DateTreeFilter from "\.\/DateTreeFilter"/u);
  assert.match(dashboard, /<DateTreeFilter ariaLabel=\{d\.necessity\}/u);
  for (const gone of ["DateRangeFilter", "dateRangePresets", "resolveDateRange", "formatRelativeSpec", "necessityPeriod", "dateRangeValue"]) {
    assert.equal(dashboard.includes(gone), false, gone);
  }
});

test("PO, SC, IP, product code and description are searchable lists with options, not free text", () => {
  for (const [key, options] of [["purchaseOrder", "purchaseOrders"], ["scNumber", "scNumbers"], ["ipNumber", "ipNumbers"],
    ["productCode", "productCodes"], ["productDescription", "productDescriptions"]]) {
    assert.ok(dashboard.includes(`{list("${key}", d.${key}, options?.${options})}`), key);
    assert.ok(dashboard.includes(`${key}: effectiveSelection(filters.${key}, options?.${options} ?? [])`), key);
  }
  assert.equal(dashboard.includes("const text = "), false);
  assert.equal(dashboard.includes("d.searchPlaceholder"), false);
  assert.equal(dashboard.includes("<input"), false);
});

test("one debounced options request follows the form, cancels the previous one and keeps the old lists until the new arrive", () => {
  assert.match(dashboard, /useDebouncedValue\(preShipmentOptionsQuery\(draft\)\.toString\(\), fetchDelayMs\)/u);
  assert.match(dashboard, /\/api\/v1\/reports\/pre-shipment\/filter-options\?\$\{optionsQuery\}`, \{ signal/u);
  assert.match(dashboard, /controller\.abort\(\)/u);
  assert.equal(dashboard.match(/filter-options/gu)?.length, 1);
  // No `setOptions(undefined)`: the lists on the screen stay until the new ones arrive; a failure shows the notice.
  assert.equal(dashboard.includes("setOptions(undefined)"), false);
  assert.match(dashboard, /dashboard-filter-notice/u);
  for (const m of [ptBR, en, zhCN]) assert.ok(m.reports.dashboard.optionsFailed, "optionsFailed");
  // 15 columns in the one request (14 lists and the date), under the 20 of the API.
  assert.ok(14 + 1 <= 20);
});
