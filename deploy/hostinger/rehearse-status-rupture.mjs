// Read-only rehearsal of the Status Rupture card (docs/superpowers/specs/2026-12-14-resumo-por-prazo-design.md): the
// End to End summary of the previous and of the new release run against erp_po_totvs_hml, every query inside
// BEGIN READ ONLY ... ROLLBACK. It checks that the card agrees with the deadline chart, that only the split between
// on time and on limit changed, and that nothing else did.
//
//   MIGRATION_ENV=isolated /opt/node-v24/bin/node --env-file=/etc/import-erp/homologation-db.env \
//     --max-old-space-size=256 rehearse-status-rupture.mjs <previous release dir> <new release dir> <output.json>
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [previousArgument, nextArgument, outputFile] = process.argv.slice(2);
const databaseUrl = process.env.DATABASE_URL;
if (process.env.MIGRATION_ENV !== "isolated" || !databaseUrl || new URL(databaseUrl).pathname !== "/erp_po_totvs_hml") {
  throw new Error("Use MIGRATION_ENV=isolated with DATABASE_URL targeting only erp_po_totvs_hml.");
}
if (!outputFile) throw new Error("Usage: rehearse-status-rupture.mjs <previous release> <new release> <output.json>");
const [previousDir, nextDir] = [resolve(previousArgument), resolve(nextArgument)];
const releaseRequire = createRequire(join(nextDir, "package.json"));
const { default: pg } = await import(pathToFileURL(releaseRequire.resolve("pg")).href);
const load = dir => import(pathToFileURL(join(dir, "dist", "shipment-lines.js")).href);
const [previous, next] = await Promise.all([load(previousDir), load(nextDir)]);

const realPool = new pg.Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5_000,
  application_name: "hml-status-rupture-rehearsal" });
async function readOnly(sql, params) {
  const client = await realPool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    if ((await client.query("SHOW transaction_read_only")).rows[0].transaction_read_only !== "on") {
      throw new Error("The transaction is not read-only.");
    }
    return await client.query(sql, params);
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
  }
}
const pool = {
  query: (sql, params) => readOnly(sql, params),
  async connect() { throw new Error("The read-only rehearsal does not open write transactions."); },
};

try {
  const target = (await readOnly("SELECT current_database() AS database, current_user AS role")).rows[0];
  if (target.database !== "erp_po_totvs_hml" || target.role !== "import_erp_hml_app") {
    throw new Error("The rehearsal requires erp_po_totvs_hml with role import_erp_hml_app.");
  }
  const scopes = (await readOnly(`SELECT coalesce(array_agg(DISTINCT importer), '{}') AS importers
    FROM procurement.purchase_order`)).rows[0].importers;
  const sum = (...values) => next.decimalQuantity(values.reduce((total, value) => total + next.scaledQuantity(value), 0n));
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const report = { database: target.database, checks: {}, situations: {} };
  const started = Date.now();
  for (const situation of ["open", "all"]) {
    const filters = next.shipmentLineQuery.parse({ situation });
    const before = await previous.queryE2eStageSummary(pool, scopes, filters);
    const after = await next.queryE2eStageSummary(pool, scopes, filters);
    const { byDeadline, rupture } = after.overview;
    const parts = Object.entries(byDeadline);
    report.checks[situation] = {
      cardMatchesDeadlineChart: parts.every(([status, part]) => rupture[status].quantity === part.quantity),
      cardTotalIsEveryLine: rupture.total.quantity === sum(...parts.map(([, part]) => part.quantity)),
      lateAndNoDataUnchanged: same(byDeadline.late, before.overview.byDeadline.late)
        && same(byDeadline.noData, before.overview.byDeadline.noData),
      onTimePlusOnLimitUnchanged: sum(byDeadline.onTime.quantity, byDeadline.onLimit.quantity)
        === sum(before.overview.byDeadline.onTime.quantity, before.overview.byDeadline.onLimit.quantity),
      onLimitOnlyGrew: byDeadline.onLimit.lines >= before.overview.byDeadline.onLimit.lines,
      stagesUnchanged: same(after.stages, before.stages) && after.totalCount === before.totalCount,
      otherChartsUnchanged: same(after.overview.byStatus, before.overview.byStatus)
        && same(after.overview.byDelayRange, before.overview.byDelayRange),
    };
    report.situations[situation] = { totalCount: after.totalCount, byDeadline, previousByDeadline: before.overview.byDeadline,
      rupture };
  }
  report.milliseconds = Date.now() - started;
  report.heapMb = Math.round(process.memoryUsage().heapUsed / 1_048_576);
  report.passed = Object.values(report.checks).every(checks => Object.values(checks).every(Boolean));
  await writeFile(outputFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks, milliseconds: report.milliseconds,
    heapMb: report.heapMb, total: report.situations.all.rupture.total }));
  if (!report.passed) process.exitCode = 1;
} finally {
  await realPool.end();
}
