import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { permissionConfig } from "./authorization.js";
import { loadE2eTargetSets } from "./e2e-targets.js";
import { createWorkGate, WorkCancelledError, type WorkGate } from "./work-gate.js";
import { createSharedCache } from "./shared-cache.js";
import { dateItemsParam, startsWithAny } from "./date-items.js";
import { calculateE2e, calculateFollowup, E2E_DELAY_RANGES, E2E_STAGE_CODES, e2eDeadlineStatus, e2eDelayRange,
  e2eTargetSetFor, todayInBrasilia, type E2eDeadlineStatus, type E2eDelayRange, type E2eStageCode } from "./followup-calculations.js";

type Row = Record<string, unknown>;

/**
 * Status of a product line: its IP shipment status. The balance without IP waits for production, as in the Follow Up
 * and the BI "Waiting Production" (user decision of 2026-11-13); the IP filter tells it apart from the allocations.
 */
export const shipmentLineStatuses = ["AGUARDANDO PRODUÇÃO", "AGUARDANDO EMBARQUE",
  "AGUARDANDO CHEGADA", "DESEMBARAÇO", "ENTREGUE", "CANCELADO"] as const;
/** Status of the balance without IP. */
export const BALANCE_STATUS = "AGUARDANDO PRODUÇÃO" satisfies (typeof shipmentLineStatuses)[number];
/** Lines with an IP (the allocations) or only the balance without IP. */
export const LINE_IP_FILTERS = ["with", "without"] as const;

export type ShipmentLineFilters = {
  /** Parts of the importer, PO number, IP number and product code or description (the product lines screen). */
  importer?: string; purchaseOrder?: string; ipNumber?: string; product?: string;
  /** Any of the statuses. */
  status?: (typeof shipmentLineStatuses)[number][]; etaFrom?: string; etaTo?: string; situation: "open" | "all";
  /** Only the lines with an IP or only the balance without IP. */
  ip?: (typeof LINE_IP_FILTERS)[number];
  /**
   * Any of the values (exact, ignoring case and outer spaces): group and purpose of the PO product, importers,
   * PO numbers, IP numbers and product codes (the End to End screen); and the necessity period.
   */
  group?: string[]; purpose?: string[]; importers?: string[]; purchaseOrders?: string[]; ipNumbers?: string[];
  productCodes?: string[]; necessityFrom?: string; necessityTo?: string;
  /**
   * The items chosen in the date tree of the necessity and of the ETA (docs/PLANO_FILTRO_DATA_HIERARQUICO.md): year, month or day
   * prefixes, and whether the lines without date pass too. `[]` is the tree with no item chosen, which keeps no line; absent is no filter.
   */
  necessityDates?: string[]; necessityBlank?: boolean; etaDates?: string[]; etaBlank?: boolean;
  /** E2E stage: the lines now in it (`current`) or those that already have its actual date (`reached`). */
  stage?: E2eStageCode; view?: "current" | "reached"; late?: "true";
  /** Any of the total End to End delay statuses (Power BI in_time_late) of the line. */
  deadline?: E2eDeadlineStatus[];
  /** Any of the ranges of the total End to End delay (Power BI "Faixa de atraso total") of the line. */
  delayRange?: E2eDelayRange[];
  /** Demand type and transport mode of the End to End scenario; lines without them pass only when unset. */
  demandType?: "mts" | "notMts"; modal?: "sea" | "air";
};

// IP columns repeated on every product line. Costs stay on the IP: repeating them per
// product would duplicate the shipment totals.
const processLineColumns = ["id", "ip_number", "importer", "record_status", "lifecycle_status", "logistics_status",
  "priority", "ip_totvs_date", "transport_mode", "incoterm", "broker", "port_loading", "port_discharge", "etd",
  "actual_port_departure_date", "bl_number", "bl_date", "eta_confirmed", "arrival_date", "duimp_number", "duimp_date",
  "customs_channel", "clearance_date", "ete_confirmed", "nf_request_date", "delivery_date", "container_number",
  "container_type", "forwarder", "documents_ok_date", "storage_due_override"];

const camelKey = (key: string) => key.replace(/_([a-z])/gu, (_, letter: string) => letter.toUpperCase());

function processView(process: unknown): Row | null {
  if (!process || typeof process !== "object") return null;
  const source = process as Row;
  return Object.fromEntries(processLineColumns.filter(column => column in source)
    .map(column => [camelKey(column), source[column]]));
}

/** Statuses an IP can have: the same as the product lines. */
export const processStatuses = shipmentLineStatuses;

/**
 * SQL for the status calculated from the IP dates and its informed status. It mirrors shipmentStatus() in
 * followup-calculations.ts so filters select what the API labels; the HML integration
 * test checks the parity.
 */
export function shipmentStatusSql(process: string): string {
  const identifier = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/u;
  if (!identifier.test(process)) {
    throw new Error("Identificador SQL inválido para o status do IP.");
  }
  return `CASE WHEN upper(btrim(coalesce(${process}.logistics_status, ''))) IN ('CANCELLED', 'CANCELED', 'CANCELADO') THEN 'CANCELADO'
      WHEN ${process}.delivery_date IS NOT NULL THEN 'ENTREGUE'
      WHEN ${process}.bl_date IS NULL AND ${process}.arrival_date IS NULL
        AND upper(btrim(coalesce(${process}.logistics_status, ''))) = 'WAITING PRODUCTION' THEN 'AGUARDANDO PRODUÇÃO'
      WHEN ${process}.bl_date IS NULL THEN 'AGUARDANDO EMBARQUE'
      WHEN ${process}.arrival_date IS NULL THEN 'AGUARDANDO CHEGADA'
      ELSE 'DESEMBARAÇO' END`;
}

/** SQL condition: `column` equals any value of the text array parameter `index`, ignoring case and outer spaces. */
const anyValue = (column: string, index: number) =>
  `($${index}::text[] IS NULL OR lower(btrim(coalesce(${column}, ''))) IN (SELECT lower(value) FROM unnest($${index}::text[]) AS value))`;

/** The product lines before any filter: one per active allocation plus the balance without IP. */
const lineSourceSql = `WITH balance AS (
    SELECT item.id AS item_id,
           item.ordered_quantity - coalesce(sum(a.quantity) FILTER (WHERE a.status = 'ACTIVE'), 0) AS remaining
    FROM procurement.purchase_order_item AS item
    LEFT JOIN procurement.po_item_allocation AS a ON a.purchase_order_item_id = item.id
    GROUP BY item.id
  ), lines AS (
    SELECT a.id AS line_id, 'ALLOCATION'::text AS line_kind, a.purchase_order_item_id AS item_id,
           a.process_id, a.quantity AS line_quantity, a.factory_ship_date
    FROM procurement.po_item_allocation AS a WHERE a.status = 'ACTIVE'
    UNION ALL
    SELECT b.item_id, 'BALANCE', b.item_id, NULL::uuid, b.remaining, NULL::date
    FROM balance AS b WHERE b.remaining > 0
  )`;

/** The status of the line: the balance without IP waits for production, an allocation has the status of its IP. */
const lineStatusSql = `CASE WHEN l.line_kind = 'BALANCE' THEN '${BALANCE_STATUS}' ELSE ${shipmentStatusSql("p")} END`;
/** The ETA of the line: the confirmed one or, without it, the ETD plus the transit of the transport mode; none without IP. */
const lineEtaSql = `CASE WHEN p.id IS NULL THEN NULL ELSE coalesce(p.eta_confirmed,
        CASE WHEN nullif(btrim(p.transport_mode), '') IS NULL THEN NULL
          WHEN upper(btrim(p.transport_mode)) IN ('SEA', 'MARITIMO', 'MARÍTIMO') THEN p.etd + 55
          ELSE p.etd + 10 END) END`;
/** The lines of the importers of the user: the allocations of active and closed POs and the balance of the active ones. */
const lineScopeSql = `po.importer = ANY($1::text[])
      AND (l.line_kind = 'ALLOCATION' AND po.lifecycle_status IN ('ACTIVE', 'CLOSED')
        OR l.line_kind = 'BALANCE' AND po.lifecycle_status = 'ACTIVE'
          AND upper(coalesce(item.source_status, '')) NOT IN ('CANCELLED', 'CANCELED'))`;

/**
 * SQL condition of the items of a date tree: `datesParam` is the prefixes (null when the tree is off) and `blankParam` whether the
 * lines without date pass. Off (no prefixes, no blank) keeps every line; no item chosen (`[]`) keeps none.
 */
const dateItemsSql = (column: string, datesParam: number, blankParam: number) =>
  `($${datesParam}::text[] IS NULL AND NOT $${blankParam}::boolean
        OR ${column} IS NULL AND $${blankParam}::boolean
        OR ${column} IS NOT NULL AND EXISTS (SELECT 1 FROM unnest($${datesParam}::text[]) AS prefix WHERE to_char(${column}, 'YYYY-MM-DD') LIKE prefix || '%'))`;

const linesSql = `${lineSourceSql}, enriched AS MATERIALIZED (
    SELECT l.line_id, l.line_kind, l.line_quantity, l.factory_ship_date, item.line_number, po.id AS po_id,
      po.normalized_number, p.ip_number AS sort_ip_number,
      ${lineStatusSql} AS line_status, ${lineEtaSql} AS line_eta,
      jsonb_build_object('id', po.id, 'number', po.external_number, 'importer', po.importer,
        'supplierText', coalesce(supplier.code, po.supplier_text), 'analyst', po.analyst, 'siNumber', po.si_number,
        'orderDate', coalesce(po.order_date, CASE WHEN po.source_kind = 'MANUAL_TOTVS_REFERENCE'
          THEN (po.created_at AT TIME ZONE 'America/Sao_Paulo')::date END)) AS purchase_order,
      jsonb_build_object('id', item.id, 'lineNumber', item.line_number, 'productCode', item.product_code,
        'description', item.description, 'orderedQuantity', item.ordered_quantity::text, 'unit', item.unit,
        'unitPrice', item.unit_price::text, 'currencyCode', item.currency_code, 'ncm', item.ncm,
        'priority', item.priority, 'requester', item.requester, 'scNumber', item.sc_number,
        'demand', item.demand, 'demandType', po.demand_type, 'purpose', item.purpose, 'costCenter', item.cost_center, 'draftPo', item.draft_po,
        'category', item.category, 'group', to_jsonb(item)->>'item_group', 'remarks', item.remarks,
        'necessityDate', item.necessity_date, 'scApprovalDate', item.sc_approval_date,
        'poApprovalDate', item.po_approval_date, 'poSentDate', item.po_sent_date,
        'commercialPlanReceivedDate', item.commercial_plan_received_date, 'mrpCompletedDate', item.mrp_completed_date,
        'targetMrpDays', item.target_mrp_days, 'targetOrderDays', item.target_order_days,
        'targetShipmentDays', item.target_shipment_days, 'targetPortDays', item.target_port_days,
        'targetTransitDays', item.target_transit_days, 'targetCustomsDays', item.target_customs_days,
        'sourceStatus', item.source_status) AS item,
      CASE WHEN p.id IS NULL THEN NULL ELSE to_jsonb(p) END AS process
    FROM lines AS l
    JOIN procurement.purchase_order_item AS item ON item.id = l.item_id
    JOIN procurement.purchase_order AS po ON po.id = item.purchase_order_id
    LEFT JOIN catalog.entry AS supplier ON supplier.id = po.supplier_entry_id
    LEFT JOIN imports.import_process AS p ON p.id = l.process_id
    WHERE ${lineScopeSql}
      AND ($2::text IS NULL OR strpos(lower(po.importer), lower($2)) > 0)
      AND ($3::text IS NULL OR strpos(po.normalized_number, upper($3)) > 0)
      AND ($4::text IS NULL OR strpos(lower(coalesce(p.ip_number, '')), lower($4)) > 0)
      AND ($5::text IS NULL OR strpos(lower(item.product_code), lower($5)) > 0
        OR strpos(lower(item.description), lower($5)) > 0)
      AND ${anyValue("to_jsonb(item)->>'item_group'", 10)} AND ${anyValue("item.purpose", 11)}
      AND ($12::date IS NULL OR item.necessity_date >= $12::date)
      AND ($13::date IS NULL OR item.necessity_date <= $13::date)
      AND ${dateItemsSql("item.necessity_date", 19, 20)}
      AND ${anyValue("po.importer", 14)} AND ${anyValue("po.external_number", 15)}
      AND ${anyValue("p.ip_number", 16)} AND ${anyValue("item.product_code", 17)}
      AND ($18::text IS NULL OR ($18::text = 'without') = (l.line_kind = 'BALANCE'))
  ), filtered AS MATERIALIZED (
    SELECT * FROM enriched
    WHERE ($6::text[] IS NULL OR line_status = ANY($6::text[]))
      AND ($7::date IS NULL OR line_eta >= $7::date) AND ($8::date IS NULL OR line_eta <= $8::date)
      AND ${dateItemsSql("line_eta", 21, 22)}
      AND ($9::text = 'all' OR line_status NOT IN ('ENTREGUE', 'CANCELADO'))
  ), page AS (
    SELECT * FROM filtered
    ORDER BY normalized_number, po_id, line_number, line_kind, sort_ip_number NULLS LAST, line_id
    LIMIT $23 OFFSET $24
  )
  SELECT (SELECT count(*)::int FROM filtered) AS total_count,
    coalesce(jsonb_agg(jsonb_build_object('line_id', page.line_id, 'line_kind', page.line_kind,
      'line_quantity', page.line_quantity::text, 'factory_ship_date', page.factory_ship_date,
      'line_status', page.line_status, 'purchase_order', page.purchase_order, 'item', page.item,
      'process', page.process)
      ORDER BY page.normalized_number, page.po_id, page.line_number, page.line_kind,
        page.sort_ip_number NULLS LAST, page.line_id) FILTER (WHERE page.line_id IS NOT NULL), '[]'::jsonb) AS items
  FROM page`;

export type ShipmentLine = Awaited<ReturnType<typeof calculateLines>>[number];
type LineE2e = ReturnType<typeof calculateE2e>;

const lineE2e = (line: ShipmentLine) => (line.calculated as { e2e?: LineE2e | null }).e2e ?? null;
const inFlow = (line: ShipmentLine) => (line.calculated as { status?: unknown }).status !== "CANCELADO";
const overviewStatuses = shipmentLineStatuses.slice(0, -1) as readonly Exclude<(typeof shipmentLineStatuses)[number], "CANCELADO">[];
const deadlineStatuses = ["onTime", "onLimit", "late", "noData"] as const satisfies readonly E2eDeadlineStatus[];
const quantityScale = 100_000_000n; // procurement quantities are numeric(24,8)

export function scaledQuantity(value: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,8}))?$/.exec(value);
  if (!match) throw new Error("Quantidade inválida no resumo End to End.");
  return BigInt(match[1]) * quantityScale + BigInt((match[2] ?? "").padEnd(8, "0"));
}

export function decimalQuantity(value: bigint): string {
  const fraction = String(value % quantityScale).padStart(8, "0").replace(/0+$/u, "");
  return `${value / quantityScale}${fraction ? `.${fraction}` : ""}`;
}

/**
 * Whether a line passes the E2E stage filters. `current`: the line is now in the stage (and
 * late there). `reached`: the stage already has its actual date (and had a delay); without a
 * stage, any stage with a delay. Cancelled lines never pass.
 */
export function matchesE2eStage(line: ShipmentLine, { stage, view = "current", late }: ShipmentLineFilters): boolean {
  const e2e = lineE2e(line);
  if (!e2e || !inFlow(line)) return false;
  if (view === "current") return (!stage || e2e.currentStage === stage) && (!late || e2e.currentStageLate);
  if (!stage) return !late || e2e.bottleneck !== null;
  return e2e.stages[stage].source === "actual" && (!late || (e2e.stages[stage].delayDays ?? 0) > 0);
}

/** Whether a line has any of the requested total deadline statuses. Cancelled lines never pass a deadline filter. */
function matchesDeadline(line: ShipmentLine, deadline: readonly E2eDeadlineStatus[] | undefined): boolean {
  return !deadline?.length || (inFlow(line) && deadline.includes(e2eDeadlineStatus(lineE2e(line))));
}

/** Whether a line has the demand type and transport mode of the chosen scenario. */
function matchesScenario(line: ShipmentLine, { demandType, modal }: Pick<ShipmentLineFilters, "demandType" | "modal">): boolean {
  if (!demandType && !modal) return true;
  const e2e = lineE2e(line);
  if (!e2e || !inFlow(line)) return false;
  return (!demandType || e2e.demandType === demandType) && (!modal || e2e.air === (modal === "air"));
}

/** Whether a line has the requested total delay range. Cancelled lines never pass a delay range filter. */
function matchesDelayRange(line: ShipmentLine, delayRange: readonly E2eDelayRange[] | undefined): boolean {
  return !delayRange?.length || (inFlow(line) && delayRange.includes(e2eDelayRange(lineE2e(line))));
}

const lineStatus = (line: ShipmentLine) => (line.calculated as { status: string }).status;

/** Exact item quantity and line count per key, every key present in the given order. */
function quantityTotals<Key extends string>(keys: readonly Key[], lines: ShipmentLine[], keyOf: (line: ShipmentLine) => Key) {
  const totals = new Map(keys.map(key => [key, { quantity: 0n, lines: 0 }]));
  for (const line of lines) {
    const part = totals.get(keyOf(line))!;
    part.quantity += scaledQuantity(line.quantity);
    part.lines += 1;
  }
  return Object.fromEntries(keys.map(key => {
    const part = totals.get(key)!;
    return [key, { quantity: decimalQuantity(part.quantity), lines: part.lines }];
  })) as Record<Key, { quantity: string; lines: number }>;
}

type RupturePart = { pos: number; quantity: string };
type RuptureBlock = RupturePart & { shipped: RupturePart; notShipped: RupturePart; notMts: RupturePart };

/** Distinct POs and exact item quantity of some lines. */
function rupturePart(lines: ShipmentLine[]): RupturePart {
  return { pos: new Set(lines.map(line => line.purchaseOrder.id)).size,
    quantity: decimalQuantity(lines.reduce((sum, line) => sum + scaledQuantity(line.quantity), 0n)) };
}

/** A block of the Power BI "Card Rupture": shipped is on water only; clearance and delivered are in neither column. */
function ruptureBlock(lines: ShipmentLine[]): RuptureBlock {
  return { ...rupturePart(lines),
    shipped: rupturePart(lines.filter(line => lineStatus(line) === "AGUARDANDO CHEGADA")),
    notShipped: rupturePart(lines.filter(line => ["AGUARDANDO PRODUÇÃO", "AGUARDANDO EMBARQUE"].includes(lineStatus(line)))),
    notMts: rupturePart(lines.filter(line => lineE2e(line)?.demandType !== "mts")) };
}

/** One block per total deadline status and the total; a PO in two statuses counts once in the total. */
function ruptureTotals(lines: ShipmentLine[]) {
  const blocks = deadlineStatuses.map(status =>
    [status, ruptureBlock(lines.filter(line => e2eDeadlineStatus(lineE2e(line)) === status))] as const);
  return Object.fromEntries([...blocks, ["total", ruptureBlock(lines)] as const]) as
    Record<E2eDeadlineStatus | "total", RuptureBlock>;
}

/**
 * Lines in each E2E stage and lines that already passed it, with the late ones, for the animated flow,
 * the item quantities by line status, by total deadline status and by total delay range, and the
 * Status Rupture card.
 * - The demand type and transport mode filter everything.
 * - The charts show the lines of the table: they follow the stage, the view and the late toggle,
 *   which the stage cards ignore so that they keep the count of every stage.
 * - The charts cross-filter: each one ignores its own filter (status, deadline or delay range) and
 *   follows the others (Status Rupture splits by deadline, as the donut); the stage cards follow all of them.
 */
export function summarizeE2eStages(lines: ShipmentLine[], filters: Partial<ShipmentLineFilters> = {}) {
  const { status, deadline, delayRange, stage, view, late } = filters;
  const flow = lines.filter(line => inFlow(line) && matchesScenario(line, filters));
  const ofTable = (line: ShipmentLine) => (!stage && !late) || matchesE2eStage(line, { situation: "all", stage, view, late });
  const charts = flow.filter(ofTable);
  const ofStatus = (line: ShipmentLine) => !status?.length || (status as string[]).includes(lineStatus(line));
  const ofDeadline = (line: ShipmentLine) => matchesDeadline(line, deadline);
  const ofDelayRange = (line: ShipmentLine) => matchesDelayRange(line, delayRange);
  const selected = flow.filter(line => ofStatus(line) && ofDeadline(line) && ofDelayRange(line));
  const stages = Object.fromEntries(E2E_STAGE_CODES.map(stage => {
    const count = (view: "current" | "reached", late?: "true") =>
      selected.filter(line => matchesE2eStage(line, { situation: "all", stage, view, late })).length;
    return [stage, { current: count("current"), currentLate: count("current", "true"),
      reached: count("reached"), reachedLate: count("reached", "true") }];
  })) as Record<E2eStageCode, { current: number; currentLate: number; reached: number; reachedLate: number }>;
  const byDeadlineLines = charts.filter(line => ofStatus(line) && ofDelayRange(line));
  const delivered = selected.filter(line => { const e2e = lineE2e(line); return e2e !== null && e2e.currentStage === null; }).length;
  return { totalCount: selected.length, delivered, stages, overview: {
    byStatus: quantityTotals(overviewStatuses, charts.filter(line => ofDeadline(line) && ofDelayRange(line)),
      line => lineStatus(line) as typeof overviewStatuses[number]),
    byDeadline: quantityTotals(deadlineStatuses, byDeadlineLines, line => e2eDeadlineStatus(lineE2e(line))),
    byDelayRange: quantityTotals(E2E_DELAY_RANGES, charts.filter(line => ofStatus(line) && ofDeadline(line)),
      line => e2eDelayRange(lineE2e(line))),
    rupture: ruptureTotals(byDeadlineLines),
  } };
}

/** A delivered or cancelled status among the chosen ones asks for closed lines, so it overrides the open lines default. */
export function lineSituation({ status, situation }: Pick<ShipmentLineFilters, "status" | "situation">): "open" | "all" {
  return status?.includes("ENTREGUE") || status?.includes("CANCELADO") ? "all" : situation;
}

const values = (list: readonly string[] | undefined) => list?.length ? list : null;

async function queryLineRows(pool: Pool, scopes: readonly string[], filters: ShipmentLineFilters,
  limit: number | null, offset: number) {
  const result = await pool.query<{ total_count: number; items: Row[] }>(linesSql, [scopes,
    filters.importer || null, filters.purchaseOrder || null, filters.ipNumber || null, filters.product || null,
    values(filters.status), filters.etaFrom ?? null, filters.etaTo ?? null, lineSituation(filters),
    values(filters.group), values(filters.purpose), filters.necessityFrom ?? null, filters.necessityTo ?? null,
    values(filters.importers), values(filters.purchaseOrders), values(filters.ipNumbers), values(filters.productCodes),
    filters.ip ?? null, filters.necessityDates ?? null, filters.necessityBlank === true, filters.etaDates ?? null,
    filters.etaBlank === true, limit, offset]);
  return { totalCount: Number(result.rows[0]?.total_count ?? 0), rows: result.rows[0]?.items ?? [] };
}

/**
 * Product lines (one per active allocation plus the balance without IP) with their IP data.
 * The E2E stage, deadline, delay range and scenario filters depend on the calculation, so with
 * them every line is calculated before paging.
 */
export async function queryShipmentLines(pool: Pool, scopes: readonly string[], filters: ShipmentLineFilters,
  limit: number, offset: number) {
  if (!filters.stage && !filters.late && !filters.deadline?.length && !filters.delayRange?.length && !filters.demandType
    && !filters.modal) {
    const { totalCount, rows } = await queryLineRows(pool, scopes, filters, limit, offset);
    return { totalCount, lines: await calculateLines(pool, rows) };
  }
  const { rows } = await queryLineRows(pool, scopes, filters, null, 0);
  const lines = (await calculateLines(pool, rows))
    .filter(line => matchesE2eStage(line, filters) && matchesDeadline(line, filters.deadline)
      && matchesDelayRange(line, filters.delayRange) && matchesScenario(line, filters));
  return { totalCount: lines.length, lines: lines.slice(offset, offset + limit) };
}

/** Every product line matching the database filters, calculated, in the order of the product lines screen. */
export async function queryAllShipmentLines(pool: Pool, scopes: readonly string[], filters: ShipmentLineFilters) {
  const { rows } = await queryLineRows(pool, scopes, filters, null, 0);
  return calculateLines(pool, rows);
}

/** The fields of the End to End filter form, which narrow each other's lists; the chart selections and the text parts do not. */
const optionKeys = { status: true, ip: true, situation: true, group: true, purpose: true, importers: true, purchaseOrders: true,
  ipNumbers: true, productCodes: true, necessityFrom: true, necessityTo: true, necessityDates: true, necessityBlank: true,
  etaFrom: true, etaTo: true, etaDates: true, etaBlank: true } as const;
export type E2eOptionFilters = Pick<ShipmentLineFilters, keyof typeof optionKeys>;

/** One combination of the form fields among the lines of the scope, with how many lines have it. */
export type E2eOptionRow = { purchaseOrder: string | null; importer: string | null; productCode: string | null;
  description: string | null; ipNumber: string | null; status: string; group: string | null; purpose: string | null;
  necessityDate: string | null; eta: string | null; lineKind: "ALLOCATION" | "BALANCE"; rowCount: number };

type OptionDatabaseRow = { purchase_order: string | null; importer: string | null; product_code: string | null;
  description: string | null; ip_number: string | null; status: string; item_group: string | null; purpose: string | null;
  necessity_date: string | null; eta: string | null; line_kind: "ALLOCATION" | "BALANCE"; option_row_count: number };

// The distinct combinations of the form fields of every line of the scope, with no filter: one reading of the database whatever
// the filters, from which the lists of each request are cut in memory. With the PO, IP and product a combination is close to a
// line (about 7.5 thousand in the HML), which the API keeps for a few seconds.
const optionRowsSql = `${lineSourceSql}
  SELECT nullif(btrim(po.external_number), '') AS purchase_order, nullif(btrim(po.importer), '') AS importer,
    nullif(btrim(item.product_code), '') AS product_code, nullif(btrim(item.description), '') AS description,
    nullif(btrim(p.ip_number), '') AS ip_number, ${lineStatusSql} AS status,
    nullif(btrim(to_jsonb(item)->>'item_group'), '') AS item_group, nullif(btrim(item.purpose), '') AS purpose,
    to_char(item.necessity_date, 'YYYY-MM-DD') AS necessity_date, to_char(${lineEtaSql}, 'YYYY-MM-DD') AS eta,
    l.line_kind, count(*)::int AS option_row_count
  FROM lines AS l
  JOIN procurement.purchase_order_item AS item ON item.id = l.item_id
  JOIN procurement.purchase_order AS po ON po.id = item.purchase_order_id
  LEFT JOIN imports.import_process AS p ON p.id = l.process_id
  WHERE ${lineScopeSql}
  GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11`;

export async function queryE2eOptionRows(pool: Pool, scopes: readonly string[]): Promise<E2eOptionRow[]> {
  const result = await pool.query<OptionDatabaseRow>(optionRowsSql, [scopes]);
  return result.rows.map(row => ({ purchaseOrder: row.purchase_order, importer: row.importer, productCode: row.product_code,
    description: row.description, ipNumber: row.ip_number, status: row.status, group: row.item_group, purpose: row.purpose,
    necessityDate: row.necessity_date, eta: row.eta, lineKind: row.line_kind, rowCount: Number(row.option_row_count) }));
}

const byText = (a: string, b: string) => a.localeCompare(b, "pt-BR", { numeric: true });
const lower = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

type ListKey = "group" | "purpose" | "importers" | "purchaseOrders" | "ipNumbers" | "productCodes";
const lowered = new WeakMap<readonly E2eOptionRow[], Record<ListKey, string>[]>();
/** The values of each combination compared in the lists, lower case and trimmed, made once for the rows kept in the cache. */
function listKeysOf(rows: readonly E2eOptionRow[]): Record<ListKey, string>[] {
  let keys = lowered.get(rows);
  if (!keys) {
    keys = rows.map(row => ({ group: lower(row.group), purpose: lower(row.purpose), importers: lower(row.importer),
      purchaseOrders: lower(row.purchaseOrder), ipNumbers: lower(row.ipNumber), productCodes: lower(row.productCode) }));
    lowered.set(rows, keys);
  }
  return keys;
}

/**
 * The options of the lists, the products and the necessity and ETA trees, as in a spreadsheet: each field only has the values of the
 * lines that pass the other fields. Its own choice does not narrow it, so it can be widened; the own De/Até of a date does, because
 * its tree only lists the dates inside it. The lists compare as the query does (ignoring case and outer spaces) and the situation
 * is the one the status implies (`lineSituation`), except for the status list, which always offers every status.
 */
export function e2eFilterOptions(rows: readonly E2eOptionRow[], filters: E2eOptionFilters) {
  const chosen = (values: readonly string[] | undefined) => new Set((values ?? []).map(lower));
  const lists: Record<ListKey, Set<string>> = { group: chosen(filters.group), purpose: chosen(filters.purpose),
    importers: chosen(filters.importers), purchaseOrders: chosen(filters.purchaseOrders), ipNumbers: chosen(filters.ipNumbers),
    productCodes: chosen(filters.productCodes) };
  const active = (Object.keys(lists) as ListKey[]).filter(key => lists[key].size > 0);
  const open = lineSituation({ status: filters.status, situation: filters.situation ?? "open" }) === "open";
  const dates = {
    necessity: { on: filters.necessityDates !== undefined || filters.necessityBlank === true, items: filters.necessityDates ?? [],
      blank: filters.necessityBlank === true, from: filters.necessityFrom, to: filters.necessityTo },
    eta: { on: filters.etaDates !== undefined || filters.etaBlank === true, items: filters.etaDates ?? [],
      blank: filters.etaBlank === true, from: filters.etaFrom, to: filters.etaTo },
  };
  type Skip = ListKey | "status" | "necessity" | "eta";
  const keyed = listKeysOf(rows);
  const passes = (date: string | null, filter: typeof dates.necessity, skipItems: boolean) =>
    // A line without date is never inside a De/Até.
    (!(filter.from || filter.to) || (date !== null && (!filter.from || date >= filter.from) && (!filter.to || date <= filter.to)))
    && (skipItems || !filter.on || (date === null ? filter.blank : startsWithAny(date, filter.items)));
  const keep = (index: number, skip: Skip) => {
    const row = rows[index];
    for (const key of active) if (key !== skip && !lists[key].has(keyed[index][key])) return false;
    return (skip === "status" || ((!filters.status?.length || filters.status.includes(row.status as never))
        && (!open || (row.status !== "ENTREGUE" && row.status !== "CANCELADO"))))
      && (!filters.ip || (filters.ip === "without") === (row.lineKind === "BALANCE"))
      && passes(row.necessityDate, dates.necessity, skip === "necessity")
      && passes(row.eta, dates.eta, skip === "eta");
  };
  const values = (skip: Skip, valueOf: (row: E2eOptionRow) => string | null) => {
    const found = new Set<string>();
    for (let index = 0; index < rows.length; index++) {
      const value = keep(index, skip) ? valueOf(rows[index])?.trim() : null;
      if (value) found.add(value);
    }
    return found;
  };
  const statuses = values("status", row => row.status);
  const tree = (skip: "necessity" | "eta", dateOf: (row: E2eOptionRow) => string | null) => {
    const days = new Map<string, number>();
    for (let index = 0; index < rows.length; index++) {
      if (!keep(index, skip)) continue;
      const key = dateOf(rows[index]) ?? "";
      days.set(key, (days.get(key) ?? 0) + rows[index].rowCount);
    }
    const blank = days.get("");
    days.delete("");
    return [...[...days].sort(([left], [right]) => left.localeCompare(right)).map(([value, rowCount]) => ({ value, rowCount })),
      ...(blank ? [{ value: "", rowCount: blank }] : [])];
  };
  const products = new Map<string, string | null>();
  for (let index = 0; index < rows.length; index++) {
    const code = rows[index].productCode?.trim();
    if (!code || !keep(index, "productCodes")) continue;
    // One description per code: the first in order of text, as the product list always showed it.
    const description = rows[index].description?.trim() || null;
    const known = products.get(code);
    if (known === undefined || (description !== null && (known === null || byText(description, known) < 0))) products.set(code, description);
  }
  const sorted = (found: Iterable<string>) => [...found].sort(byText);
  return {
    groups: sorted(values("group", row => row.group)), purposes: sorted(values("purpose", row => row.purpose)),
    importers: sorted(values("importers", row => row.importer)),
    purchaseOrders: sorted(values("purchaseOrders", row => row.purchaseOrder)),
    ipNumbers: sorted(values("ipNumbers", row => row.ipNumber)),
    products: [...products].sort(([left], [right]) => byText(left, right)).map(([code, description]) => ({ code, description })),
    statuses: shipmentLineStatuses.filter(status => statuses.has(status)),
    necessityDates: tree("necessity", row => row.necessityDate), etaDates: tree("eta", row => row.eta),
  };
}

/**
 * Every line matching the filters, summarized by E2E stage. The status chart ignores the status
 * filter, so the database returns every status (in the situation the status implies) and the summary
 * applies it to the calculated status.
 */
export async function queryE2eStageSummary(pool: Pool, scopes: readonly string[], filters: ShipmentLineFilters) {
  const { rows } = await queryLineRows(pool, scopes, { ...filters, status: undefined, situation: lineSituation(filters) },
    null, 0);
  return summarizeE2eStages(await calculateLines(pool, rows), filters);
}

async function calculateLines(pool: Pool, rows: Row[]) {
  const processIds = [...new Set(rows.map(row => (row.process as Row | null)?.id).filter((id): id is string =>
    typeof id === "string"))];
  const documents = processIds.length ? (await pool.query<Row>(`SELECT * FROM imports.process_document
    WHERE process_id = ANY($1::uuid[]) AND status = 'ACTIVE'`, [processIds])).rows
    .map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [camelKey(key), value]))) : [];
  const targetSets = await loadE2eTargetSets(pool);
  const today = todayInBrasilia();
  return rows.map(row => {
    const process = processView(row.process);
    const item = row.item as Row;
    const quantity = String(row.line_quantity);
    const factoryShipDate = (row.factory_ship_date as string | null) ?? null;
    const calculated: Row = process
      ? calculateFollowup({ ...item, allocationQuantity: quantity, actualFactoryShipDate: factoryShipDate }, process,
        documents.filter(document => document.processId === process.id), today, targetSets)
      // The balance without IP still runs the stages up to the HQ shipment deadline.
      : { status: BALANCE_STATUS, e2e: calculateE2e(item, {}, BALANCE_STATUS,
        e2eTargetSetFor(targetSets, item.necessityDate, today), null, today) };
    return {
      lineId: row.line_id, lineKind: row.line_kind, quantity, factoryShipDate,
      purchaseOrder: row.purchase_order as Row, item, process, calculated,
    };
  });
}

const optionalText = (max: number) => z.string().trim().max(max).optional();
/**
 * One or more values: a key repeated in the query string (a string when it has one value) or an array
 * in the export body. Values are trimmed; empty and repeated ones are dropped.
 */
const valueList = <T extends string>(value: z.ZodType<T>) => z.preprocess(input => {
  const list = typeof input === "string" ? [input] : input;
  // An empty key (`deadline=`) is no value, also for the lists of fixed options.
  return Array.isArray(list) ? list.filter(item => item !== "") : list;
}, z.array(value).max(500).transform(list => [...new Set(list.filter(item => item !== ""))])).optional();
const textList = (max: number) => valueList(z.string().trim().max(max));
/** Whether the lines without date pass a date tree: "true"/"false" in the query string, a boolean in the body of an export. */
const blankFlag = z.preprocess(input => input === "true" ? true : input === "false" ? false : input, z.boolean()).optional();
const lineFilterQuery = z.object({
  importer: optionalText(120), purchaseOrder: optionalText(80), ipNumber: optionalText(80), product: optionalText(200),
  status: valueList(z.enum(shipmentLineStatuses)), etaFrom: z.iso.date().optional(), etaTo: z.iso.date().optional(),
  ip: z.enum(LINE_IP_FILTERS).optional(),
  situation: z.enum(["open", "all"]).default("open"), deadline: valueList(z.enum(deadlineStatuses)),
  group: textList(120), purpose: textList(160), importers: textList(120), purchaseOrders: textList(80),
  ipNumbers: textList(80), productCodes: textList(200),
  necessityFrom: z.iso.date().optional(), necessityTo: z.iso.date().optional(),
  necessityDates: dateItemsParam, necessityBlank: blankFlag, etaDates: dateItemsParam, etaBlank: blankFlag,
  delayRange: valueList(z.enum(E2E_DELAY_RANGES)),
  demandType: z.enum(["mts", "notMts"]).optional(), modal: z.enum(["sea", "air"]).optional(),
});
/** The form fields that follow each other: not the page, the chart selections nor the text parts of the product lines screen. */
export const e2eOptionsQuery = lineFilterQuery.pick(optionKeys).strict();
export const shipmentLineQuery = lineFilterQuery.extend({
  stage: z.enum(E2E_STAGE_CODES).optional(), view: z.enum(["current", "reached"]).optional(),
  late: z.enum(["true"]).optional(),
});

function invalidQuery(request: FastifyRequest, reply: FastifyReply, error: z.ZodError) {
  return reply.code(400).send({ type: "about:blank", title: "Parâmetros inválidos", status: 400,
    detail: "Revise os filtros e a paginação.", instance: request.url.split("?", 1)[0], traceId: request.id,
    code: "INVALID_QUERY", errors: error.flatten().fieldErrors });
}

/**
 * End to End calculations (table and summary) allowed at once. Each one runs every line of the filters through
 * the database and the calculation; the pool has 5 connections, so 3 stay free for the session check and the
 * other screens while a burst of chart clicks waits in the gate.
 */
export const E2E_CALCULATION_CONCURRENCY = 2;

/** How long the combinations read for the lists are reused, and how many scopes are kept (memory is shared with the API). */
const OPTIONS_CACHE_MS = 15_000;
const OPTIONS_CACHE_ENTRIES = 4;

/** Aborts when the connection closes before the reply was sent: the screen already replaced the request. */
function clientGone(reply: FastifyReply): AbortSignal {
  const controller = new AbortController();
  reply.raw.once("close", () => { if (!reply.raw.writableFinished) controller.abort(); });
  return controller.signal;
}

function cancelled(request: FastifyRequest, reply: FastifyReply) {
  return reply.code(503).send({ type: "about:blank", title: "Requisição cancelada", status: 503,
    detail: "A tela fez uma consulta mais nova antes desta ser processada.", instance: request.url.split("?", 1)[0],
    traceId: request.id, code: "REQUEST_CANCELLED" });
}

export async function registerShipmentLineRoutes(app: FastifyInstance, pool: Pool,
  gate: WorkGate = createWorkGate(E2E_CALCULATION_CONCURRENCY)): Promise<void> {
  app.get("/api/v1/purchase-order-lines", { config: permissionConfig("purchase-orders.read") }, async (request, reply) => {
    const parsed = shipmentLineQuery.extend({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(200).default(50),
    }).strict().safeParse(request.query);
    if (!parsed.success) return invalidQuery(request, reply, parsed.error);
    const { page, pageSize, ...filters } = parsed.data;
    let result;
    try {
      result = await gate.run(() => queryShipmentLines(pool, request.authorizationContext?.importerScopes ?? [], filters,
        pageSize, (page - 1) * pageSize), clientGone(reply));
    } catch (error) {
      if (error instanceof WorkCancelledError) return cancelled(request, reply);
      throw error;
    }
    reply.header("Cache-Control", "no-store");
    return { page, pageSize, ...result };
  });

  // The lists follow each other, so the screen asks again at each filter: the combinations of the scope are read once for a few
  // seconds and the lists of each request are cut from them in memory. Requests of the same scope share one reading.
  const readOptionRows = createSharedCache<E2eOptionRow[]>({ ttlMs: OPTIONS_CACHE_MS, maxEntries: OPTIONS_CACHE_ENTRIES });
  app.get("/api/v1/purchase-order-lines/filter-options", { config: permissionConfig("purchase-orders.read") },
    async (request, reply) => {
      const parsed = e2eOptionsQuery.safeParse(request.query);
      if (!parsed.success) return invalidQuery(request, reply, parsed.error);
      const scopes = request.authorizationContext?.importerScopes ?? [];
      let rows;
      try {
        rows = await readOptionRows.get(JSON.stringify([...new Set(scopes)].sort()),
          signal => gate.run(() => queryE2eOptionRows(pool, scopes), signal), clientGone(reply));
      } catch (error) {
        if (error instanceof WorkCancelledError) return cancelled(request, reply);
        throw error;
      }
      reply.header("Cache-Control", "no-store");
      return e2eFilterOptions(rows, parsed.data);
    });

  app.get("/api/v1/purchase-order-lines/e2e-stages", { config: permissionConfig("purchase-orders.read") },
    async (request, reply) => {
      const parsed = shipmentLineQuery.strict().safeParse(request.query);
      if (!parsed.success) return invalidQuery(request, reply, parsed.error);
      let result;
      try {
        result = await gate.run(() => queryE2eStageSummary(pool, request.authorizationContext?.importerScopes ?? [], parsed.data),
          clientGone(reply));
      } catch (error) {
        if (error instanceof WorkCancelledError) return cancelled(request, reply);
        throw error;
      }
      reply.header("Cache-Control", "no-store");
      return result;
    });
}
