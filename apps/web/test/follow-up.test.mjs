import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { activeColumnFilters, hasColumnFilter, readColumnFilters, selectedOption, toggleColumnValue,
  withColumnFilter } from "../lib/column-filters.ts";
import { FOLLOW_UP_FIELDS, FOLLOW_UP_PAGE_SIZE, followUpFilterCount, followUpOptionsQuery, followUpRowsQuery, followUpUrlQuery,
  nextFollowUpSort, readFollowUpView, withFieldDate, withFieldText, withFieldValues,
  readFollowUpRequested, withLegacyImporter } from "../lib/follow-up.ts";

const source = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("column filters keep the chosen and the excluded values", () => {
  // Unticking with every value ticked excludes that value; ticking it again brings it back.
  const excluded = toggleColumnValue({}, "P-1", false);
  assert.deepEqual(excluded, { values: ["P-1"], exclude: true });
  assert.equal(selectedOption(excluded, "P-1"), false);
  assert.equal(selectedOption(excluded, "P-2"), true);
  assert.deepEqual(toggleColumnValue(excluded, "P-1", true), { values: [], exclude: true });
  // After "unselect all", ticking chooses.
  const chosen = toggleColumnValue({ values: [], exclude: false }, "P-2", true);
  assert.deepEqual(chosen, { values: ["P-2"], exclude: false });
  assert.equal(selectedOption(chosen, "P-1"), false);
  assert.deepEqual(toggleColumnValue(chosen, "P-2", false), { values: [], exclude: false });
  // A filter without text nor values is no filter.
  assert.equal(hasColumnFilter({ text: "  " }), false);
  assert.equal(hasColumnFilter({ values: [] }), true);
  assert.deepEqual(withColumnFilter({ T: { text: "x" } }, "T", { text: "" }), {});
  assert.deepEqual(activeColumnFilters({ T: { text: " " }, U: { text: "cab" } }), { U: { text: "cab" } });
  // The address keeps older text filters and drops broken ones.
  assert.deepEqual(readColumnFilters(JSON.stringify({ T: "abc", U: { values: ["a"], exclude: true }, V: 3 })),
    { T: { text: "abc" }, U: { values: ["a"], exclude: true } });
  assert.deepEqual(readColumnFilters("{"), {});
});

test("the Follow Up queries carry the view the API reads", () => {
  const view = { sheet: "post", search: " IPH ", filters: { F: { values: ["ELETRA MATRIZ"] }, B: { values: ["IPH034A/2026"] } },
    sort: { column: "Q", direction: "desc" }, page: 3 };
  assert.deepEqual(Object.fromEntries(followUpRowsQuery(view)), { sheet: "post", search: "IPH",
    filters: JSON.stringify(view.filters), sortColumn: "Q", sortDirection: "desc", page: "3", pageSize: String(FOLLOW_UP_PAGE_SIZE) });
  const empty = { sheet: "pre", search: "", filters: {}, sort: null, page: 1 };
  assert.deepEqual(Object.fromEntries(followUpRowsQuery(empty)), { sheet: "pre", page: "1", pageSize: String(FOLLOW_UP_PAGE_SIZE) });
  // The address falls back to the first page of the Pre sheet.
  assert.deepEqual(readFollowUpView(new URLSearchParams("sheet=all&page=-2&sortColumn=W&sortDirection=up"), {}), empty);
  assert.deepEqual(readFollowUpView(new URLSearchParams("sheet=post&page=2&sortColumn=Q&sortDirection=asc"), {}),
    { sheet: "post", search: "", filters: {}, sort: { column: "Q", direction: "asc" }, page: 2 });
  // A link made when the importer was a field of its own becomes the filter of the Importer column, unless it has one.
  assert.deepEqual(withLegacyImporter(new URLSearchParams("importer=ELETRA+FOR"), { T: { text: "a" } }),
    { T: { text: "a" }, F: { values: ["ELETRA FOR"], exclude: false } });
  assert.deepEqual(withLegacyImporter(new URLSearchParams("importer=ELETRA+FOR"), { F: { values: ["ELETRA MATRIZ"] } }),
    { F: { values: ["ELETRA MATRIZ"] } });
  assert.deepEqual(withLegacyImporter(new URLSearchParams("sheet=pre"), {}), {});
});

test("the table is read only when the address brings a view: filters, search, sort or page", () => {
  for (const query of ["", "sheet=post", "sheet=pre&importer=", "periods=%7B%7D"]) {
    assert.equal(readFollowUpRequested(new URLSearchParams(query)), false, query);
  }
  for (const query of ["filters=%7B%7D", "search=x", "sortColumn=W&sortDirection=asc", "page=1", "sheet=post&page=2", "importer=ELETRA+FOR"]) {
    assert.equal(readFollowUpRequested(new URLSearchParams(query)), true, query);
  }
});

test("the Follow Up is an Operation screen with a filter block and no column filter menu", async () => {
  const [sidebar, page, filters, audit, layout, styles] = await Promise.all([source("lib/sidebar-menu.ts"),
    source("app/follow-up/page.tsx"), source("components/FollowUpFilters.tsx"), source("app/source-audit/page.tsx"),
    source("app/layout.tsx"), source("app/styles/features/follow-up.css")]);
  assert.match(sidebar, /const operationItems[\s\S]*?\{ label: "followUp", href: "\/follow-up", icon: "followUp" \}[\s\S]*?\n\];/u);
  // The filter menu of the column headers stays in the source audit; the Follow Up has the block instead.
  assert.match(audit, /<ColumnFilterPopover key=\{activeColumn\}/u);
  assert.doesNotMatch(page, /ColumnFilterPopover|source-grid-filters|source-filter-trigger|column-values/u);
  assert.match(page, /<FollowUpFilters/u);
  assert.match(filters, /<E2eCollapsible/u);
  assert.match(filters, /<MultiSelectFilter/u);
  // The dates are the fixed period and the tree of the dates, with no shortcuts nor relative period (docs/PLANO_FILTRO_DATA_HIERARQUICO.md).
  assert.match(filters, /<DateTreeFilter/u);
  assert.doesNotMatch(filters, /DateRangeFilter|dateRangePresets|resolveDateRange/u);
  assert.doesNotMatch(page, /periods|resolveDateRange|formatRelativeSpec|readFollowUpPeriods/u);
  // Every request calculates all rows: the screen waits for the clicks to stop.
  assert.match(page, /useDebouncedValue\(ready && requested \? followUpRowsQuery/u);
  // The table is only read after the first filter: until then the screen says so and asks for no rows.
  assert.match(page, /!requested && <div className="notice"[^>]*>[\s\S]*?t\.notRequested/u);
  assert.match(page, /requested && loading/u);
  assert.match(page, /\/api\/v1\/follow-up\/rows\?/u);
  assert.match(page, /\/api\/v1\/follow-up\/filter-options\?/u);
  // The sort moved to the column titles.
  assert.match(page, /aria-sort=/u);
  assert.match(page, /nextFollowUpSort\(/u);
  assert.match(layout, /import "\.\/styles\/features\/follow-up\.css";/u);
  assert.match(styles, /\.follow-up-sort\b/u);
});

test("the filter block has the fields of each sheet, in order", () => {
  const summary = sheet => FOLLOW_UP_FIELDS[sheet].map(field => [field.id, field.kind, field.column]);
  assert.deepEqual(summary("pre"), [
    ["importer", "list", "F"], ["po", "list", "N"], ["ip", "list", "AB"], ["invoice", "list", "AL"], ["productCode", "text", "T"],
    ["demand", "list", "G"], ["priority", "list", "C"], ["purpose", "list", "K"], ["supplier", "list", "R"],
    ["mode", "list", "AD"], ["broker", "list", "AF"], ["group", "list", "BE"],
    ["eta", "period", "AJ"], ["etd", "period", "AI"], ["blDate", "period", "AN"], ["scApprovalDate", "period", "J"],
    ["poDate", "period", "O"], ["poApprovalDate", "period", "P"], ["poSentDate", "period", "Q"], ["arrival", "period", "AO"],
    ["deliveryDate", "period", "AX"],
  ]);
  // The Post sheet only has the fields of the IP.
  assert.deepEqual(summary("post"), [
    ["importer", "list", "F"], ["ip", "list", "B"], ["invoice", "list", "H"], ["priority", "list", "C"], ["supplier", "list", "G"], ["mode", "list", "K"],
    ["broker", "list", "O"], ["eta", "period", "S"], ["etd", "period", "Q"], ["blDate", "period", "U"], ["arrival", "period", "AC"],
    ["deliveryDate", "period", "AN"],
  ]);
  // One request brings the options of every list of the sheet.
  assert.deepEqual(Object.fromEntries(followUpOptionsQuery("pre")), { sheet: "pre",
    columns: "F,N,AB,AL,G,C,K,R,AD,AF,BE,AJ,AI,AN,J,O,P,Q,AO,AX" });
  assert.deepEqual(Object.fromEntries(followUpOptionsQuery("post")), { sheet: "post", columns: "F,B,H,C,G,K,O,S,Q,U,AC,AN" });
  // The lists follow what is being edited: search and the filters of the block, never the page or the sort.
  const scoped = followUpOptionsQuery("post", { search: " x ",
    filters: { K: { values: ["SEA"], exclude: false } } });
  assert.deepEqual(Object.fromEntries(scoped), { sheet: "post", search: "x",
    filters: JSON.stringify({ K: { values: ["SEA"], exclude: false } }), columns: "F,B,H,C,G,K,O,S,Q,U,AC,AN" });
  assert.equal(scoped.has("page") || scoped.has("sortColumn"), false);
});

test("the fields write the column filters the API reads", () => {
  assert.deepEqual(withFieldText({ G: { values: ["MTS"], exclude: false } }, "N", " 0302 "),
    { G: { values: ["MTS"], exclude: false }, N: { text: "0302" } });
  assert.deepEqual(withFieldText({ N: { text: "0302" } }, "N", "  "), {});
  assert.deepEqual(withFieldValues({}, "G", ["MTS", "Pós-venda"]), { G: { values: ["MTS", "Pós-venda"], exclude: false } });
  assert.deepEqual(withFieldValues({ G: { values: ["MTS"], exclude: false } }, "G", []), {});
  assert.deepEqual(withFieldDate({}, "AJ", { from: "2026-01-01", to: "2026-01-31" }), { AJ: { from: "2026-01-01", to: "2026-01-31" } });
  assert.deepEqual(withFieldDate({}, "AJ", { from: "2026-01-01" }), { AJ: { from: "2026-01-01" } });
  assert.deepEqual(withFieldDate({}, "AJ", { to: "2026-01-31" }), { AJ: { to: "2026-01-31" } });
  assert.deepEqual(withFieldDate({ AJ: { from: "2026-01-01" }, N: { text: "1" } }, "AJ", {}), { N: { text: "1" } });
  // The items of the date tree: the chosen prefixes (even none) and the blank are a filter of their own.
  assert.deepEqual(withFieldDate({}, "AJ", { dates: ["2026-03"] }), { AJ: { dates: ["2026-03"] } });
  assert.deepEqual(withFieldDate({}, "AJ", { dates: [], blank: true }), { AJ: { dates: [], blank: true } });
  assert.deepEqual(withFieldDate({}, "AJ", { dates: [] }), { AJ: { dates: [] } });
  assert.deepEqual(withFieldDate({}, "AJ", { blank: true, from: "2026-01-01" }), { AJ: { from: "2026-01-01", blank: true } });
  assert.deepEqual(withFieldDate({ AJ: { dates: ["2026"] } }, "AJ", { to: "2026-12-31" }), { AJ: { to: "2026-12-31" } });
  const view = { sheet: "pre", search: "x", sort: null, page: 1,
    filters: { N: { text: "1" }, G: { values: ["MTS"], exclude: false }, AJ: { from: "2026-01-01" } } };
  assert.equal(followUpFilterCount(view), 4);
  assert.equal(followUpFilterCount({ ...view, search: " ", filters: {} }), 0);
});

test("the date filter of a column is kept in the address, and the relative periods of older links are ignored", () => {
  assert.equal(hasColumnFilter({ from: "2026-01-01" }), true);
  assert.equal(hasColumnFilter({ to: "2026-01-31" }), true);
  assert.equal(hasColumnFilter({ dates: [] }), true);
  assert.equal(hasColumnFilter({ blank: true }), true);
  assert.equal(hasColumnFilter({ blank: false }), false);
  assert.equal(hasColumnFilter({}), false);
  assert.deepEqual(readColumnFilters(JSON.stringify({ AJ: { from: "2026-01-01", to: "2026-01-31" }, AN: { from: "01/02/2026" } })),
    { AJ: { from: "2026-01-01", to: "2026-01-31" }, AN: {} });
  // The chosen dates are year, month or day prefixes; anything else drops the item filter.
  assert.deepEqual(readColumnFilters(JSON.stringify({ AJ: { dates: ["2026", "2026-03", "2026-03-10"], blank: true }, AN: { dates: ["26"] },
    AO: { dates: [3] }, AI: { dates: ["2026-13"] }, J: { blank: "x" } })),
  { AJ: { dates: ["2026", "2026-03", "2026-03-10"], blank: true }, AN: {}, AO: {}, AI: {}, J: {} });
  assert.deepEqual(activeColumnFilters({ AJ: { from: "2026-01-01" }, AN: {}, AO: { dates: [] }, AI: { blank: true } }),
    { AJ: { from: "2026-01-01" }, AO: { dates: [] }, AI: { blank: true } });
  assert.deepEqual(withColumnFilter({}, "AJ", { to: "2026-01-31" }), { AJ: { to: "2026-01-31" } });
  const view = { sheet: "pre", search: "", sort: null, page: 1, filters: { AJ: { from: "2026-12-01", dates: ["2026-12"], blank: true } } };
  const url = followUpUrlQuery(view);
  assert.equal(url.get("filters"), JSON.stringify(view.filters));
  assert.equal(url.has("periods"), false);
  // An address with the old relative periods reads the same view, and the filters it already carries are the ones that count.
  const old = new URLSearchParams(url);
  old.set("periods", JSON.stringify({ AJ: "month:0:0" }));
  assert.deepEqual(readFollowUpView(old, readColumnFilters(old.get("filters"))).filters, view.filters);
  assert.equal(followUpFilterCount(view), 1);
});

test("a click on a column title cycles ascending, descending and no sort", () => {
  const ascending = nextFollowUpSort(null, "W");
  assert.deepEqual(ascending, { column: "W", direction: "asc" });
  assert.deepEqual(nextFollowUpSort(ascending, "W"), { column: "W", direction: "desc" });
  assert.equal(nextFollowUpSort({ column: "W", direction: "desc" }, "W"), null);
  assert.deepEqual(nextFollowUpSort({ column: "W", direction: "desc" }, "AI"), { column: "AI", direction: "asc" });
});

test("the PO and IP cells open the PO and the IP, without a column outside the spreadsheet", async () => {
  const page = await source("app/follow-up/page.tsx");
  // Decision of the user (2026-12-02): no extra record column; the grid has only the spreadsheet columns.
  assert.doesNotMatch(page, /source-pin|follow-up-pin|t\.record/u);
  const { followUpCellLink } = await import("../lib/follow-up.ts");
  const row = { id: "l", purchaseOrderId: "po-1", processId: "ip-1", cells: {} };
  assert.equal(followUpCellLink("pre", "N", row), "/purchase-orders/po-1");
  assert.equal(followUpCellLink("pre", "AB", row), "/processes/ip-1");
  assert.equal(followUpCellLink("pre", "T", row), null);
  assert.equal(followUpCellLink("pre", "AB", { ...row, processId: null }), null, "the balance without IP has no IP to open");
  assert.equal(followUpCellLink("post", "B", row), "/processes/ip-1");
  assert.equal(followUpCellLink("post", "N", row), null);
});
