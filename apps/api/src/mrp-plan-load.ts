import type { PoolClient } from "pg";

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
 * Rows the load refuses; nothing is written while any is left. A row needs a real date and a PO or an SC. The same SC
 * (or the same PO) with two dates is a conflict, reported on the later row; equal repeats (one IP per row) are fine.
 */
export function refuseMrpPlanRows(rows: readonly MrpPlanInputRow[]): MrpPlanRefusal[] {
  const refused: MrpPlanRefusal[] = [];
  const seenRows = new Set<number>();
  const scDates = new Map<string, string>(), poDates = new Map<string, string>();
  for (const row of rows) {
    if (seenRows.has(row.sourceRow)) { refused.push({ sourceRow: row.sourceRow, reason: "ROW_REPEATED" }); continue; }
    seenRows.add(row.sourceRow);
    if (!validIsoDate(row.receivedDate)) { refused.push({ sourceRow: row.sourceRow, reason: "DATE_INVALID" }); continue; }
    const sc = mrpNumberKey(row.scNumber), po = mrpNumberKey(row.poNumber);
    if (!row.scNumber.trim() && !row.poNumber.trim()) { refused.push({ sourceRow: row.sourceRow, reason: "KEY_MISSING" }); continue; }
    const conflicting = (sc && scDates.has(sc) && scDates.get(sc) !== row.receivedDate)
      || (po && poDates.has(po) && poDates.get(po) !== row.receivedDate);
    if (conflicting) { refused.push({ sourceRow: row.sourceRow, reason: "DATE_CONFLICT" }); continue; }
    if (sc) scDates.set(sc, row.receivedDate);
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
