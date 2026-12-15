import type { DateOption } from "./date-tree";

/**
 * Filters and categories of the pre-shipment dashboard (the BI "Pré Embarque" metrics), sent to
 * GET /api/v1/reports/pre-shipment/summary and /lines. The API test checks that these lists match its own.
 */

/**
 * Status of a product line, as calculated by the API (the same list as the product lines). The balance without IP
 * is AGUARDANDO PRODUÇÃO, as the BI "Waiting Production"; the IP filter tells it apart.
 */
export const preShipmentStatuses = ["AGUARDANDO PRODUÇÃO", "AGUARDANDO EMBARQUE",
  "AGUARDANDO CHEGADA", "DESEMBARAÇO", "ENTREGUE", "CANCELADO"] as const;
export type PreShipmentStatus = typeof preShipmentStatuses[number];

/** Colours of the statuses: those of the End to End status chart, and grey for the cancelled lines. */
export const preShipmentStatusColors: Record<PreShipmentStatus, string> = {
  "AGUARDANDO PRODUÇÃO": "--color-chart-status-2",
  "AGUARDANDO EMBARQUE": "--color-chart-status-3", "AGUARDANDO CHEGADA": "--color-chart-status-4",
  DESEMBARAÇO: "--color-chart-status-5", ENTREGUE: "--color-chart-status-6", CANCELADO: "--color-chart-no-data",
};

/** Ranges of days since the PO was sent (BI "Aging days since PO"), in order. */
export const preShipmentAgingRanges = ["upTo45", "days45To60", "days60To90", "days90To120", "days120Plus"] as const;
export type PreShipmentAgingRange = typeof preShipmentAgingRanges[number];

/** The first range shares the green of "No prazo"; the others darken with the days, as the delay ranges. */
export const preShipmentAgingColors: Record<PreShipmentAgingRange, string> = {
  upTo45: "--color-chart-on-time", days45To60: "--color-chart-range-1", days60To90: "--color-chart-range-2",
  days90To120: "--color-chart-range-4", days120Plus: "--color-chart-range-6",
};

/**
 * Text fields match a part of the value; lists hold any of the values chosen (none is "Todos"). `status` and
 * `aging` are the chart selections. The necessity date is a period (`necessityFrom`/`necessityTo`) plus the items of the
 * Year > Month > Day tree, as year, month or day prefixes (`necessityDates`: null is no choice, an empty list keeps no
 * line) and the blank item (`necessityBlank`: the lines without a necessity date).
 */
export type PreShipmentFilters = {
  status: PreShipmentStatus[]; aging: PreShipmentAgingRange[];
  priority: "" | "priority" | "normal"; direct: "" | "direct" | "notDirect";
  /** Only the lines with an IP or only the balance without IP. */
  ip: "" | "with" | "without";
  demand: string[]; requester: string[]; group: string[]; supplier: string[]; purpose: string[]; importers: string[];
  modes: string[];
  scNumber: string; ipNumber: string; purchaseOrder: string; productCode: string; productDescription: string;
  necessityFrom: string; necessityTo: string; necessityDates: string[] | null; necessityBlank: boolean;
};

export const emptyPreShipmentFilters: PreShipmentFilters = { status: [], aging: [], priority: "", direct: "", ip: "",
  demand: [], requester: [], group: [], supplier: [], purpose: [], importers: [], modes: [],
  scNumber: "", ipNumber: "", purchaseOrder: "", productCode: "", productDescription: "",
  necessityFrom: "", necessityTo: "", necessityDates: null, necessityBlank: false };

const listKeys = ["demand", "requester", "group", "supplier", "purpose", "importers", "modes"] as const;
const textKeys = ["scNumber", "ipNumber", "purchaseOrder", "productCode", "productDescription"] as const;
const isoDate = /^\d{4}-\d{2}-\d{2}$/u;
const datePrefix = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/u;
const cleanList = (values: readonly string[]) => [...new Set(values.map(value => value.trim()).filter(Boolean))];
const inOrder = <Key extends string>(keys: readonly Key[], values: readonly string[]): Key[] =>
  keys.filter(key => values.includes(key));

export function parsePreShipmentFilters(params: URLSearchParams): PreShipmentFilters {
  const date = (key: string) => { const value = params.get(key) ?? ""; return isoDate.test(value) ? value : ""; };
  const priority = params.get("priority");
  const direct = params.get("direct");
  const ip = params.get("ip");
  const filters: PreShipmentFilters = { ...emptyPreShipmentFilters,
    status: inOrder(preShipmentStatuses, params.getAll("status")), aging: inOrder(preShipmentAgingRanges, params.getAll("aging")),
    priority: priority === "priority" || priority === "normal" ? priority : "",
    direct: direct === "direct" || direct === "notDirect" ? direct : "",
    ip: ip === "with" || ip === "without" ? ip : "",
    necessityFrom: date("necessityFrom"), necessityTo: date("necessityTo"),
    // `?necessityDates=` is the tree with no item chosen; a link of an older version with `necessityPeriod` opens without it.
    necessityDates: params.has("necessityDates")
      ? cleanList(params.getAll("necessityDates")).filter(item => datePrefix.test(item)).slice(0, 200) : null,
    necessityBlank: params.get("necessityBlank") === "true" };
  for (const key of listKeys) filters[key] = cleanList(params.getAll(key));
  for (const key of textKeys) filters[key] = (params.get(key) ?? "").slice(0, 200);
  return filters;
}

/**
 * The filters as the API reads them, empty values left out: the body of the Excel export (a list is an array),
 * and through filterParams the query of the summary and the table.
 */
export function preShipmentFilterBody(filters: PreShipmentFilters): Record<string, string | string[]> {
  const body: Record<string, string | string[]> = {};
  const status = inOrder(preShipmentStatuses, filters.status);
  const aging = inOrder(preShipmentAgingRanges, filters.aging);
  if (status.length) body.status = status;
  if (aging.length) body.aging = aging;
  if (filters.priority) body.priority = filters.priority;
  if (filters.direct) body.direct = filters.direct;
  if (filters.ip) body.ip = filters.ip;
  for (const key of listKeys) { const values = cleanList(filters[key]); if (values.length) body[key] = values; }
  for (const key of textKeys) if (filters[key].trim()) body[key] = filters[key].trim();
  if (filters.necessityFrom) body.necessityFrom = filters.necessityFrom;
  if (filters.necessityTo) body.necessityTo = filters.necessityTo;
  if (filters.necessityDates) body.necessityDates = cleanList(filters.necessityDates).filter(item => datePrefix.test(item));
  if (filters.necessityBlank) body.necessityBlank = "true";
  return body;
}

/** The query string of the filters: a list repeats its key, once for each value. */
function filterParams(filters: PreShipmentFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(preShipmentFilterBody(filters))) {
    const items = Array.isArray(value) ? value : [value];
    // No item chosen in the date tree is the key without a value: a list left empty would be no filter.
    if (key === "necessityDates" && !items.length) params.append(key, "");
    for (const item of items) params.append(key, item);
  }
  return params;
}

export const preShipmentSummaryQuery = (filters: PreShipmentFilters): URLSearchParams => filterParams(filters);

export function preShipmentLinesQuery(filters: PreShipmentFilters, page: number, pageSize: number): URLSearchParams {
  const params = filterParams(filters);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  return params;
}

/**
 * The query of the options of the lists and of the necessity date: `GET /api/v1/reports/pre-shipment/filter-options`, one request
 * for all of them. Only the fields of the form narrow the lists, as the other fields do in a spreadsheet; the chart selection
 * (aging) and the text fields do not.
 */
export function preShipmentOptionsQuery(filters: PreShipmentFilters): URLSearchParams {
  const fields = new Set(["status", "priority", "direct", "ip", ...listKeys, "necessityFrom", "necessityTo", "necessityDates",
    "necessityBlank"]);
  const params = new URLSearchParams();
  for (const [key, value] of filterParams(filters)) if (fields.has(key)) params.append(key, value);
  return params;
}

/** The URL of the screen: the same filters as the API query. */
export function preShipmentUrlQuery(filters: PreShipmentFilters, page: number): URLSearchParams {
  const params = filterParams(filters);
  if (page > 1) params.set("page", String(page));
  return params;
}

/** How many filters of the form are applied (the chart selections count once each; the period and the tree items count once). */
export function preShipmentFilterCount(filters: PreShipmentFilters): number {
  const keys = new Set(filterParams(filters).keys());
  const before = keys.size;
  for (const key of ["necessityFrom", "necessityTo", "necessityDates", "necessityBlank"]) keys.delete(key);
  return keys.size + (keys.size < before ? 1 : 0);
}

// Built once per language: a transition formats the counts of the charts on each frame.
const productFormats = new Map<string, Intl.NumberFormat>();
/** Whole count of products in the interface language ("7.695"); fractions of a transition are rounded. */
export function formatProducts(value: number, locale: string): string {
  let format = productFormats.get(locale);
  if (!format) { format = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }); productFormats.set(locale, format); }
  return format.format(Math.round(value));
}

export type PreShipmentPart = { products: number; quantity: string };
export type PreShipmentSummary = {
  totalProducts: number; totalQuantity: string;
  byStatus: Record<PreShipmentStatus, PreShipmentPart>;
  aging: Record<PreShipmentAgingRange, PreShipmentPart>;
  agingWithoutSentDate: PreShipmentPart;
};

export type PreShipmentLine = {
  lineId: string; lineKind: "ALLOCATION" | "BALANCE"; status: PreShipmentStatus; quantity: string; unit: string | null;
  necessityDate: string | null; mode: string | null; requester: string | null; scNumber: string | null;
  purchaseOrder: { id: string; number: string }; process: { id: string; ipNumber: string } | null;
  etd: string | null; eta: string | null; ete: string | null; productCode: string; description: string;
  supplier: string | null; importer: string; purpose: string | null; poSentDate: string | null;
  priority: string | null; demand: string | null; group: string | null;
};
export type PreShipmentLinesPage = { page: number; pageSize: number; totalCount: number; lines: PreShipmentLine[] };
/**
 * The options of the form: the lists and the necessity dates that exist in the lines the other fields leave. The statuses and
 * priorities are the categories that still have a line; a date option with no value is the lines without a necessity date.
 */
export type PreShipmentFilterOptions = { demands: string[]; requesters: string[]; groups: string[]; suppliers: string[];
  purposes: string[]; importers: string[]; modes: string[]; statuses: PreShipmentStatus[]; priorities: ("priority" | "normal")[];
  necessityDates: DateOption[] };
