import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { permissionConfig } from "./authorization.js";
import { dateItemsParam, startsWithAny } from "./date-items.js";
import { todayInBrasilia } from "./followup-calculations.js";
import { BALANCE_STATUS, decimalQuantity, E2E_CALCULATION_CONCURRENCY, LINE_IP_FILTERS, scaledQuantity,
  shipmentLineStatuses, shipmentStatusSql } from "./shipment-lines.js";
import { createSharedCache } from "./shared-cache.js";
import { createWorkGate, WorkCancelledError, type WorkGate } from "./work-gate.js";

type Status = (typeof shipmentLineStatuses)[number];

/**
 * Ranges of the BI "Aging days since PO" chart, in days since the PO was sent to the supplier. The upper bound
 * belongs to the range: 45 days is "≤ 45", 46 is "45–60". `max: null` is the open last range.
 */
export const PRE_SHIPMENT_AGING_RANGES = [
  { key: "upTo45", max: 45 }, { key: "days45To60", max: 60 }, { key: "days60To90", max: 90 },
  { key: "days90To120", max: 120 }, { key: "days120Plus", max: null },
] as const;
export type PreShipmentAgingRange = (typeof PRE_SHIPMENT_AGING_RANGES)[number]["key"];
const agingKeys = PRE_SHIPMENT_AGING_RANGES.map(range => range.key) as [PreShipmentAgingRange, ...PreShipmentAgingRange[]];

/** Lines still waiting for the factory or the shipment: the only ones the aging chart counts. */
export const PRE_SHIPMENT_AGING_STATUSES = ["AGUARDANDO PRODUÇÃO", "AGUARDANDO EMBARQUE"] as const satisfies readonly Status[];

/** Purposes of the BI "Direct" filter (user decision of 2026-11-05). */
export const PRE_SHIPMENT_DIRECT_PURPOSES = ["Estoque Insumos (Componente)", "Estoque Insumos (Policarbonato)"] as const;

/** Range of an elapsed number of days, or null without a PO sent date (BLANK() in the BI). */
export function agingRange(days: number | null): PreShipmentAgingRange | null {
  if (days === null) return null;
  return PRE_SHIPMENT_AGING_RANGES.find(range => range.max === null || days <= range.max)!.key;
}

/** SQL condition: the aging days of the dashboard line fall in one of the ranges (bounds from the constant above). */
function agingRangeSql(ranges: readonly PreShipmentAgingRange[]): string {
  const conditions = ranges.map(key => {
    const index = agingKeys.indexOf(key);
    const lower = index > 0 ? PRE_SHIPMENT_AGING_RANGES[index - 1].max : null;
    const upper = PRE_SHIPMENT_AGING_RANGES[index].max;
    return [lower === null ? null : `aging_days > ${lower}`, upper === null ? null : `aging_days <= ${upper}`]
      .filter(Boolean).join(" AND ") || "TRUE";
  });
  const waiting = PRE_SHIPMENT_AGING_STATUSES.map(status => `'${status}'`).join(", ");
  return `(line_status IN (${waiting}) AND aging_days IS NOT NULL AND ((${conditions.join(") OR (")})))`;
}

/** One or more values: a key repeated in the query string (a string when it has one value); empty ones dropped. */
const valueList = <T extends string>(value: z.ZodType<T>) => z.preprocess(input => {
  const list = typeof input === "string" ? [input] : input;
  return Array.isArray(list) ? list.filter(item => item !== "") : list;
}, z.array(value).max(500).transform(list => [...new Set(list.filter(item => item !== ""))])).optional();
const textList = (max: number) => valueList(z.string().trim().max(max));

/** Filters of the dashboard: the same for the summary and the table. */
export const preShipmentQuery = z.object({
  status: valueList(z.enum(shipmentLineStatuses)), aging: valueList(z.enum(agingKeys)),
  priority: z.enum(["priority", "normal"]).optional(), direct: z.enum(["direct", "notDirect"]).optional(),
  ip: z.enum(LINE_IP_FILTERS).optional(),
  demand: textList(200), requester: textList(200), group: textList(120), supplier: textList(240), purpose: textList(160),
  importers: textList(120), modes: textList(40),
  // Lists of exact values, like the other lists: the screen offers them with a search (the options follow the other fields).
  scNumber: textList(80), ipNumber: textList(80), purchaseOrder: textList(80), productCode: textList(200),
  productDescription: textList(200),
  necessityFrom: z.iso.date().optional(), necessityTo: z.iso.date().optional(),
  // The items of the date tree (year, month or day prefixes) and the blank item: the lines without a necessity date.
  necessityDates: dateItemsParam,
  necessityBlank: z.preprocess(input => input === "true" ? true : input === "false" ? false : input, z.boolean()).optional(),
});
export type PreShipmentFilters = z.infer<typeof preShipmentQuery>;

const linesQuery = preShipmentQuery.extend({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
}).strict();

/**
 * Dashboard lines: one per active allocation plus the balance without IP, as the product lines, and also the
 * cancelled ones (user decision of 2026-11-05): every line of a cancelled PO and the balance of an item cancelled
 * in TOTVS are CANCELADO. Deleted POs stay out. The filters other than the chart selections are applied here.
 * Returns the CTE and its parameters; `$1` is the importer scope and `$2` today in Brasília.
 */
function dashboardSql(scopes: readonly string[], filters: PreShipmentFilters, today: string) {
  const params: unknown[] = [scopes, today];
  const param = (value: unknown) => { params.push(value); return `$${params.length}`; };
  const where: string[] = [];
  const anyOf = (column: string, values: readonly string[] | undefined) => {
    if (values?.length) where.push(`lower(btrim(coalesce(${column}, ''))) IN (SELECT lower(value) FROM unnest(${param(values)}::text[]) AS value)`);
  };
  anyOf("item.demand", filters.demand);
  anyOf("item.requester", filters.requester);
  anyOf("to_jsonb(item)->>'item_group'", filters.group);
  anyOf("coalesce(supplier.name, po.supplier_text)", filters.supplier);
  anyOf("item.purpose", filters.purpose);
  anyOf("po.importer", filters.importers);
  anyOf("p.transport_mode", filters.modes);
  anyOf("item.sc_number", filters.scNumber);
  anyOf("p.ip_number", filters.ipNumber);
  anyOf("po.external_number", filters.purchaseOrder);
  anyOf("item.product_code", filters.productCode);
  anyOf("item.description", filters.productDescription);
  if (filters.priority === "priority") where.push("nullif(btrim(item.priority), '') IS NOT NULL");
  if (filters.priority === "normal") where.push("nullif(btrim(item.priority), '') IS NULL");
  if (filters.direct) {
    const direct = `lower(btrim(coalesce(item.purpose, ''))) IN (SELECT lower(value) FROM unnest(${param([...PRE_SHIPMENT_DIRECT_PURPOSES])}::text[]) AS value)`;
    where.push(filters.direct === "direct" ? direct : `NOT ${direct}`);
  }
  if (filters.ip) where.push(`l.line_kind = '${filters.ip === "without" ? "BALANCE" : "ALLOCATION"}'`);
  if (filters.necessityFrom) where.push(`item.necessity_date >= ${param(filters.necessityFrom)}::date`);
  if (filters.necessityTo) where.push(`item.necessity_date <= ${param(filters.necessityTo)}::date`);
  // The items of the tree: a date under a chosen prefix, or no date when the blank item is chosen; no item at all keeps no line.
  if (filters.necessityDates !== undefined || filters.necessityBlank) {
    const items: string[] = [];
    if (filters.necessityDates?.length) {
      items.push(`EXISTS (SELECT 1 FROM unnest(${param(filters.necessityDates)}::text[]) AS prefix WHERE to_char(item.necessity_date, 'YYYY-MM-DD') LIKE prefix || '%')`);
    }
    if (filters.necessityBlank) items.push("item.necessity_date IS NULL");
    where.push(items.length === 0 ? "FALSE" : items.length === 1 ? items[0] : `(${items.join(" OR ")})`);
  }

  const sql = `WITH balance AS (
    SELECT item.id AS item_id,
           item.ordered_quantity - coalesce(sum(a.quantity) FILTER (WHERE a.status = 'ACTIVE'), 0) AS remaining
    FROM procurement.purchase_order_item AS item
    LEFT JOIN procurement.po_item_allocation AS a ON a.purchase_order_item_id = item.id
    GROUP BY item.id
  ), lines AS (
    SELECT a.id AS line_id, 'ALLOCATION'::text AS line_kind, a.purchase_order_item_id AS item_id,
           a.process_id, a.quantity AS line_quantity
    FROM procurement.po_item_allocation AS a WHERE a.status = 'ACTIVE'
    UNION ALL
    SELECT b.item_id, 'BALANCE', b.item_id, NULL::uuid, b.remaining
    FROM balance AS b WHERE b.remaining > 0
  ), dashboard AS MATERIALIZED (
    SELECT l.line_id, l.line_kind, l.line_quantity, item.line_number, item.necessity_date, po.id AS po_id,
      po.normalized_number, p.ip_number AS sort_ip_number,
      CASE WHEN po.lifecycle_status = 'CANCELLED' THEN 'CANCELADO'
        WHEN l.line_kind = 'BALANCE' AND upper(coalesce(item.source_status, '')) IN ('CANCELLED', 'CANCELED') THEN 'CANCELADO'
        WHEN l.line_kind = 'BALANCE' THEN '${BALANCE_STATUS}'
        ELSE ${shipmentStatusSql("p")} END AS line_status,
      CASE WHEN item.po_sent_date IS NULL THEN NULL ELSE $2::date - item.po_sent_date END AS aging_days,
      jsonb_build_object('lineId', l.line_id, 'lineKind', l.line_kind, 'quantity', l.line_quantity::text, 'unit', item.unit,
        'necessityDate', item.necessity_date, 'mode', p.transport_mode, 'requester', item.requester,
        'scNumber', item.sc_number, 'purchaseOrder', jsonb_build_object('id', po.id, 'number', po.external_number),
        'process', CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id', p.id, 'ipNumber', p.ip_number) END,
        'etd', p.etd,
        'eta', CASE WHEN p.id IS NULL THEN NULL ELSE coalesce(p.eta_confirmed,
          CASE WHEN nullif(btrim(p.transport_mode), '') IS NULL THEN NULL
            WHEN upper(btrim(p.transport_mode)) IN ('SEA', 'MARITIMO', 'MARÍTIMO') THEN p.etd + 55
            ELSE p.etd + 10 END) END,
        'ete', p.ete_confirmed, 'productCode', item.product_code, 'description', item.description,
        'supplier', coalesce(supplier.name, po.supplier_text), 'importer', po.importer, 'purpose', item.purpose,
        'poSentDate', item.po_sent_date, 'priority', nullif(btrim(item.priority), ''), 'demand', item.demand,
        'group', to_jsonb(item)->>'item_group') AS line
    FROM lines AS l
    JOIN procurement.purchase_order_item AS item ON item.id = l.item_id
    JOIN procurement.purchase_order AS po ON po.id = item.purchase_order_id
    LEFT JOIN catalog.entry AS supplier ON supplier.id = po.supplier_entry_id
    LEFT JOIN imports.import_process AS p ON p.id = l.process_id
    WHERE po.importer = ANY($1::text[])
      AND (l.line_kind = 'ALLOCATION' AND po.lifecycle_status IN ('ACTIVE', 'CLOSED', 'CANCELLED')
        OR l.line_kind = 'BALANCE' AND po.lifecycle_status IN ('ACTIVE', 'CANCELLED'))${where.map(condition => `
      AND ${condition}`).join("")}
  )`;
  return { sql, params, param };
}

/** A line of the dashboard table, as GET /lines returns it (and the pre-shipment export writes it). */
export type PreShipmentLine = {
  lineId: string; lineKind: "ALLOCATION" | "BALANCE"; status: string; quantity: string; unit: string | null;
  necessityDate: string | null; mode: string | null; requester: string | null; scNumber: string | null;
  purchaseOrder: { id: string; number: string | null }; process: { id: string; ipNumber: string | null } | null;
  etd: string | null; eta: string | null; ete: string | null; productCode: string | null; description: string | null;
  supplier: string | null; importer: string | null; purpose: string | null; poSentDate: string | null;
  priority: string | null; demand: string | null; group: string | null;
};

type SummaryRow = { line_status: string; aging_days: number | null; products: number; quantity: string | null };
type Part = { products: number; quantity: string };

function totals<Key extends string>(keys: readonly Key[], rows: readonly SummaryRow[], keyOf: (row: SummaryRow) => Key | null) {
  const parts = new Map(keys.map(key => [key, { products: 0, quantity: 0n }]));
  for (const row of rows) {
    const part = parts.get(keyOf(row) as Key);
    if (!part) continue;
    part.products += Number(row.products);
    part.quantity += scaledQuantity(row.quantity ?? "0");
  }
  return Object.fromEntries(keys.map(key => {
    const part = parts.get(key)!;
    return [key, { products: part.products, quantity: decimalQuantity(part.quantity) }];
  })) as Record<Key, Part>;
}

const isAgingStatus = (status: string) => (PRE_SHIPMENT_AGING_STATUSES as readonly string[]).includes(status);
const rowRange = (row: SummaryRow) => isAgingStatus(row.line_status)
  ? agingRange(row.aging_days === null ? null : Number(row.aging_days)) : null;

/**
 * Products (lines) and exact quantities by status and by aging range. The charts cross-filter as in the End to
 * End: the status cards and donuts ignore the status selection and follow the aging one, the aging chart the
 * opposite; the total follows both.
 */
export function summarizePreShipment(rows: readonly SummaryRow[], { status, aging }: Pick<PreShipmentFilters, "status" | "aging">) {
  const ofStatus = (row: SummaryRow) => !status?.length || (status as string[]).includes(row.line_status);
  const ofAging = (row: SummaryRow) => {
    if (!aging?.length) return true;
    const range = rowRange(row);
    return range !== null && aging.includes(range);
  };
  const selected = rows.filter(row => ofStatus(row) && ofAging(row));
  const all = totals(["all"], selected, () => "all").all;
  const waiting = rows.filter(row => ofStatus(row) && isAgingStatus(row.line_status));
  return {
    totalProducts: all.products, totalQuantity: all.quantity,
    byStatus: totals(shipmentLineStatuses, rows.filter(ofAging), row => row.line_status as Status),
    aging: totals(agingKeys, waiting, rowRange),
    agingWithoutSentDate: totals(["none"], waiting.filter(row => row.aging_days === null), () => "none").none,
  };
}

const dayMs = 86_400_000;
/** Days from the PO sent date to today, as the SQL `today - po_sent_date`; null without a sent date. */
const elapsedDays = (sentDate: string | null, today: string) => sentDate
  ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${sentDate.slice(0, 10)}T00:00:00Z`)) / dayMs) : null;

/**
 * Pivot of the exported lines for the Resumo sheet: the dashboard summary of exactly these lines (they already
 * carry the filters and the chart selections) and the aging of each waiting status, with the lines without a sent
 * date as `none`.
 */
export function summarizePreShipmentLines(lines: readonly PreShipmentLine[], today: string) {
  const rows: SummaryRow[] = lines.map(line => ({ line_status: line.status, aging_days: elapsedDays(line.poSentDate, today),
    products: 1, quantity: line.quantity }));
  const agingByStatus = Object.fromEntries(PRE_SHIPMENT_AGING_STATUSES.map(status => [status,
    totals([...agingKeys, "none"] as const, rows.filter(row => row.line_status === status),
      row => row.aging_days === null ? "none" : agingRange(row.aging_days))])) as
    Record<(typeof PRE_SHIPMENT_AGING_STATUSES)[number], Record<PreShipmentAgingRange | "none", Part>>;
  return { ...summarizePreShipment(rows, {}), agingByStatus };
}

export async function queryPreShipmentSummary(pool: Pool, scopes: readonly string[], filters: PreShipmentFilters,
  today = todayInBrasilia()) {
  const { sql, params } = dashboardSql(scopes, filters, today);
  const result = await pool.query<SummaryRow>(`${sql}
  SELECT line_status, aging_days, count(*)::int AS products, sum(line_quantity)::text AS quantity
  FROM dashboard GROUP BY line_status, aging_days`, params);
  return summarizePreShipment(result.rows, filters);
}

export async function queryPreShipmentLines(pool: Pool, scopes: readonly string[], filters: PreShipmentFilters,
  limit: number, offset: number, today = todayInBrasilia()) {
  const { sql, params, param } = dashboardSql(scopes, filters, today);
  const selection: string[] = [];
  if (filters.status?.length) selection.push(`line_status = ANY(${param(filters.status)}::text[])`);
  if (filters.aging?.length) selection.push(agingRangeSql(filters.aging));
  const order = "necessity_date NULLS LAST, normalized_number, po_id, line_number, line_kind, sort_ip_number NULLS LAST, line_id";
  const result = await pool.query<{ total_count: number; lines: PreShipmentLine[] }>(`${sql}, filtered AS MATERIALIZED (
    SELECT * FROM dashboard${selection.length ? ` WHERE ${selection.join(" AND ")}` : ""}
  ), page AS (
    SELECT * FROM filtered ORDER BY ${order} LIMIT ${param(limit)} OFFSET ${param(offset)}
  )
  SELECT (SELECT count(*)::int FROM filtered) AS total_count,
    coalesce((SELECT jsonb_agg(line || jsonb_build_object('status', line_status) ORDER BY ${order}) FROM page), '[]'::jsonb)
      AS lines`, params);
  return { totalCount: Number(result.rows[0]?.total_count ?? 0), lines: result.rows[0]?.lines ?? [] };
}

/**
 * The fields of the form that follow each other: every list (PO, SC, IP, product code and description included), Status, Priority,
 * Direct, the IP distribution and the necessity date. The aging (a chart selection) does not narrow the lists, so the route does
 * not take it.
 */
export const preShipmentOptionsQuery = preShipmentQuery.pick({ status: true, priority: true, direct: true, ip: true, demand: true,
  requester: true, group: true, supplier: true, purpose: true, importers: true, modes: true, purchaseOrder: true, scNumber: true,
  ipNumber: true, productCode: true, productDescription: true, necessityFrom: true, necessityTo: true, necessityDates: true,
  necessityBlank: true }).strict();
export type PreShipmentOptionFilters = z.infer<typeof preShipmentOptionsQuery>;

/** One combination of the form fields among the lines of the scope, with how many lines have it. */
export type PreShipmentOptionRow = {
  demand: string | null; requester: string | null; group: string | null; supplier: string | null; purpose: string | null;
  importer: string | null; mode: string | null; status: string; priority: "priority" | "normal"; necessityDate: string | null;
  lineKind: "ALLOCATION" | "BALANCE"; rowCount: number; purchaseOrder: string | null; scNumber: string | null; ipNumber: string | null;
  productCode: string | null; productDescription: string | null;
};

type OptionDatabaseRow = { demand: string | null; requester: string | null; item_group: string | null; supplier: string | null;
  purpose: string | null; importer: string | null; mode: string | null; status: string; priority: "priority" | "normal";
  necessity_date: string | null; line_kind: "ALLOCATION" | "BALANCE"; option_row_count: number; purchase_order: string | null;
  sc_number: string | null; ip_number: string | null; product_code: string | null; description: string | null };

/**
 * The distinct combinations of the form fields of every line of the scope (the lines of the table, with no filter), one
 * reading of the database whatever the filters: the lists of each request are cut from it in memory. With the PO, SC, IP and
 * product a combination is close to a line (about 8 thousand in the HML), which the API keeps for a few seconds.
 */
export async function queryPreShipmentOptionRows(pool: Pool, scopes: readonly string[], today = todayInBrasilia()):
  Promise<PreShipmentOptionRow[]> {
  const { sql, params } = dashboardSql(scopes, { scNumber: undefined, ipNumber: undefined, purchaseOrder: undefined,
    productCode: undefined, productDescription: undefined }, today);
  const result = await pool.query<OptionDatabaseRow>(`${sql}
  SELECT nullif(btrim(line->>'demand'), '') AS demand, nullif(btrim(line->>'requester'), '') AS requester,
    nullif(btrim(line->>'group'), '') AS item_group, nullif(btrim(line->>'supplier'), '') AS supplier,
    nullif(btrim(line->>'purpose'), '') AS purpose, nullif(btrim(line->>'importer'), '') AS importer,
    nullif(upper(btrim(line->>'mode')), '') AS mode, line_status AS status,
    CASE WHEN line->>'priority' IS NULL THEN 'normal' ELSE 'priority' END AS priority,
    line->>'necessityDate' AS necessity_date, line_kind, count(*)::int AS option_row_count,
    nullif(btrim(line->'purchaseOrder'->>'number'), '') AS purchase_order, nullif(btrim(line->>'scNumber'), '') AS sc_number,
    nullif(btrim(line->'process'->>'ipNumber'), '') AS ip_number, nullif(btrim(line->>'productCode'), '') AS product_code,
    nullif(btrim(line->>'description'), '') AS description
  FROM dashboard GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17`, params);
  return result.rows.map(row => ({ demand: row.demand, requester: row.requester, group: row.item_group, supplier: row.supplier,
    purpose: row.purpose, importer: row.importer, mode: row.mode, status: row.status, priority: row.priority,
    necessityDate: row.necessity_date, lineKind: row.line_kind, rowCount: Number(row.option_row_count),
    purchaseOrder: row.purchase_order, scNumber: row.sc_number, ipNumber: row.ip_number, productCode: row.product_code,
    productDescription: row.description }));
}

const sorted = (values: Iterable<string>) =>
  [...values].sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
const lower = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

/**
 * The options of the lists and of the necessity tree, as in a spreadsheet: each field only has the values of the lines that pass
 * the other fields (PO, SC, IP, product code and description are lists like the others). Its own choice does not narrow it, so it can be widened; the own De/Até of the date does, because the tree
 * only lists the dates inside it. The lists compare as the query does (ignoring case and outer spaces).
 */
export function preShipmentFilterOptions(rows: readonly PreShipmentOptionRow[], filters: PreShipmentOptionFilters) {
  const chosen = (values: readonly string[] | undefined) => new Set((values ?? []).map(lower));
  const lists = { demand: chosen(filters.demand), requester: chosen(filters.requester), group: chosen(filters.group),
    supplier: chosen(filters.supplier), purpose: chosen(filters.purpose), importers: chosen(filters.importers),
    modes: chosen(filters.modes), purchaseOrder: chosen(filters.purchaseOrder), scNumber: chosen(filters.scNumber),
    ipNumber: chosen(filters.ipNumber), productCode: chosen(filters.productCode), productDescription: chosen(filters.productDescription) };
  const direct = new Set(PRE_SHIPMENT_DIRECT_PURPOSES.map(lower));
  const itemsOn = filters.necessityDates !== undefined || filters.necessityBlank === true;
  const { necessityFrom: from, necessityTo: to } = filters;
  type ListKey = keyof typeof lists;
  type Skip = ListKey | "status" | "priority" | "items";
  const keyed = listKeysOf(rows);
  const active = (Object.keys(lists) as ListKey[]).filter(key => lists[key].size > 0);
  const keep = (index: number, skip: Skip) => {
    const row = rows[index];
    const lowered = keyed[index];
    for (const key of active) if (key !== skip && !lists[key].has(lowered[key])) return false;
    const date = row.necessityDate;
    return (skip === "status" || !filters.status?.length || filters.status.includes(row.status as never))
      && (skip === "priority" || !filters.priority || filters.priority === row.priority)
      && (!filters.direct || direct.has(lowered.purpose) === (filters.direct === "direct"))
      && (!filters.ip || (filters.ip === "without") === (row.lineKind === "BALANCE"))
      // A line without date is never inside a De/Até.
      && (!(from || to) || (date !== null && (!from || date >= from) && (!to || date <= to)))
      && (skip === "items" || !itemsOn || (date === null ? filters.necessityBlank === true
        : startsWithAny(date, filters.necessityDates ?? [])));
  };
  const values = (skip: Skip, valueOf: (row: PreShipmentOptionRow) => string | null) => {
    const found = new Set<string>();
    for (let index = 0; index < rows.length; index++) {
      const value = keep(index, skip) ? valueOf(rows[index])?.trim() : null;
      if (value) found.add(value);
    }
    return found;
  };
  const statuses = values("status", row => row.status);
  const priorities = values("priority", row => row.priority);
  const days = new Map<string, number>();
  for (let index = 0; index < rows.length; index++) {
    if (!keep(index, "items")) continue;
    const key = rows[index].necessityDate ?? "";
    days.set(key, (days.get(key) ?? 0) + rows[index].rowCount);
  }
  const blank = days.get("");
  days.delete("");
  return {
    demands: sorted(values("demand", row => row.demand)), requesters: sorted(values("requester", row => row.requester)),
    groups: sorted(values("group", row => row.group)), suppliers: sorted(values("supplier", row => row.supplier)),
    purposes: sorted(values("purpose", row => row.purpose)), importers: sorted(values("importers", row => row.importer)),
    modes: sorted(values("modes", row => row.mode)),
    purchaseOrders: sorted(values("purchaseOrder", row => row.purchaseOrder)), scNumbers: sorted(values("scNumber", row => row.scNumber)),
    ipNumbers: sorted(values("ipNumber", row => row.ipNumber)), productCodes: sorted(values("productCode", row => row.productCode)),
    productDescriptions: sorted(values("productDescription", row => row.productDescription)),
    statuses: shipmentLineStatuses.filter(status => statuses.has(status)),
    priorities: (["priority", "normal"] as const).filter(priority => priorities.has(priority)),
    necessityDates: [...[...days].sort(([left], [right]) => left.localeCompare(right)).map(([value, rowCount]) => ({ value, rowCount })),
      ...(blank ? [{ value: "", rowCount: blank }] : [])],
  };
}

type LowerRow = Record<"demand" | "requester" | "group" | "supplier" | "purpose" | "importers" | "modes" | "purchaseOrder" | "scNumber"
  | "ipNumber" | "productCode" | "productDescription", string>;
const lowered = new WeakMap<readonly PreShipmentOptionRow[], LowerRow[]>();
/** The values of each combination compared in the lists, lower case and trimmed, made once for the rows kept in the cache. */
function listKeysOf(rows: readonly PreShipmentOptionRow[]): LowerRow[] {
  let keys = lowered.get(rows);
  if (!keys) {
    keys = rows.map(row => ({ demand: lower(row.demand), requester: lower(row.requester), group: lower(row.group),
      supplier: lower(row.supplier), purpose: lower(row.purpose), importers: lower(row.importer), modes: lower(row.mode),
      purchaseOrder: lower(row.purchaseOrder), scNumber: lower(row.scNumber), ipNumber: lower(row.ipNumber),
      productCode: lower(row.productCode), productDescription: lower(row.productDescription) }));
    lowered.set(rows, keys);
  }
  return keys;
}

/** How long the combinations read for the lists are reused, and how many scopes are kept (memory is shared with the API). */
const OPTIONS_CACHE_MS = 15_000;
const OPTIONS_CACHE_ENTRIES = 4;

function invalidQuery(request: FastifyRequest, reply: FastifyReply, error: z.ZodError) {
  return reply.code(400).send({ type: "about:blank", title: "Parâmetros inválidos", status: 400,
    detail: "Revise os filtros e a paginação.", instance: request.url.split("?", 1)[0], traceId: request.id,
    code: "INVALID_QUERY", errors: error.flatten().fieldErrors });
}

function cancelled(request: FastifyRequest, reply: FastifyReply) {
  return reply.code(503).send({ type: "about:blank", title: "Requisição cancelada", status: 503,
    detail: "A tela fez uma consulta mais nova antes desta ser processada.", instance: request.url.split("?", 1)[0],
    traceId: request.id, code: "REQUEST_CANCELLED" });
}

/** Aborts when the connection closes before the reply was sent: the screen already replaced the request. */
function clientGone(reply: FastifyReply): AbortSignal {
  const controller = new AbortController();
  reply.raw.once("close", () => { if (!reply.raw.writableFinished) controller.abort(); });
  return controller.signal;
}

/**
 * Pre-shipment dashboard (the BI "Pré Embarque" metrics). The summary and the table recalculate every line of the
 * filters, so they wait in the same gate as the End to End calculations (server.ts shares it).
 */
export async function registerPreShipmentDashboardRoutes(app: FastifyInstance, pool: Pool,
  gate: WorkGate = createWorkGate(E2E_CALCULATION_CONCURRENCY)): Promise<void> {
  const scopesOf = (request: FastifyRequest) => request.authorizationContext?.importerScopes ?? [];
  // The lists follow each other, so the screen asks again at each filter: the combinations of the scope are read once for a few
  // seconds and the lists of each request are cut from them in memory. Requests of the same scope share one reading.
  const readOptionRows = createSharedCache<PreShipmentOptionRow[]>({ ttlMs: OPTIONS_CACHE_MS, maxEntries: OPTIONS_CACHE_ENTRIES });

  app.get("/api/v1/reports/pre-shipment/summary", { config: permissionConfig("purchase-orders.read") }, async (request, reply) => {
    const parsed = preShipmentQuery.strict().safeParse(request.query);
    if (!parsed.success) return invalidQuery(request, reply, parsed.error);
    let result;
    try {
      result = await gate.run(() => queryPreShipmentSummary(pool, scopesOf(request), parsed.data), clientGone(reply));
    } catch (error) {
      if (error instanceof WorkCancelledError) return cancelled(request, reply);
      throw error;
    }
    reply.header("Cache-Control", "no-store");
    return result;
  });

  app.get("/api/v1/reports/pre-shipment/lines", { config: permissionConfig("purchase-orders.read") }, async (request, reply) => {
    const parsed = linesQuery.safeParse(request.query);
    if (!parsed.success) return invalidQuery(request, reply, parsed.error);
    const { page, pageSize, ...filters } = parsed.data;
    let result;
    try {
      result = await gate.run(() => queryPreShipmentLines(pool, scopesOf(request), filters, pageSize, (page - 1) * pageSize),
        clientGone(reply));
    } catch (error) {
      if (error instanceof WorkCancelledError) return cancelled(request, reply);
      throw error;
    }
    reply.header("Cache-Control", "no-store");
    return { page, pageSize, ...result };
  });

  app.get("/api/v1/reports/pre-shipment/filter-options", { config: permissionConfig("purchase-orders.read") },
    async (request, reply) => {
      const parsed = preShipmentOptionsQuery.safeParse(request.query);
      if (!parsed.success) return invalidQuery(request, reply, parsed.error);
      const scopes = scopesOf(request);
      const today = todayInBrasilia();
      let rows;
      try {
        rows = await readOptionRows.get(JSON.stringify([today, [...new Set(scopes)].sort()]),
          signal => gate.run(() => queryPreShipmentOptionRows(pool, scopes, today), signal), clientGone(reply));
      } catch (error) {
        if (error instanceof WorkCancelledError) return cancelled(request, reply);
        throw error;
      }
      reply.header("Cache-Control", "no-store");
      return preShipmentFilterOptions(rows, parsed.data);
    });
}
