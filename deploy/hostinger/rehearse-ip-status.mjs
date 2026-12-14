// Read-only rehearsal of the IP status without the invoice rule (AGENTS.md, "Status da linha de produto"): the status
// of every IP and allocation and the summaries of the previous and of the new release run against erp_po_totvs_hml,
// every query inside BEGIN READ ONLY ... ROLLBACK. It lists what changes and checks that the SQL and the API
// calculation agree, that only IPs without BL, arrival and delivery change, and that they end as their informed status says.
//
//   MIGRATION_ENV=isolated /opt/node-v24/bin/node --env-file=/etc/import-erp/homologation-db.env \
//     --max-old-space-size=256 rehearse-ip-status.mjs <previous release dir> <new release dir> <output.json>
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [previousArgument, nextArgument, outputFile] = process.argv.slice(2);
const databaseUrl = process.env.DATABASE_URL;
if (process.env.MIGRATION_ENV !== "isolated" || !databaseUrl || new URL(databaseUrl).pathname !== "/erp_po_totvs_hml") {
  throw new Error("Use MIGRATION_ENV=isolated with DATABASE_URL targeting only erp_po_totvs_hml.");
}
if (!outputFile) throw new Error("Usage: rehearse-ip-status.mjs <previous release> <new release> <output.json>");
const [previousDir, nextDir] = [resolve(previousArgument), resolve(nextArgument)];
const releaseRequire = createRequire(join(nextDir, "package.json"));
const { default: pg } = await import(pathToFileURL(releaseRequire.resolve("pg")).href);
const load = (dir, file) => import(pathToFileURL(join(dir, "dist", file)).href);
const [previousLines, nextLines, previousPre, nextPre, calculations] = await Promise.all([
  load(previousDir, "shipment-lines.js"), load(nextDir, "shipment-lines.js"), load(previousDir, "pre-shipment-dashboard.js"),
  load(nextDir, "pre-shipment-dashboard.js"), load(nextDir, "followup-calculations.js")]);

const realPool = new pg.Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5_000,
  application_name: "hml-ip-status-rehearsal" });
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
// The Status column of the Follow Up, as verify-follow-up-load.mjs reads it.
const sheetStatus = { DELIVERED: "ENTREGUE", "WAITING ARRIVAL": "AGUARDANDO CHEGADA", "CUSTOMS CLEARANCE": "DESEMBARAÇO",
  "WAITING SHIPMENT": "AGUARDANDO EMBARQUE", "WAITING PRODUCTION": "AGUARDANDO PRODUÇÃO", CANCELLED: "CANCELADO" };

try {
  const target = (await readOnly("SELECT current_database() AS database, current_user AS role")).rows[0];
  if (target.database !== "erp_po_totvs_hml" || target.role !== "import_erp_hml_app") {
    throw new Error("The rehearsal requires erp_po_totvs_hml with role import_erp_hml_app.");
  }
  const ips = (await readOnly(`SELECT process.ip_number AS ip, process.logistics_status AS "logisticsStatus",
      process.bl_date::text AS "blDate", process.arrival_date::text AS "arrivalDate",
      process.delivery_date::text AS "deliveryDate",
      ${previousLines.shipmentStatusSql("process", null)} AS previous, ${nextLines.shipmentStatusSql("process")} AS next
    FROM imports.import_process AS process`)).rows;
  const changedIps = ips.filter(row => row.previous !== row.next);
  const parity = ips.filter(row => calculations.calculateProcess(row).status !== row.next).map(row => row.ip);
  const againstWorkbook = key => ips.filter(row => sheetStatus[String(row.logisticsStatus).toUpperCase()]
    && sheetStatus[String(row.logisticsStatus).toUpperCase()] !== row[key]).map(row => `${row.ip}: ${row[key]} / ${row.logisticsStatus}`);
  const lines = (await readOnly(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE ${previousLines.shipmentStatusSql("process", "allocation.purchase_order_item_id")}
        <> ${nextLines.shipmentStatusSql("process")})::int AS changed
    FROM procurement.po_item_allocation AS allocation
    JOIN imports.import_process AS process ON process.id = allocation.process_id
    WHERE allocation.status = 'ACTIVE'`)).rows[0];

  const scopes = (await readOnly(`SELECT coalesce(array_agg(DISTINCT importer), '{}') AS importers
    FROM procurement.purchase_order`)).rows[0].importers;
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const summaries = {};
  for (const situation of ["open", "all"]) {
    const filters = nextLines.shipmentLineQuery.parse({ situation });
    const before = await previousLines.queryE2eStageSummary(pool, scopes, filters);
    const after = await nextLines.queryE2eStageSummary(pool, scopes, filters);
    summaries[`endToEnd-${situation}`] = same(before.overview.byStatus, after.overview.byStatus)
      && same(before.overview.rupture, after.overview.rupture) && same(before.stages, after.stages);
  }
  const today = (await readOnly("SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS today")).rows[0].today;
  const preFilters = nextPre.preShipmentQuery.parse({});
  const [preBefore, preAfter] = [await previousPre.queryPreShipmentSummary(pool, scopes, preFilters, today),
    await nextPre.queryPreShipmentSummary(pool, scopes, preFilters, today)];
  summaries.preShipment = same(preBefore.byStatus, preAfter.byStatus);

  const open = row => !row.blDate && !row.arrivalDate && !row.deliveryDate;
  const waits = row => String(row.logisticsStatus).trim().toUpperCase() === "WAITING PRODUCTION";
  const report = { database: target.database, ips: ips.length, changedIps: changedIps.map(row =>
    `${row.ip}: ${row.previous} -> ${row.next} (${row.logisticsStatus})`), allocations: lines, summariesUnchanged: summaries,
    differFromWorkbook: { previous: againstWorkbook("previous"), next: againstWorkbook("next") },
    checks: { sqlMatchesApi: parity.length === 0,
      onlyOpenIpsChange: changedIps.every(open),
      changedFollowTheInformedStatus: changedIps.every(row => row.next === (waits(row) ? "AGUARDANDO PRODUÇÃO" : "AGUARDANDO EMBARQUE")) },
    parity };
  report.passed = Object.values(report.checks).every(Boolean);
  await writeFile(outputFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  if (!report.passed) process.exitCode = 1;
} finally {
  await realPool.end();
}
