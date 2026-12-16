// Read-only rehearsal of the Pós Embarque filters (docs/superpowers/specs/2026-12-15-filtros-cascata-e-data-indicadores-design.md):
// the routes of the new release run against erp_po_totvs_hml, every query inside BEGIN READ ONLY ... ROLLBACK, with the scopes
// of every importer. It checks that the lists of `filter-options` follow the other filters and match the database, that the
// date tree items (`dateItems`) filter the summary and the table as the dates of the IPs say, that the previous release's
// importers and modes are unchanged, that the IP is a list of the IPs left by the other fields (also in the clearance
// estimates), that a burst of calls reads the IPs once, and that nothing was written.
//
//   MIGRATION_ENV=isolated /opt/node-v24/bin/node --env-file=/etc/import-erp/homologation-db.env \
//     --max-old-space-size=256 rehearse-post-shipment.mjs <previous release dir> <new release dir> <output.json>
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [previousArgument, nextArgument, outputFile] = process.argv.slice(2);
const databaseUrl = process.env.DATABASE_URL;
if (process.env.MIGRATION_ENV !== "isolated" || !databaseUrl || new URL(databaseUrl).pathname !== "/erp_po_totvs_hml") {
  throw new Error("Use MIGRATION_ENV=isolated with DATABASE_URL targeting only erp_po_totvs_hml.");
}
if (!outputFile) throw new Error("Usage: rehearse-post-shipment.mjs <previous release> <new release> <output.json>");
const [previousDir, nextDir] = [resolve(previousArgument), resolve(nextArgument)];
const releaseRequire = createRequire(join(nextDir, "package.json"));
const { default: pg } = await import(pathToFileURL(releaseRequire.resolve("pg")).href);
const { default: Fastify } = await import(pathToFileURL(releaseRequire.resolve("fastify")).href);
const load = dir => import(pathToFileURL(join(dir, "dist", "post-shipment-dashboard.js")).href);
const [previous, next] = await Promise.all([load(previousDir), load(nextDir)]);
const clearance = await import(pathToFileURL(join(nextDir, "dist", "clearance-estimates.js")).href);

const realPool = new pg.Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5_000,
  application_name: "hml-post-shipment-rehearsal" });
const stats = { queries: 0 };
async function readOnly(sql, params) {
  const client = await realPool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    if ((await client.query("SHOW transaction_read_only")).rows[0].transaction_read_only !== "on") {
      throw new Error("The transaction is not read-only.");
    }
    stats.queries += 1;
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

const sortText = values => [...values].sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const apps = [];
try {
  const target = (await readOnly("SELECT current_database() AS database, current_user AS role")).rows[0];
  if (target.database !== "erp_po_totvs_hml" || target.role !== "import_erp_hml_app") {
    throw new Error("The rehearsal requires erp_po_totvs_hml with role import_erp_hml_app.");
  }
  const scopes = (await readOnly(`SELECT coalesce(array_agg(DISTINCT importer), '{}') AS importers FROM (
    SELECT importer FROM procurement.purchase_order UNION SELECT importer FROM imports.import_process) AS scoped`)).rows[0].importers;
  const build = async module => {
    const app = Fastify();
    apps.push(app);
    app.addHook("onRequest", async request => { request.authorizationContext = { importerScopes: scopes }; });
    await module.registerPostShipmentDashboardRoutes(app, pool);
    if (module === next) await clearance.registerClearanceEstimateRoutes(app, pool);
    return app;
  };
  const [oldApp, app] = [await build(previous), await build(next)];
  const counts = async () => (await readOnly(`SELECT
    (SELECT count(*) FROM procurement.po_item_allocation)::int AS allocations,
    (SELECT count(*) FROM procurement.purchase_order_item)::int AS items,
    (SELECT count(*) FROM imports.import_process)::int AS processes,
    (SELECT count(*) FROM audit.audit_log)::int AS audits`)).rows[0];
  const before = await counts();
  const call = async (target, url) => {
    const started = Date.now();
    const response = await target.inject({ method: "GET", url });
    return { status: response.statusCode, body: response.json(), ms: Date.now() - started };
  };
  const ok = async (target, url) => {
    const response = await call(target, url);
    if (response.status !== 200) throw new Error(`${url}: ${response.status} ${JSON.stringify(response.body)}`);
    return response;
  };

  const base = "/api/v1/reports/post-shipment";
  const dbIps = (await readOnly(`SELECT trim(importer) AS importer, upper(coalesce(transport_mode, '')) AS mode,
    trim(ip_number) AS ip FROM imports.import_process WHERE record_status <> 'DELETED'`)).rows;
  const distinct = rows => sortText(new Set(rows.filter(Boolean)));
  const allOptions = await ok(app, `${base}/filter-options`);
  const oldOptions = await ok(oldApp, `${base}/filter-options`);
  const allLines = await ok(app, `${base}/lines?pageSize=1`);

  // A mode chosen narrows the importers to those of that mode, and the mode list keeps all of them (its own filter is skipped).
  const mode = allOptions.body.modes[0];
  const modeOptions = await ok(app, `${base}/filter-options?modes=${encodeURIComponent(mode)}`);
  const modeImporters = distinct(dbIps.filter(ip => ip.mode === mode).map(ip => ip.importer));

  // The date tree: days the list brings, a year chosen, nothing chosen, and a month inside the year.
  const days = allOptions.body.dates;
  const year = days[0]?.value.slice(0, 4) ?? "";
  const inYear = days.filter(day => day.value.startsWith(year)).reduce((sum, day) => sum + day.rowCount, 0);
  const month = days.find(day => day.value.startsWith(year))?.value.slice(0, 7) ?? "";
  const inMonth = days.filter(day => day.value.startsWith(month)).reduce((sum, day) => sum + day.rowCount, 0);
  const yearLines = await ok(app, `${base}/lines?pageSize=1&dateItems=${year}`);
  const monthLines = await ok(app, `${base}/lines?pageSize=1&dateItems=${month}`);
  const noneLines = await ok(app, `${base}/lines?pageSize=1&dateItems=`);
  const yearSummary = await ok(app, `${base}/summary?dateItems=${year}`);
  const noneSummary = await ok(app, `${base}/summary?dateItems=`);
  const importer = encodeURIComponent(allOptions.body.importers[0]);
  const monthDates = await ok(app, `${base}/filter-options?dateItems=${month}&importers=${importer}`);
  const importerDates = await ok(app, `${base}/filter-options?importers=${importer}`);
  // The IP list: the IPs of the importer chosen, the IPs chosen (exact, ignoring case) in the table and the summary, and its own
  // choice does not narrow its own list.
  const ipImporter = await ok(app, `${base}/filter-options?importers=${importer}`);
  const [ipA, ipB] = [allOptions.body.ipNumbers[0], allOptions.body.ipNumbers.at(-1)];
  const ipQuery = `ipNumber=${encodeURIComponent(ipA)}&ipNumber=${encodeURIComponent(ipB.toLowerCase())}`;
  const ipLines = await ok(app, `${base}/lines?pageSize=1&${ipQuery}`);
  const ipSummary = await ok(app, `${base}/summary?${ipQuery}`);
  const ipOptions = await ok(app, `${base}/filter-options?${ipQuery}`);
  const ipsChosen = dbIps.filter(ip => ip.ip === ipA || ip.ip === ipB).length;
  const estimates = await ok(app, "/api/v1/reports/post-shipment/clearance-estimates");
  const estimateIp = estimates.body.options.ipNumbers[0];
  const estimateByIp = await ok(app, `/api/v1/reports/post-shipment/clearance-estimates?ipNumber=${encodeURIComponent(estimateIp ?? "")}`);
  const invalidItem = await call(app, `${base}/lines?dateItems=2026-13`);
  const invalidOptions = await call(app, `${base}/filter-options?channel=green`);

  // A burst of calls with different filters reads the IPs once in the cache window: no new query after the first call.
  const queriesBefore = stats.queries;
  const started = Date.now();
  const burst = await Promise.all(Array.from({ length: 8 }, (_, index) => call(app,
    `${base}/filter-options?${index % 2 ? `modes=${encodeURIComponent(mode)}` : `dateItems=${year}`}&status=ENTREGUE`)));
  const burstMs = Date.now() - started;
  const burstQueries = stats.queries - queriesBefore;

  const after = await counts();
  const checks = {
    importersMatchDatabase: same(allOptions.body.importers, distinct(dbIps.map(ip => ip.importer))),
    modesMatchDatabase: same(allOptions.body.modes, distinct(dbIps.map(ip => ip.mode))),
    importersAndModesAsPreviousRelease: same(allOptions.body.importers, oldOptions.body.importers)
      && same(allOptions.body.modes, oldOptions.body.modes),
    datesCoverEveryIp: allOptions.body.dates.reduce((sum, day) => sum + day.rowCount, 0) === dbIps.length
      && allLines.body.totalCount === dbIps.length,
    modeNarrowsImporters: same(modeOptions.body.importers, modeImporters) && same(modeOptions.body.modes, allOptions.body.modes),
    yearItemsMatchList: year !== "" && yearLines.body.totalCount === inYear && inYear > 0,
    monthItemsMatchList: monthLines.body.totalCount === inMonth && inMonth > 0,
    noItemsKeepsNone: noneLines.body.totalCount === 0 && noneSummary.body.totalIps === 0,
    summaryTakesItems: yearSummary.body.totalIps === inYear,
    // The own items do not narrow the date list: choosing a month keeps every day of the importer, as the importer alone has them.
    ownItemsDoNotNarrowDates: same(monthDates.body.dates, importerDates.body.dates),
    ipNumbersMatchDatabase: allOptions.body.ipNumbers.length > 0 && same(allOptions.body.ipNumbers, distinct(dbIps.map(ip => ip.ip)).sort(
      (a, b) => a.localeCompare(b, "pt-BR", { numeric: true }))),
    importerNarrowsIps: same(ipImporter.body.ipNumbers, distinct(dbIps.filter(ip => ip.importer === allOptions.body.importers[0])
      .map(ip => ip.ip))),
    ipChoiceKeepsTableAndSummary: ipLines.body.totalCount === ipsChosen && ipSummary.body.totalIps === ipsChosen && ipsChosen > 0,
    ownIpDoesNotNarrowItsList: same(ipOptions.body.ipNumbers, allOptions.body.ipNumbers),
    clearanceIpsAreInTheDatabase: estimates.body.options.ipNumbers.length > 0
      && estimates.body.options.ipNumbers.every(ip => dbIps.some(row => row.ip === ip)),
    clearanceIpChoiceFilters: estimateByIp.body.lines.length > 0 && estimateByIp.body.lines.every(line => line.ipNumber.trim() === estimateIp),
    invalidItemRefused: invalidItem.status === 400,
    chartFieldsRefusedInOptions: invalidOptions.status === 400,
    burstReadsOnce: burst.every(response => response.status === 200) && burstQueries === 0,
    unchanged: same(before, after),
  };
  const result = {
    scopes: scopes.length, checks, before, after, queries: stats.queries, ips: dbIps.length,
    options: { firstMs: allOptions.ms, ipNumbers: allOptions.body.ipNumbers.length, ipsChosen, modes: allOptions.body.modes, importers: allOptions.body.importers.length,
      statuses: allOptions.body.statuses, priorities: allOptions.body.priorities, days: days.length },
    mode, year, month, inYear, inMonth, burst: { calls: burst.length, ms: burstMs, queries: burstQueries },
    heapMb: Math.round(process.memoryUsage().heapUsed / 1048576),
  };
  await writeFile(outputFile, `${JSON.stringify(result, null, 2)}\n`);
  const passed = Object.values(checks).every(Boolean);
  console.log(JSON.stringify({ checks, ips: result.ips, options: result.options, burst: result.burst, heapMb: result.heapMb, passed }));
  if (!passed) process.exitCode = 1;
} finally {
  await Promise.all(apps.map(app => app.close()));
  await realPool.end();
}
