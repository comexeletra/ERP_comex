import type { ColumnFilters, ColumnSort } from "./column-filters";

/**
 * Live Follow Up (/follow-up, docs/PLANO_FOLLOW_UP_VIVO.md): the query of the grid and of the values of one column,
 * as the API reads them (`GET /api/v1/follow-up/rows` and `/column-values`). `filters` holds only the columns with a
 * filter (activeColumnFilters of lib/column-filters.ts).
 */
export const FOLLOW_UP_SHEETS = ["pre", "post"] as const;
export type FollowUpSheet = typeof FOLLOW_UP_SHEETS[number];
export const FOLLOW_UP_PAGE_SIZE = 50;

export type FollowUpView = { sheet: FollowUpSheet; importer: string; search: string; filters: ColumnFilters; sort: ColumnSort;
  page: number };
export type FollowUpCellType = "text" | "date" | "number";
export type FollowUpColumn = { key: string; header: string; type: FollowUpCellType; calculated: boolean };
export type FollowUpRow = { id: string; purchaseOrderId: string | null; processId: string | null;
  cells: Record<string, string | null> };
export type FollowUpResult = { sheet: FollowUpSheet; page: number; pageSize: number; totalCount: number;
  columns: FollowUpColumn[]; items: FollowUpRow[] };

function common(view: Pick<FollowUpView, "sheet" | "importer" | "search" | "filters">) {
  const params = new URLSearchParams({ sheet: view.sheet });
  if (view.importer) params.set("importer", view.importer);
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

export function followUpValuesQuery(view: Pick<FollowUpView, "sheet" | "importer" | "search" | "filters">, column: string,
  valueSearch: string): URLSearchParams {
  const params = common(view);
  params.set("column", column);
  if (valueSearch.trim()) params.set("valueSearch", valueSearch.trim());
  return params;
}

/** Address the cell opens: PO Totvs opens the PO and IP Number opens the IP, as links of the spreadsheet cells. */
export function followUpCellLink(sheet: FollowUpSheet, column: string, row: FollowUpRow): string | null {
  if (sheet === "pre" && column === "N" && row.purchaseOrderId) return `/purchase-orders/${row.purchaseOrderId}`;
  const ipColumn = sheet === "pre" ? "AB" : "B";
  return column === ipColumn && row.processId ? `/processes/${row.processId}` : null;
}

/** The view kept in the address; unknown or broken values fall back to the first page of the Pre sheet. */
export function readFollowUpView(params: URLSearchParams, filters: ColumnFilters): FollowUpView {
  const sheet = params.get("sheet");
  const page = Number(params.get("page"));
  const column = params.get("sortColumn");
  const direction = params.get("sortDirection");
  return {
    sheet: FOLLOW_UP_SHEETS.find(value => value === sheet) ?? "pre",
    importer: params.get("importer") ?? "", search: params.get("search") ?? "", filters,
    sort: column && /^[A-Z]{1,2}$/u.test(column) && (direction === "asc" || direction === "desc") ? { column, direction } : null,
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}
