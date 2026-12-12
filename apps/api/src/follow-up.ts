import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { permissionConfig } from "./authorization.js";
import { calculateFollowup, invoiceTotals, moneyProduct, todayInBrasilia } from "./followup-calculations.js";
import { loadE2eTargetSets } from "./e2e-targets.js";
import { E2E_CALCULATION_CONCURRENCY, queryAllShipmentLines, type ShipmentLine } from "./shipment-lines.js";
import { createSharedCache } from "./shared-cache.js";
import { createWorkGate, WorkCancelledError, type WorkGate } from "./work-gate.js";

/**
 * Live Follow Up (docs/PLANO_FOLLOW_UP_VIVO.md): the current data of the platform in the layout of the Follow Up
 * spreadsheet, one sheet per grain. Pre Embarque has one row per product line (allocation or balance without IP) and
 * Post Embarque one row per IP. The column keys are the letters of the approved spreadsheet, the same of
 * migration.source_row and of the source audit grid. Read only.
 */

type Row = Record<string, unknown>;
type Cell = string | null;
type CellType = "text" | "date" | "number";
export const FOLLOW_UP_SHEETS = ["pre", "post"] as const;
export type FollowUpSheet = typeof FOLLOW_UP_SHEETS[number];
type PostIp = { process: Row; calculated: Row; invoices: { currency: string; amount: string }[]; withoutCurrency: string | null;
  cancelled: boolean };
type Column<R> = { key: string; header: string; type: CellType; calculated: boolean; value: (row: R) => Cell };

const text = (value: unknown): Cell => {
  if (value === null || value === undefined) return null;
  const result = String(value).trim();
  return result ? result : null;
};
const date = (value: unknown): Cell => {
  const result = text(value);
  return result && /^\d{4}-\d{2}-\d{2}/u.test(result) ? result.slice(0, 10) : result;
};
/** A decimal as the spreadsheet shows it: without the zeros the database keeps after the point. */
const decimal = (value: unknown): Cell => {
  const result = text(value);
  if (!result || !/^-?\d+(\.\d+)?$/u.test(result)) return result;
  return result.includes(".") ? result.replace(/0+$/u, "").replace(/\.$/u, "") : result;
};
const list = (value: unknown): Cell => Array.isArray(value) && value.length ? value.map(String).join(", ") : null;

function column<R>(key: string, header: string, type: CellType, value: (row: R) => Cell, calculated = false): Column<R> {
  return { key, header, type, calculated, value };
}

const item = (line: ShipmentLine) => line.item as Row;
const order = (line: ShipmentLine) => line.purchaseOrder as Row;
const ip = (line: ShipmentLine) => (line.process ?? {}) as Row;
/** The balance without IP only has its status: every IP calculation stays empty. */
const calc = (line: ShipmentLine) => (line.process ? line.calculated : {}) as Row;

const preColumns: Column<ShipmentLine>[] = [
  column("B", "Necessity", "date", line => date(item(line).necessityDate)),
  column("C", "Priority", "text", line => text(item(line).priority)),
  column("D", "Alert", "text", line => calc(line).alert === "—" ? null : text(calc(line).alert), true),
  column("E", "Status", "text", line => text(line.calculated.status), true),
  column("F", "Importer", "text", line => text(order(line).importer)),
  // The spreadsheet wrote MTS in Demand; the demand type is of the PO since M071 (docs/PLANO_MTS_POR_PO.md).
  column("G", "Demand", "text", line => item(line).demandType === "MTS" ? "MTS" : text(item(line).demand)),
  column("H", "Requester", "text", line => text(item(line).requester)),
  column("I", "SC Totvs", "text", line => text(item(line).scNumber)),
  column("J", "SC Appr. Date", "date", line => date(item(line).scApprovalDate)),
  column("K", "Finalidade", "text", line => text(item(line).purpose)),
  column("L", "Cost Center", "text", line => text(item(line).costCenter)),
  column("M", "Draft PO", "text", line => text(item(line).draftPo)),
  column("N", "PO Totvs", "text", line => text(order(line).number)),
  column("O", "PO Date", "date", line => date(order(line).orderDate)),
  column("P", "PO Appr. Date", "date", line => date(item(line).poApprovalDate)),
  column("Q", "PO Sent Date", "date", line => date(item(line).poSentDate)),
  column("R", "Supplier", "text", line => text(order(line).supplierText)),
  column("S", "Category", "text", line => text(item(line).category)),
  column("T", "Product Code", "text", line => text(item(line).productCode)),
  column("U", "Product Description", "text", line => text(item(line).description)),
  column("V", "NCM", "text", line => text(item(line).ncm)),
  column("W", "Qty", "number", line => decimal(line.quantity)),
  column("X", "Unit Price", "number", line => decimal(item(line).unitPrice)),
  // Qty × Unit Price of the row, as the spreadsheet: the line of a split item has its own total.
  column("Y", "Total Price", "number", line => decimal(moneyProduct(line.quantity, item(line).unitPrice)), true),
  column("Z", "Currency", "text", line => text(item(line).currencyCode)),
  column("AA", "Remarks", "text", line => text(item(line).remarks)),
  column("AB", "IP Number", "text", line => text(ip(line).ipNumber)),
  column("AC", "IP Date Totvs", "date", line => date(ip(line).ipTotvsDate)),
  column("AD", "Mode", "text", line => text(ip(line).transportMode)),
  column("AE", "Incoterm", "text", line => text(ip(line).incoterm)),
  column("AF", "Broker", "text", line => text(ip(line).broker)),
  column("AG", "POL", "text", line => text(ip(line).portLoading)),
  column("AH", "POD", "text", line => text(ip(line).portDischarge)),
  column("AI", "ETD", "date", line => date(ip(line).etd)),
  column("AJ", "ETA", "date", line => date(calc(line).eta), true),
  column("AK", "Transit Time", "number", line => decimal(calc(line).transitDays), true),
  column("AL", "Invoice", "text", line => list(calc(line).invoiceNumbers)),
  column("AM", "BL Number", "text", line => text(ip(line).blNumber)),
  column("AN", "BL Date", "date", line => date(ip(line).blDate)),
  column("AO", "Arrival", "date", line => date(ip(line).arrivalDate)),
  column("AP", "Duimp", "text", line => text(ip(line).duimpNumber)),
  column("AQ", "Duimp Date", "date", line => date(ip(line).duimpDate)),
  column("AR", "Channel", "text", line => text(ip(line).customsChannel)),
  column("AS", "Clearance", "date", line => date(ip(line).clearanceDate)),
  column("AT", "ETE", "date", line => date(calc(line).ete), true),
  column("AU", "NF Request", "date", line => date(ip(line).nfRequestDate)),
  column("AV", "NF", "text", line => text(calc(line).nfNumber)),
  column("AW", "NF Issue Date", "date", line => date(calc(line).nfIssueDate)),
  column("AX", "Delivery Date", "date", line => date(ip(line).deliveryDate)),
  column("AY", "LT Total", "number", line => decimal(calc(line).leadTimeDays), true),
  column("AZ", "Rupture Risk", "text", line => text(calc(line).ruptureRisk), true),
  column("BC", "SI", "text", line => text(order(line).siNumber)),
  column("BD", "Analyst", "text", line => text(order(line).analyst)),
  column("BE", "Group", "text", line => text(item(line).group)),
];

const field = (row: PostIp, key: string) => row.process[key];
const postColumns: Column<PostIp>[] = [
  column("B", "IP Number", "text", row => text(field(row, "ipNumber"))),
  column("C", "Priority", "text", row => text(field(row, "priority"))),
  column("D", "Alert", "text", row => row.cancelled || row.calculated.alert === "—" ? null : text(row.calculated.alert), true),
  column("E", "Status", "text", row => row.cancelled ? "CANCELADO" : text(row.calculated.status), true),
  column("F", "Importer", "text", row => text(field(row, "importer"))),
  column("G", "Supplier", "text", row => text(field(row, "supplier"))),
  column("H", "Invoice", "text", row => list(row.calculated.invoiceNumbers)),
  column("I", "Currency", "text", row => list(row.invoices.map(total => total.currency))),
  column("J", "Total Amount", "number", row => {
    const parts = [...row.invoices.map(total => `${decimal(total.amount)} ${total.currency}`),
      ...row.withoutCurrency === null ? [] : [decimal(row.withoutCurrency) ?? ""]];
    if (row.invoices.length === 1 && row.withoutCurrency === null) return decimal(row.invoices[0].amount);
    return parts.length ? parts.join(" / ") : null;
  }),
  column("K", "Mode", "text", row => text(field(row, "transportMode"))),
  column("L", "Incoterm", "text", row => text(field(row, "incoterm"))),
  column("M", "POL", "text", row => text(field(row, "portLoading"))),
  column("N", "POD", "text", row => text(field(row, "portDischarge"))),
  column("O", "Broker", "text", row => text(field(row, "broker"))),
  column("P", "BL Number", "text", row => text(field(row, "blNumber"))),
  column("Q", "ETD", "date", row => date(field(row, "etd"))),
  column("R", "Transit Time", "number", row => decimal(row.calculated.transitDays), true),
  column("S", "ETA", "date", row => date(row.calculated.eta), true),
  column("T", "ETE Eletra", "date", row => date(row.calculated.ete), true),
  column("U", "BL Date", "date", row => date(field(row, "blDate"))),
  column("V", "Freight Ccy.", "text", row => text(field(row, "freightCurrency"))),
  column("W", "Freight Cost", "number", row => decimal(field(row, "freightCost"))),
  column("X", "Container", "text", row => text(field(row, "containerNumber"))),
  column("Y", "Ctnr Type", "text", row => text(field(row, "containerType"))),
  column("Z", "Ctnr Qty", "number", row => decimal(field(row, "containerQuantity"))),
  column("AA", "Forwarder", "text", row => text(field(row, "forwarder"))),
  column("AB", "Doc ok", "date", row => date(field(row, "documentsOkDate"))),
  column("AC", "Arrival", "date", row => date(field(row, "arrivalDate"))),
  column("AD", "Due Storage", "date", row => date(row.calculated.storageDueDate), true),
  column("AE", "Taxes Paid (R$)", "number", row => decimal(field(row, "taxesPaidBrl"))),
  column("AF", "Duimp", "text", row => text(field(row, "duimpNumber"))),
  column("AG", "Duimp Date", "date", row => date(field(row, "duimpDate"))),
  column("AH", "Channel", "text", row => text(field(row, "customsChannel"))),
  column("AI", "Clearance", "date", row => date(field(row, "clearanceDate"))),
  column("AJ", "NF Request", "date", row => date(field(row, "nfRequestDate"))),
  column("AK", "NF", "text", row => text(row.calculated.nfNumber)),
  column("AL", "NF Issue Date", "date", row => date(row.calculated.nfIssueDate)),
  column("AM", "NF Homolog.", "date", row => date(row.calculated.nfHomologationDate)),
  column("AN", "Delivery Date", "date", row => date(field(row, "deliveryDate"))),
  // Fines, storage and demurrage are IP fields until the expense base fills them.
  column("AP", "Fines R$", "number", row => decimal(field(row, "fineBrl"))),
  column("AQ", "Storage R$", "number", row => decimal(field(row, "storageBrl"))),
  column("AR", "Demurrage R$", "number", row => decimal(field(row, "demurrageBrl"))),
  column("AS", "Qty Ctnr Dem", "number", row => decimal(field(row, "demurrageContainerQuantity"))),
];

/** Columns of each sheet, in the order of the spreadsheet. */
export const FOLLOW_UP_COLUMNS = { pre: preColumns, post: postColumns } as const;

export type FollowUpRow = { id: string; purchaseOrderId: string | null; processId: string | null; cells: Record<string, Cell> };
/**
 * `dates` are year, month or day prefixes (`2026`, `2026-03`, `2026-03-10`) chosen in the tree of a date column and `blank`
 * adds the rows without date; the items filter is on when there are `dates` (even none) or `blank` is true.
 */
type ColumnFilter = { text?: string; values?: string[]; exclude?: boolean; from?: string; to?: string; dates?: string[]; blank?: boolean };
type ColumnFilters = Record<string, ColumnFilter>;
type Sort = { column: string; direction: "asc" | "desc" } | null;

function cellsOf<R>(columns: readonly Column<R>[], row: R): Record<string, Cell> {
  return Object.fromEntries(columns.map(item => [item.key, item.value(row)]));
}

const camelKey = (key: string) => key.replace(/_([a-z])/gu, (_, letter: string) => letter.toUpperCase());
const camelRow = (row: Row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [camelKey(key), value]));

async function preRows(pool: Pool, scopes: readonly string[], importer: string | undefined): Promise<FollowUpRow[]> {
  const lines = await queryAllShipmentLines(pool, scopes, { situation: "all", ...importer ? { importers: [importer] } : {} });
  return lines.map(line => ({ id: String(line.lineId), purchaseOrderId: text(order(line).id),
    processId: line.process ? text(line.process.id) : null, cells: cellsOf(preColumns, line) }));
}

const postSql = `SELECT p.id, p.ip_number, p.importer, p.record_status, p.logistics_status, p.priority,
    coalesce(supplier.code, p.supplier_text) AS supplier, p.transport_mode, p.incoterm, p.port_loading, p.port_discharge,
    p.broker, p.bl_number, p.etd::text AS etd, p.eta_confirmed::text AS eta_confirmed, p.ete_confirmed::text AS ete_confirmed,
    p.bl_date::text AS bl_date, p.actual_port_departure_date::text AS actual_port_departure_date, p.freight_currency,
    p.freight_cost::text AS freight_cost, p.container_number, p.container_type, p.container_quantity::text AS container_quantity,
    p.forwarder, p.documents_ok_date::text AS documents_ok_date, p.arrival_date::text AS arrival_date,
    p.storage_due_override::text AS storage_due_override, p.taxes_paid_brl::text AS taxes_paid_brl, p.duimp_number,
    p.duimp_date::text AS duimp_date, p.customs_channel, p.clearance_date::text AS clearance_date,
    p.nf_request_date::text AS nf_request_date, p.delivery_date::text AS delivery_date, p.fine_brl::text AS fine_brl,
    p.storage_brl::text AS storage_brl, p.demurrage_brl::text AS demurrage_brl,
    p.demurrage_container_quantity::text AS demurrage_container_quantity
  FROM imports.import_process AS p -- follow_up_ip
  LEFT JOIN catalog.entry AS supplier ON supplier.id = p.supplier_entry_id
  WHERE p.importer = ANY($1::text[]) AND p.record_status <> 'DELETED' AND ($2::text IS NULL OR p.importer = $2)
  ORDER BY p.ip_number, p.id`;

async function postRows(pool: Pool, scopes: readonly string[], importer: string | undefined): Promise<FollowUpRow[]> {
  const processes = (await pool.query<Row>(postSql, [scopes, importer ?? null])).rows.map(camelRow);
  const ids = processes.map(process => String(process.id));
  const documents = ids.length ? (await pool.query<Row>(`SELECT * FROM imports.process_document
    WHERE process_id = ANY($1::uuid[]) AND status = 'ACTIVE'`, [ids])).rows.map(camelRow) : [];
  const byProcess = new Map<string, Row[]>();
  // Every invoice and NF of the IP counts for the IP, also those of one product.
  for (const document of documents) {
    const key = String(document.processId);
    byProcess.set(key, [...byProcess.get(key) ?? [], { ...document, purchaseOrderItemId: null }]);
  }
  const targetSets = await loadE2eTargetSets(pool);
  const today = todayInBrasilia();
  return processes.map(process => {
    const own = byProcess.get(String(process.id)) ?? [];
    const row: PostIp = { process, calculated: calculateFollowup({}, process, own, today, targetSets),
      invoices: invoiceTotals(own).amounts, withoutCurrency: amountWithoutCurrency(own), cancelled: process.recordStatus === "CANCELLED" };
    return { id: String(process.id), purchaseOrderId: null, processId: String(process.id), cells: cellsOf(postColumns, row) };
  });
}

/**
 * Sum of the invoice amounts typed without a currency, as the historical load wrote the Total Amount of the Post sheet;
 * invoiceTotals leaves them out because a total needs its currency.
 */
function amountWithoutCurrency(documents: Row[]): string | null {
  const scale = 100_000_000n;
  let total: bigint | null = null;
  for (const document of documents) {
    if (document.status !== "ACTIVE" || document.kind !== "INVOICE" || text(document.currencyCode)) continue;
    const match = /^(\d+)(?:\.(\d{1,8}))?$/u.exec(String(document.amount ?? ""));
    if (!match) continue;
    total = (total ?? 0n) + BigInt(match[1]) * scale + BigInt((match[2] ?? "").padEnd(8, "0"));
  }
  return total === null ? null : `${total / scale}.${String(total % scale).padStart(8, "0")}`;
}

/** MM/DD/YYYY, the date of the screens, so a typed filter finds the date as the user sees it. */
const usDate = (value: string) => `${value.slice(5, 7)}/${value.slice(8, 10)}/${value.slice(0, 4)}`;

function searchable(value: Cell, type: CellType): string {
  if (value === null) return "";
  return (type === "date" && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? `${value} ${usDate(value)}` : value).toLocaleLowerCase("pt-BR");
}

/** A period keeps the dates from `from` to `to`, both included; a row without a date is outside it. */
function inPeriod(value: Cell, filter: ColumnFilter): boolean {
  if (!filter.from && !filter.to) return true;
  if (value === null || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  return (!filter.from || value >= filter.from) && (!filter.to || value <= filter.to);
}

/** The chosen items of a date column: a date under a chosen prefix, or no date when the blank item is chosen. */
function inDateItems(value: Cell, filter: ColumnFilter): boolean {
  if (filter.dates === undefined && !filter.blank) return true;
  if (value === null || value === "") return Boolean(filter.blank);
  return filter.dates?.some(prefix => value.startsWith(prefix)) ?? false;
}

function passes(row: FollowUpRow, columns: ReadonlyMap<string, CellType>, filters: ColumnFilters): boolean {
  return Object.entries(filters).every(([key, filter]) => {
    const value = row.cells[key] ?? null;
    if (!inPeriod(value, filter) || !inDateItems(value, filter)) return false;
    const needle = filter.text?.trim().toLocaleLowerCase("pt-BR");
    if (needle && !searchable(value, columns.get(key) ?? "text").includes(needle)) return false;
    if (filter.values === undefined) return true;
    const found = filter.values.includes(value ?? "");
    return filter.exclude ? !found : found;
  });
}

function compareCells(left: Cell, right: Cell, type: CellType): number {
  if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
  if (type === "number") {
    const a = Number(left); const b = Number(right);
    if (Number.isFinite(a) && Number.isFinite(b) && a !== b) return a - b;
  }
  return left.localeCompare(right, "pt-BR", { numeric: true, sensitivity: "base" });
}

/** Rows that pass the search and every column filter, in the spreadsheet order or the chosen sort. */
export function selectFollowUpRows(sheet: FollowUpSheet, rows: readonly FollowUpRow[],
  options: { search?: string; filters: ColumnFilters; sort?: Sort }): FollowUpRow[] {
  const types = new Map(FOLLOW_UP_COLUMNS[sheet].map(item => [item.key, item.type] as const));
  const search = options.search?.trim().toLocaleLowerCase("pt-BR");
  const selected = rows.filter(row => passes(row, types, options.filters)
    && (!search || Object.entries(row.cells).some(([key, value]) => searchable(value, types.get(key) ?? "text").includes(search))));
  const sort = options.sort;
  if (!sort) return selected;
  const type = types.get(sort.column) ?? "text";
  const direction = sort.direction === "desc" ? -1 : 1;
  // Blanks stay last in both directions, as in the source audit grid.
  return [...selected].sort((left, right) => {
    const a = left.cells[sort.column] ?? null; const b = right.cells[sort.column] ?? null;
    if (a === null || b === null) return compareCells(a, b, type);
    return direction * compareCells(a, b, type);
  });
}

/** Distinct values of a column with their row counts, sorted, blank last; at most `limit` of them. */
export function followUpColumnValues(sheet: FollowUpSheet, rows: readonly FollowUpRow[], key: string, limit: number) {
  const type = FOLLOW_UP_COLUMNS[sheet].find(item => item.key === key)?.type ?? "text";
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = row.cells[key] ?? "";
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const items = [...counts].sort(([a], [b]) => compareCells(a || null, b || null, type))
    .map(([value, rowCount]) => ({ value, rowCount }));
  return { items: items.slice(0, limit), hasMore: items.length > limit };
}

const columnKey = z.string().regex(/^[A-Z]{1,2}$/u);
/** A real calendar date as YYYY-MM-DD ("2026-02-31" is not one). */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
/** A year, a month or a day of the tree of a date column. */
const datePrefix = z.string().regex(/^\d{4}(-(0[1-9]|1[0-2])(-\d{2})?)?$/u)
  .refine(value => value.length < 10 || isoDate.safeParse(value).success);
const columnFilterSchema = z.union([
  z.string().trim().min(1).max(200).transform(value => ({ text: value }) as ColumnFilter),
  z.object({ text: z.string().trim().max(200).optional(), values: z.array(z.string().max(500)).max(500).optional(),
    exclude: z.boolean().optional(), from: isoDate.optional(), to: isoDate.optional(),
    dates: z.array(datePrefix).max(200).optional(), blank: z.boolean().optional() }).strict()
    .refine(filter => !filter.from || !filter.to || filter.from <= filter.to),
]);
const commonQuery = {
  sheet: z.enum(FOLLOW_UP_SHEETS), importer: z.string().trim().max(120).optional(),
  search: z.string().trim().max(160).optional(), filters: z.string().max(48000).optional(),
};
const rowsQuery = z.object({
  ...commonQuery, sortColumn: columnKey.optional(), sortDirection: z.enum(["asc", "desc"]).optional(),
  page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(50),
}).strict();
// The lists of the filter block: the options of up to 20 columns, narrowed by the importer, the search and the filters
// of the other columns (the query of the rows without the page and the sort).
const optionsQuery = z.object({ ...commonQuery, columns: z.string().regex(/^[A-Z]{1,2}(,[A-Z]{1,2}){0,19}$/u) }).strict();
/**
 * Most values listed for a column; a longer list keeps the first ones and says so (`hasMore`). It covers the PO, IP and
 * Invoice lists of the block, whose search only finds the values that were listed.
 */
const OPTION_LIMIT = 10000;
/** How long the rows of a sheet are reused, and how many sheet, importer and scope combinations are kept (memory is shared with the API). */
const ROWS_CACHE_MS = 15_000;
const ROWS_CACHE_ENTRIES = 4;

function problem(request: FastifyRequest, reply: FastifyReply, status: number, code: string, detail: string) {
  return reply.code(status).send({ type: "about:blank", title: detail, status, detail,
    instance: request.url.split("?", 1)[0], traceId: request.id, code });
}

/** The column filters of the query, or null when they are not JSON or name a column the sheet does not have. */
function parseFilters(raw: string | undefined, sheet: FollowUpSheet): ColumnFilters | null {
  if (!raw) return {};
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  const parsed = z.record(columnKey, columnFilterSchema).safeParse(value);
  if (!parsed.success) return null;
  const types = new Map(FOLLOW_UP_COLUMNS[sheet].map(item => [item.key, item.type] as const));
  // A period and the items of the date tree only make sense on a date column.
  return Object.entries(parsed.data).every(([key, filter]) => types.has(key)
    && (!(filter.from || filter.to || filter.dates !== undefined || filter.blank !== undefined) || types.get(key) === "date"))
    ? parsed.data : null;
}

function hasColumn(sheet: FollowUpSheet, key: string) {
  return FOLLOW_UP_COLUMNS[sheet].some(item => item.key === key);
}

/** Aborts when the connection closes before the reply was sent: the screen already replaced the request. */
function clientGone(reply: FastifyReply): AbortSignal {
  const controller = new AbortController();
  reply.raw.once("close", () => { if (!reply.raw.writableFinished) controller.abort(); });
  return controller.signal;
}

/**
 * The routes calculate every row of the user's importers, so they wait in the gate of the End to End and the
 * dashboards (server.ts shares it).
 */
export async function registerFollowUpRoutes(app: FastifyInstance, pool: Pool,
  gate: WorkGate = createWorkGate(E2E_CALCULATION_CONCURRENCY),
  cacheOptions: { ttlMs?: number; now?: () => number } = {}): Promise<void> {
  // The block asks for the rows and for the options of its lists in a burst, all from the same calculation: requests with
  // the same sheet, importer and importers of the user share it for a few seconds, so the data are at most that old.
  const calculations = createSharedCache<FollowUpRow[]>({ ttlMs: cacheOptions.ttlMs ?? ROWS_CACHE_MS, maxEntries: ROWS_CACHE_ENTRIES,
    ...cacheOptions.now ? { now: cacheOptions.now } : {} });
  const load = (request: FastifyRequest, reply: FastifyReply, sheet: FollowUpSheet, importer: string | undefined) => {
    const scopes = request.authorizationContext?.importerScopes ?? [];
    const key = JSON.stringify([sheet, importer ?? null, [...new Set(scopes)].sort()]);
    return calculations.get(key, signal => gate.run(() => sheet === "pre" ? preRows(pool, scopes, importer) : postRows(pool, scopes, importer), signal),
      clientGone(reply));
  };
  const cancelled = (request: FastifyRequest, reply: FastifyReply) => problem(request, reply, 503, "REQUEST_CANCELLED",
    "A tela fez uma consulta mais nova antes desta ser processada.");

  app.get("/api/v1/follow-up/rows", { config: permissionConfig("processes.read") }, async (request, reply) => {
    const parsed = rowsQuery.safeParse(request.query);
    if (!parsed.success) return problem(request, reply, 400, "INVALID_QUERY", "Revise a aba, os filtros e a paginação.");
    const { sheet, importer, search, sortColumn, sortDirection, page, pageSize } = parsed.data;
    const filters = parseFilters(parsed.data.filters, sheet);
    if (!filters) return problem(request, reply, 400, "INVALID_COLUMN_FILTER", "Um ou mais filtros de coluna são inválidos.");
    if (Boolean(sortColumn) !== Boolean(sortDirection) || (sortColumn && !hasColumn(sheet, sortColumn))) {
      return problem(request, reply, 400, "INVALID_SORT", "A coluna e a ordem da classificação são incompatíveis.");
    }
    let rows;
    try { rows = await load(request, reply, sheet, importer || undefined); } catch (error) {
      if (error instanceof WorkCancelledError) return cancelled(request, reply);
      throw error;
    }
    const sort = sortColumn && sortDirection ? { column: sortColumn, direction: sortDirection } : null;
    const selected = selectFollowUpRows(sheet, rows, { search, filters, sort });
    reply.header("Cache-Control", "no-store");
    return { sheet, page, pageSize, totalCount: selected.length,
      columns: FOLLOW_UP_COLUMNS[sheet].map(({ key, header, type, calculated }) => ({ key, header, type, calculated })),
      items: selected.slice((page - 1) * pageSize, page * pageSize) };
  });

  app.get("/api/v1/follow-up/filter-options", { config: permissionConfig("processes.read") }, async (request, reply) => {
    const parsed = optionsQuery.safeParse(request.query);
    const keys = parsed.success ? [...new Set(parsed.data.columns.split(","))] : [];
    if (!parsed.success || !keys.every(key => hasColumn(parsed.data.sheet, key))) {
      return problem(request, reply, 400, "INVALID_QUERY", "Revise a aba e as colunas das opções de filtro.");
    }
    const { sheet, importer, search } = parsed.data;
    const filters = parseFilters(parsed.data.filters, sheet);
    if (!filters) return problem(request, reply, 400, "INVALID_COLUMN_FILTER", "Um ou mais filtros de coluna são inválidos.");
    let rows;
    try { rows = await load(request, reply, sheet, importer || undefined); } catch (error) {
      if (error instanceof WorkCancelledError) return cancelled(request, reply);
      throw error;
    }
    // One calculation for every list of the block. As in a spreadsheet, each list only has the values of the rows that
    // pass the importer, the search and the filters of the other columns; its own chosen items do not narrow it, but the
    // period of a date column does, because the tree only lists the dates inside De/Até.
    reply.header("Cache-Control", "no-store");
    return { sheet, columns: Object.fromEntries(keys.map(key => {
      const { from, to } = filters[key] ?? {};
      const others = { ...Object.fromEntries(Object.entries(filters).filter(([column]) => column !== key)),
        ...from || to ? { [key]: { ...from ? { from } : {}, ...to ? { to } : {} } } : {} };
      const { items, hasMore } = followUpColumnValues(sheet, selectFollowUpRows(sheet, rows, { search, filters: others }), key, OPTION_LIMIT);
      return [key, { items, hasMore }];
    })) };
  });
}
