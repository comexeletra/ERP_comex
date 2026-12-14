// Read-only rehearsal of the End to End total delay as the sum of the stage delays that exist (AGENTS.md, "End to
// End: situação do prazo"): every line of the previous and of the new release run against erp_po_totvs_hml, every
// query inside BEGIN READ ONLY ... ROLLBACK. It reports how the deadline statuses change and checks that no stage
// changes, that a line which already had a total keeps it, that each total is the sum of its stage delays and that
// only lines without any stage delay stay without data.
//
//   MIGRATION_ENV=isolated /opt/node-v24/bin/node --env-file=/etc/import-erp/homologation-db.env \
//     --max-old-space-size=256 rehearse-e2e-total-delay.mjs <previous release dir> <new release dir> <output.json>
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [previousArgument, nextArgument, outputFile] = process.argv.slice(2);
const databaseUrl = process.env.DATABASE_URL;
if (process.env.MIGRATION_ENV !== "isolated" || !databaseUrl || new URL(databaseUrl).pathname !== "/erp_po_totvs_hml") {
  throw new Error("Use MIGRATION_ENV=isolated with DATABASE_URL targeting only erp_po_totvs_hml.");
}
if (!outputFile) throw new Error("Usage: rehearse-e2e-total-delay.mjs <previous release> <new release> <output.json>");
const [previousDir, nextDir] = [resolve(previousArgument), resolve(nextArgument)];
const releaseRequire = createRequire(join(nextDir, "package.json"));
const { default: pg } = await import(pathToFileURL(releaseRequire.resolve("pg")).href);
const load = (dir, file) => import(pathToFileURL(join(dir, "dist", file)).href);
const [previousLines, nextLines, calculations] = await Promise.all([
  load(previousDir, "shipment-lines.js"), load(nextDir, "shipment-lines.js"), load(nextDir, "followup-calculations.js")]);

const realPool = new pg.Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5_000,
  application_name: "hml-e2e-total-delay-rehearsal" });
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
const codes = ["T0", "T1", "T2", "T3", "T4", "T5"];
const statuses = ["onTime", "onLimit", "late", "noData"];

/** Only what the comparison needs of each line, so both releases fit in the heap limit. */
async function measure(release, scopes, situation) {
  const lines = await release.queryAllShipmentLines(pool, scopes, release.shipmentLineQuery.parse({ situation }));
  return new Map(lines.filter(line => line.calculated.status !== "CANCELADO").map(line => [`${line.lineKind}:${line.lineId}`, {
    po: line.purchaseOrder.id, status: line.calculated.status, total: line.calculated.e2e.totalDelayDays,
    stages: codes.map(code => line.calculated.e2e.stages[code].delayDays),
  }]));
}

try {
  const target = (await readOnly("SELECT current_database() AS database, current_user AS role")).rows[0];
  if (target.database !== "erp_po_totvs_hml" || target.role !== "import_erp_hml_app") {
    throw new Error("The rehearsal requires erp_po_totvs_hml with role import_erp_hml_app.");
  }
  const scopes = (await readOnly(`SELECT coalesce(array_agg(DISTINCT importer), '{}') AS importers
    FROM procurement.purchase_order`)).rows[0].importers;
  const report = { database: target.database, situations: {}, checks: {} };
  const problems = { stageChanged: 0, totalChanged: 0, notTheSum: 0, noDataWrong: 0, lineSetChanged: 0 };
  for (const situation of ["open", "all"]) {
    const before = await measure(previousLines, scopes, situation);
    const after = await measure(nextLines, scopes, situation);
    if (before.size !== after.size) problems.lineSetChanged += Math.abs(before.size - after.size);
    const counts = lines => Object.fromEntries(statuses.map(status => {
      const mine = [...lines.values()].filter(line => calculations.e2eDeadlineStatus({ totalDelayDays: line.total }) === status);
      return [status, { lines: mine.length, pos: new Set(mine.map(line => line.po)).size }];
    }));
    for (const [key, line] of after) {
      const old = before.get(key);
      if (!old) { problems.lineSetChanged += 1; continue; }
      if (JSON.stringify(old.stages) !== JSON.stringify(line.stages)) problems.stageChanged += 1;
      if (old.total !== null && old.total !== line.total) problems.totalChanged += 1;
      const known = line.stages.filter(delay => delay !== null);
      if (line.total !== (known.length ? known.reduce((sum, delay) => sum + delay, 0) : null)) problems.notTheSum += 1;
      if ((line.total === null) !== (known.length === 0)) problems.noDataWrong += 1;
    }
    report.situations[situation] = { lines: after.size, previous: counts(before), next: counts(after) };
  }
  report.checks = problems;
  report.passed = Object.values(problems).every(count => count === 0);
  report.heapMB = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
  await writeFile(outputFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  if (!report.passed) process.exitCode = 1;
} finally {
  await realPool.end();
}
