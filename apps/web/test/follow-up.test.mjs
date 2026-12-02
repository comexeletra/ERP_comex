import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { activeColumnFilters, hasColumnFilter, readColumnFilters, selectedOption, toggleColumnValue,
  withColumnFilter } from "../lib/column-filters.ts";
import { FOLLOW_UP_PAGE_SIZE, followUpRowsQuery, followUpValuesQuery, readFollowUpView } from "../lib/follow-up.ts";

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
  const view = { sheet: "post", importer: "ELETRA MATRIZ", search: " IPH ", filters: { B: { values: ["IPH034A/2026"] } },
    sort: { column: "Q", direction: "desc" }, page: 3 };
  assert.deepEqual(Object.fromEntries(followUpRowsQuery(view)), { sheet: "post", importer: "ELETRA MATRIZ", search: "IPH",
    filters: JSON.stringify(view.filters), sortColumn: "Q", sortDirection: "desc", page: "3", pageSize: String(FOLLOW_UP_PAGE_SIZE) });
  assert.deepEqual(Object.fromEntries(followUpValuesQuery(view, "K", " sea ")), { sheet: "post", importer: "ELETRA MATRIZ",
    search: "IPH", filters: JSON.stringify(view.filters), column: "K", valueSearch: "sea" });
  const empty = { sheet: "pre", importer: "", search: "", filters: {}, sort: null, page: 1 };
  assert.deepEqual(Object.fromEntries(followUpRowsQuery(empty)), { sheet: "pre", page: "1", pageSize: String(FOLLOW_UP_PAGE_SIZE) });
  // The address falls back to the first page of the Pre sheet.
  assert.deepEqual(readFollowUpView(new URLSearchParams("sheet=all&page=-2&sortColumn=W&sortDirection=up"), {}), empty);
  assert.deepEqual(readFollowUpView(new URLSearchParams("sheet=post&page=2&sortColumn=Q&sortDirection=asc&importer=X"), {}),
    { sheet: "post", importer: "X", search: "", filters: {}, sort: { column: "Q", direction: "asc" }, page: 2 });
});

test("the Follow Up is an Operation screen with the source audit column filter", async () => {
  const [sidebar, page, audit, popover, layout] = await Promise.all([source("components/AppSidebar.tsx"),
    source("app/follow-up/page.tsx"), source("app/source-audit/page.tsx"), source("components/ColumnFilterPopover.tsx"),
    source("app/layout.tsx")]);
  assert.match(sidebar, /\{ label: "invoiceAudit", href: "\/invoices\/audit", icon: "audit" \},\s*\{ label: "followUp", href: "\/follow-up", icon: "sheet" \},\s*\] \}/u);
  // One filter menu for both grids: neither page builds its own.
  for (const grid of [page, audit]) {
    assert.match(grid, /<ColumnFilterPopover key=\{activeColumn\}/u);
    assert.doesNotMatch(grid, /createPortal|className="source-filter-popover"/u);
  }
  assert.match(popover, /className="source-filter-popover" role="dialog" aria-modal="true"/u);
  // Every request calculates all rows: the screen waits for the clicks to stop.
  assert.match(page, /useDebouncedValue\(ready \? followUpRowsQuery/u);
  assert.match(page, /\/api\/v1\/follow-up\/rows\?/u);
  assert.match(page, /\/api\/v1\/follow-up\/column-values\?/u);
  assert.match(layout, /import "\.\/styles\/features\/follow-up\.css";/u);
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
