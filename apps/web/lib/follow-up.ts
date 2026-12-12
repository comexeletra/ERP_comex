import type { ColumnFilter, ColumnFilters, ColumnSort } from "./column-filters";

/**
 * Live Follow Up (/follow-up, docs/PLANO_FOLLOW_UP_VIVO.md): the query of the grid and of the options of the filter block,
 * as the API reads them (`GET /api/v1/follow-up/rows` and `/filter-options`). `filters` holds only the columns with a
 * filter (activeColumnFilters of lib/column-filters.ts).
 */
export const FOLLOW_UP_SHEETS = ["pre", "post"] as const;
export type FollowUpSheet = typeof FOLLOW_UP_SHEETS[number];
export const FOLLOW_UP_PAGE_SIZE = 50;

/**
 * A field of the filter block: the column it filters, as a text (part of the value), a list (values chosen from the
 * options of the column, with a search inside the list, as PO, IP and Invoice) or a period (dates of a date column).
 * `id` names the label in the dictionaries.
 */
export type FollowUpFieldKind = "text" | "list" | "period";
export type FollowUpFieldId = "importer" | "po" | "ip" | "invoice" | "productCode" | "demand" | "priority" | "purpose" | "supplier" | "mode"
  | "broker" | "group" | "eta" | "etd" | "blDate" | "scApprovalDate" | "poDate" | "poApprovalDate" | "poSentDate" | "arrival"
  | "deliveryDate";
export type FollowUpField = { id: FollowUpFieldId; kind: FollowUpFieldKind; column: string };
const field = (id: FollowUpFieldId, kind: FollowUpFieldKind, column: string): FollowUpField => ({ id, kind, column });

/** The fields of each sheet in the order of the block: texts, lists and periods. The Post sheet only has the IP columns. */
export const FOLLOW_UP_FIELDS: Record<FollowUpSheet, readonly FollowUpField[]> = {
  pre: [field("importer", "list", "F"), field("po", "list", "N"), field("ip", "list", "AB"), field("invoice", "list", "AL"), field("productCode", "text", "T"),
    field("demand", "list", "G"), field("priority", "list", "C"), field("purpose", "list", "K"), field("supplier", "list", "R"),
    field("mode", "list", "AD"), field("broker", "list", "AF"), field("group", "list", "BE"),
    field("eta", "period", "AJ"), field("etd", "period", "AI"), field("blDate", "period", "AN"),
    field("scApprovalDate", "period", "J"), field("poDate", "period", "O"), field("poApprovalDate", "period", "P"),
    field("poSentDate", "period", "Q"), field("arrival", "period", "AO"), field("deliveryDate", "period", "AX")],
  post: [field("importer", "list", "F"), field("ip", "list", "B"), field("invoice", "list", "H"), field("priority", "list", "C"), field("supplier", "list", "G"),
    field("mode", "list", "K"), field("broker", "list", "O"), field("eta", "period", "S"), field("etd", "period", "Q"),
    field("blDate", "period", "U"), field("arrival", "period", "AC"), field("deliveryDate", "period", "AN")],
};

export type FollowUpView = { sheet: FollowUpSheet; search: string; filters: ColumnFilters; sort: ColumnSort;
  page: number };
export type FollowUpCellType = "text" | "date" | "number";
export type FollowUpColumn = { key: string; header: string; type: FollowUpCellType; calculated: boolean };
export type FollowUpRow = { id: string; purchaseOrderId: string | null; processId: string | null;
  cells: Record<string, string | null> };
export type FollowUpResult = { sheet: FollowUpSheet; page: number; pageSize: number; totalCount: number;
  columns: FollowUpColumn[]; items: FollowUpRow[] };

function common(view: Pick<FollowUpView, "sheet" | "search" | "filters">) {
  const params = new URLSearchParams({ sheet: view.sheet });
  if (view.search.trim()) params.set("search", view.search.trim());
  if (Object.keys(view.filters).length) params.set("filters", JSON.stringify(view.filters));
  return params;
}

export function followUpRowsQuery(view: FollowUpView): URLSearchParams {
  const params = common(view);
  if (view.sort) { params.set("sortColumn", view.sort.column); params.set("sortDirection", view.sort.direction); }
  params.set("page", String(view.page));
  params.set("pageSize", String(FOLLOW_UP_PAGE_SIZE));
  return params;
}

/**
 * The options of every list field of the sheet, in one request: `GET /api/v1/follow-up/filter-options`. Given the
 * search and the filters being edited, each list only has the values left by the other fields, as the
 * column filters of a spreadsheet do.
 */
export function followUpOptionsQuery(sheet: FollowUpSheet, scope: Pick<FollowUpView, "search" | "filters"> =
  { search: "", filters: {} }): URLSearchParams {
  const columns = FOLLOW_UP_FIELDS[sheet].filter(item => item.kind === "list").map(item => item.column);
  const params = common({ sheet, search: scope.search, filters: scope.filters });
  params.set("columns", columns.join(","));
  return params;
}
export type FollowUpOptions = { sheet: FollowUpSheet;
  columns: Record<string, { items: { value: string; rowCount: number }[]; hasMore: boolean }> };

/**
 * The query kept in the address of the screen: the one of the API plus the relative periods (column → spec such as
 * `month:0:0`), which are recalculated from today when the link is opened. The API never receives `periods`.
 */
export function followUpUrlQuery(view: FollowUpView, periods: Record<string, string>): URLSearchParams {
  const params = followUpRowsQuery(view);
  if (Object.keys(periods).length) params.set("periods", JSON.stringify(periods));
  return params;
}

/** The relative periods of the address; anything that is not a column → text map reads as none. */
export function readFollowUpPeriods(params: URLSearchParams): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(params.get("periods") ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([column, spec]) => /^[A-Z]{1,2}$/u.test(column) && typeof spec === "string"));
  } catch { return {}; }
}

// Same rule as hasColumnFilter of lib/column-filters.ts, which lib modules cannot import as a value.
const isActive = (filter: ColumnFilter) => Boolean(filter.text?.trim()) || filter.values !== undefined || Boolean(filter.from) || Boolean(filter.to);

function withFilter(filters: ColumnFilters, column: string, filter: ColumnFilter): ColumnFilters {
  const next = { ...filters };
  if (isActive(filter)) next[column] = filter; else delete next[column];
  return next;
}
/** The field filters of the block: a blank text, no values or no dates remove the filter of the column. */
export const withFieldText = (filters: ColumnFilters, column: string, text: string) =>
  withFilter(filters, column, { text: text.trim() });
export const withFieldValues = (filters: ColumnFilters, column: string, values: readonly string[]) =>
  withFilter(filters, column, values.length ? { values: [...values], exclude: false } : {});
export const withFieldPeriod = (filters: ColumnFilters, column: string, from: string, to: string) =>
  withFilter(filters, column, { ...from ? { from } : {}, ...to ? { to } : {} });

/** Number of filters the block applies: the search and each column with a filter (the importer is the list of column F). */
export function followUpFilterCount(view: Pick<FollowUpView, "search" | "filters">): number {
  return Object.values(view.filters).filter(isActive).length + (view.search.trim() ? 1 : 0);
}

/** The sort after a click on a column title: ascending, then descending, then none; another column starts ascending. */
export function nextFollowUpSort(sort: ColumnSort, column: string): ColumnSort {
  if (sort?.column !== column) return { column, direction: "asc" };
  return sort.direction === "asc" ? { column, direction: "desc" } : null;
}

/** Address the cell opens: PO Totvs opens the PO and IP Number opens the IP, as links of the spreadsheet cells. */
export function followUpCellLink(sheet: FollowUpSheet, column: string, row: FollowUpRow): string | null {
  if (sheet === "pre" && column === "N" && row.purchaseOrderId) return `/purchase-orders/${row.purchaseOrderId}`;
  const ipColumn = sheet === "pre" ? "AB" : "B";
  return column === ipColumn && row.processId ? `/processes/${row.processId}` : null;
}

/**
 * Links made when the importer was a field of its own carry `importer=`: it is now the list of column F ("Importer" in
 * both sheets), so the link keeps its meaning unless it already has a filter on that column.
 */
export function withLegacyImporter(params: URLSearchParams, filters: ColumnFilters): ColumnFilters {
  const importer = params.get("importer");
  return importer && !filters.F ? withFieldValues(filters, "F", [importer]) : filters;
}

/**
 * The table is only read after the first filter: an address with no filters, search, sort or page (the menu link, a tab)
 * opens the screen without it. `importer=` is from links made before the importer became a list.
 */
export function readFollowUpRequested(params: URLSearchParams): boolean {
  return ["filters", "search", "sortColumn", "page", "importer"].some(name => params.get(name) !== null && params.get(name) !== "");
}

/** The view kept in the address; unknown or broken values fall back to the first page of the Pre sheet. */
export function readFollowUpView(params: URLSearchParams, filters: ColumnFilters): FollowUpView {
  const sheet = params.get("sheet");
  const page = Number(params.get("page"));
  const column = params.get("sortColumn");
  const direction = params.get("sortDirection");
  return {
    sheet: FOLLOW_UP_SHEETS.find(value => value === sheet) ?? "pre",
    search: params.get("search") ?? "", filters,
    sort: column && /^[A-Z]{1,2}$/u.test(column) && (direction === "asc" || direction === "desc") ? { column, direction } : null,
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}
