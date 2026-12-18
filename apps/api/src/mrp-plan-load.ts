import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { permissionConfig } from "./authorization.js";
import { problem } from "./operations.js";

// Load of the MRP workbook (docs/superpowers/specs/2026-12-18-mrp-plan-load-design.md): the date the commercial plan
// was received, by PO and SC. The rules are pure so the preview and the load apply the same ones.

export type MrpPlanInputRow = { sourceRow: number; poNumber: string; scNumber: string; receivedDate: string };
export type MrpPlanRefusal = { sourceRow: number; reason: "DATE_INVALID" | "KEY_MISSING" | "DATE_CONFLICT" | "ROW_REPEATED" };

/** PO and SC numbers compare without spaces, case or zeros on the left (`011413` is `11413`). */
export const mrpNumberKey = (value: string): string => value.trim().toLocaleUpperCase("en-US").replace(/^0+/u, "");

function validIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  return new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

/**
 * Rows the load refuses; nothing is written while any is left. A row needs a real date and a PO or an SC. The same PO
 * with two dates is a conflict, reported on the later row. An SC split in two POs may have two dates (each PO has its own,
 * as the user decided in the historical load for SC 019725); the same SC with two dates on rows that do not name two
 * different POs is a conflict. Equal repeats (one IP per row) are fine.
 */
export function refuseMrpPlanRows(rows: readonly MrpPlanInputRow[]): MrpPlanRefusal[] {
  const refused: MrpPlanRefusal[] = [];
  const seenRows = new Set<number>();
  const scEntries = new Map<string, { po: string; date: string }[]>(), poDates = new Map<string, string>();
  for (const row of rows) {
    if (seenRows.has(row.sourceRow)) { refused.push({ sourceRow: row.sourceRow, reason: "ROW_REPEATED" }); continue; }
    seenRows.add(row.sourceRow);
    if (!validIsoDate(row.receivedDate)) { refused.push({ sourceRow: row.sourceRow, reason: "DATE_INVALID" }); continue; }
    const sc = mrpNumberKey(row.scNumber), po = mrpNumberKey(row.poNumber);
    if (!row.scNumber.trim() && !row.poNumber.trim()) { refused.push({ sourceRow: row.sourceRow, reason: "KEY_MISSING" }); continue; }
    const conflicting = (po && poDates.has(po) && poDates.get(po) !== row.receivedDate)
      || (sc && (scEntries.get(sc) ?? []).some(entry => entry.date !== row.receivedDate && (!entry.po || !po || entry.po === po)));
    if (conflicting) { refused.push({ sourceRow: row.sourceRow, reason: "DATE_CONFLICT" }); continue; }
    if (sc) scEntries.set(sc, [...scEntries.get(sc) ?? [], { po, date: row.receivedDate }]);
    if (po) poDates.set(po, row.receivedDate);
  }
  return refused;
}

/** Counts the screen shows before the confirmation and the load summary keeps. */
export function summarizeMrpPlan(rows: readonly MrpPlanInputRow[]) {
  const scs = new Set<string>(), pos = new Set<string>(), lines = new Set<string>();
  let repeated = 0;
  for (const row of rows) {
    const sc = mrpNumberKey(row.scNumber), po = mrpNumberKey(row.poNumber);
    if (sc) scs.add(sc);
    if (po) pos.add(po);
    const line = `${sc}|${po}|${row.receivedDate}`;
    if (lines.has(line)) repeated += 1; else lines.add(line);
  }
  return { rows: rows.length, scs: scs.size, pos: pos.size, repeated };
}

export async function insertMrpPlanRows(client: Pick<PoolClient, "query">, loadId: string, rows: readonly MrpPlanInputRow[]) {
  await client.query(`INSERT INTO catalog.reference_mrp_plan_row (load_id, source_row, po_number, sc_number, plan_received_date)
    SELECT $1::uuid, r."sourceRow", btrim(r."poNumber"), btrim(r."scNumber"), r."receivedDate"::date
    FROM jsonb_to_recordset($2::jsonb) AS r("sourceRow" integer, "poNumber" text, "scNumber" text, "receivedDate" text)`,
  [loadId, JSON.stringify(rows)]);
}

/** `ambiguous`: the SC has more than one date (its POs differ); the date given is the one of the PO with more rows. */
export type MrpPlanDate = { source: "SC" | "PO"; number: string; receivedDate: string; ambiguous?: boolean };

const numbers = z.union([z.string().max(40), z.array(z.string().max(40)).max(200)]).optional();
const lookupQuery = z.object({ sc: numbers, po: numbers }).strict()
  .transform(query => ({ sc: [query.sc ?? []].flat(), po: [query.po ?? []].flat() }))
  .refine(query => query.sc.length + query.po.length <= 200);

/**
 * The date the commercial plan was received, by SC and by PO, from the latest MRP load. One answer per number asked
 * and found; the caller chooses (the SC first, then its PO, as the historical load did). Whoever creates SCs and POs reads it.
 */
export function registerMrpPlanRoutes(app: FastifyInstance, pool: Pool): void {
  app.get("/api/v1/reference-loads/mrp-plan", { config: permissionConfig("purchase-requests.read", "global") },
    async (request, reply) => {
      const parsed = lookupQuery.safeParse(request.query);
      if (!parsed.success) {
        return problem(reply, 400, "INVALID_MRP_PLAN_QUERY", "Envie até 200 números de SC e PO, de até 40 caracteres cada.");
      }
      reply.header("cache-control", "no-store");
      const load = (await pool.query<{ id: string; fileName: string; loadedAt: string }>(
        `SELECT id, file_name AS "fileName", loaded_at AS "loadedAt" FROM catalog.reference_load WHERE kind = 'MRP_PLAN'
         ORDER BY loaded_at DESC, id DESC LIMIT 1`)).rows[0] ?? null;
      const { sc, po } = parsed.data;
      const scKeys = [...new Set(sc.map(mrpNumberKey).filter(Boolean))], poKeys = [...new Set(po.map(mrpNumberKey).filter(Boolean))];
      if (!load || (!scKeys.length && !poKeys.length)) return { load, dates: [] };
      const found = await pool.query<{ poNumber: string; scNumber: string; receivedDate: string }>(
        `SELECT po_number AS "poNumber", sc_number AS "scNumber", plan_received_date::text AS "receivedDate"
         FROM catalog.reference_mrp_plan_row
         WHERE load_id = $1 AND (ltrim(upper(btrim(sc_number)), '0') = ANY($2::text[])
           OR ltrim(upper(btrim(po_number)), '0') = ANY($3::text[]))`, [load.id, scKeys, poKeys]);
      const bySc = new Map<string, Map<string, number>>(), byPo = new Map<string, string>();
      for (const row of found.rows) {
        const scKey = mrpNumberKey(row.scNumber);
        if (scKey) {
          const counts = bySc.get(scKey) ?? new Map<string, number>();
          counts.set(row.receivedDate, (counts.get(row.receivedDate) ?? 0) + 1);
          bySc.set(scKey, counts);
        }
        if (mrpNumberKey(row.poNumber)) byPo.set(mrpNumberKey(row.poNumber), row.receivedDate);
      }
      // An SC with two dates answers with the date that has more rows (a tie takes the earliest) and says so.
      const scDate = (counts: Map<string, number>) => [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
      const dates: MrpPlanDate[] = [];
      for (const number of sc) {
        const counts = bySc.get(mrpNumberKey(number));
        if (counts) dates.push({ source: "SC", number, receivedDate: scDate(counts), ...(counts.size > 1 ? { ambiguous: true } : {}) });
      }
      for (const number of po) { const date = byPo.get(mrpNumberKey(number)); if (date) dates.push({ source: "PO", number, receivedDate: date }); }
      return { load, dates };
    });
}
