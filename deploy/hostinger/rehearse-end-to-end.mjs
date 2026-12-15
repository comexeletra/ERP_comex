// Read-only rehearsal of the End to End filters (docs/superpowers/specs/2026-12-15-filtros-cascata-e-data-indicadores-design.md):
// the routes of the new release run against erp_po_totvs_hml, every query inside BEGIN READ ONLY ... ROLLBACK, with the scopes
// of every importer. It checks that the lists of `filter-options` follow the other filters using the real table query (a value the
// list offers leaves lines in the table, a value it dropped leaves none), that the date tree items of the necessity and of the ETA
// (`necessityDates`, `etaDates` and the blank items) filter the table and the summary as the lines' dates say, that a burst of calls
// reads the combinations once, that the lists of the previous release hold the new ones, and that nothing was written.
//
//   MIGRATION_ENV=isolated /opt/node-v24/bin/node --env-file=/etc/import-erp/homologation-db.env \
//     --max-old-space-size=256 rehearse-end-to-end.mjs <previous release dir> <new release dir> <output.json>
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [previousArgument, nextArgument, outputFile] = process.argv.slice(2);
const databaseUrl = process.env.DATABASE_URL;
if (process.env.MIGRATION_ENV !== "isolated" || !databaseUrl || new URL(databaseUrl).pathname !== "/erp_po_totvs_hml") {
  throw new Error("Use MIGRATION_ENV=isolated with DATABASE_URL targeting only erp_po_totvs_hml.");
}
if (!outputFile) throw new Error("Usage: rehearse-end-to-end.mjs <previous release> <new release> <output.json>");
const [previousDir, nextDir] = [resolve(previousArgument), resolve(nextArgument)];
const releaseRequire = createRequire(join(nextDir, "package.json"));
const { default: pg } = await import(pathToFileURL(releaseRequire.resolve("pg")).href);
const { default: Fastify } = await import(pathToFileURL(releaseRequire.resolve("fastify")).href);
const load = dir => import(pathToFileURL(join(dir, "dist", "shipment-lines.js")).href);
const [previous, next] = await Promise.all([load(previousDir), load(nextDir)]);

const realPool = new pg.Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5_000,
  application_name: "hml-end-to-end-rehearsal" });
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
    await module.registerShipmentLineRoutes(app, pool);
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
  const base = "/api/v1/purchase-order-lines";
  // Every call asks for every situation (the options of the form are cut the same way), so a list and the table count the same lines.
  const lineCount = async query => (await ok(app, `${base}?pageSize=1&situation=all${query ? `&${query}` : ""}`)).body.totalCount;
  const optionsOf = async query => (await ok(app, `${base}/filter-options?situation=all${query ? `&${query}` : ""}`)).body;
  const q = (key, values) => values.map(value => `${key}=${encodeURIComponent(value)}`).join("&");

  const all = await optionsOf("");
  const allCall = await ok(app, `${base}/filter-options?situation=all`);
  const oldOptions = (await ok(oldApp, `${base}/filter-options`)).body;
  const total = await lineCount("");
  const subset = (list, container) => list.every(value => container.includes(value));
  const sample = (values, size = 5) => values.slice(0, size);

  // Every date option counts the lines of the table, and the status list only has statuses that have lines.
  const necessityTotal = all.necessityDates.reduce((sum, day) => sum + day.rowCount, 0);
  const etaTotal = all.etaDates.reduce((sum, day) => sum + day.rowCount, 0);
  const statusCounts = await Promise.all(all.statuses.map(status => lineCount(q("status", [status]))));
  const everyStatus = ["AGUARDANDO PRODUÇÃO", "AGUARDANDO EMBARQUE", "AGUARDANDO CHEGADA", "DESEMBARAÇO", "ENTREGUE", "CANCELADO"];
  const missingStatusCounts = await Promise.all(everyStatus.filter(status => !all.statuses.includes(status))
    .map(status => lineCount(q("status", [status]))));

  // An importer chosen narrows the other lists: each value kept leaves lines of that importer in the table, each one dropped none.
  const importer = all.importers[0];
  const byImporter = await optionsOf(q("importers", [importer]));
  const keptPo = sample(byImporter.purchaseOrders);
  const droppedPo = sample(all.purchaseOrders.filter(value => !byImporter.purchaseOrders.includes(value)));
  const keptPoCounts = await Promise.all(keptPo.map(value => lineCount(`${q("importers", [importer])}&${q("purchaseOrders", [value])}`)));
  const droppedPoCounts = await Promise.all(droppedPo.map(value => lineCount(`${q("importers", [importer])}&${q("purchaseOrders", [value])}`)));
  const keptCodes = sample(byImporter.products.map(product => product.code));
  const droppedCodes = sample(all.products.map(product => product.code).filter(code => !byImporter.products.some(product => product.code === code)));
  const keptCodeCounts = await Promise.all(keptCodes.map(value => lineCount(`${q("importers", [importer])}&${q("productCodes", [value])}`)));
  const droppedCodeCounts = await Promise.all(droppedCodes.map(value => lineCount(`${q("importers", [importer])}&${q("productCodes", [value])}`)));
  const keptStatuses = await Promise.all(byImporter.statuses.map(status => lineCount(`${q("importers", [importer])}&${q("status", [status])}`)));
  const droppedStatuses = await Promise.all(all.statuses.filter(status => !byImporter.statuses.includes(status))
    .map(status => lineCount(`${q("importers", [importer])}&${q("status", [status])}`)));

  // A PO chosen: the IPs, the products and the groups left are those of its lines.
  const po = all.purchaseOrders[0];
  const byPo = await optionsOf(q("purchaseOrders", [po]));
  const poLines = await lineCount(q("purchaseOrders", [po]));
  const poSamples = [...sample(byPo.ipNumbers).map(value => ["ipNumbers", value]), ...sample(byPo.groups).map(value => ["group", value]),
    ...sample(byPo.products.map(product => product.code)).map(value => ["productCodes", value])];
  const poSampleCounts = await Promise.all(poSamples.map(([key, value]) => lineCount(`${q("purchaseOrders", [po])}&${q(key, [value])}`)));

  // The necessity tree and the ETA tree: a year, a month, the blank item, none chosen and the combination.
  const tree = (options, label) => {
    const days = options.filter(day => day.value !== "");
    const blank = options.find(day => day.value === "")?.rowCount ?? 0;
    const year = days[0]?.value.slice(0, 4) ?? "";
    const month = days[0]?.value.slice(0, 7) ?? "";
    const under = prefix => days.filter(day => day.value.startsWith(prefix)).reduce((sum, day) => sum + day.rowCount, 0);
    return { label, days, blank, year, month, under };
  };
  const trees = [tree(all.necessityDates, "necessity"), tree(all.etaDates, "eta")];
  const treeResults = [];
  for (const { label, days, blank, year, month, under } of trees) {
    const dates = `${label}Dates`;
    const flag = `${label}Blank`;
    const last = days.at(-1)?.value ?? "2026-01-01";
    const own = await optionsOf(q(dates, [month]));
    const period = await optionsOf(`${label === "eta" ? "etaFrom" : "necessityFrom"}=${last}`);
    treeResults.push({ label, year, month, blank,
      inYear: await lineCount(q(dates, [year])), inMonth: await lineCount(q(dates, [month])), onlyBlank: await lineCount(`${flag}=true`),
      none: await lineCount(`${dates}=`), yearAndBlank: await lineCount(`${q(dates, [year])}&${flag}=true`),
      ownItemsKeep: same(own[dates], all[dates]), periodNarrows: period[dates].every(day => day.value !== "" && day.value >= last),
      underYear: under(year), underMonth: under(month) });
  }
  // The summary takes the same items as the table (one heavy calculation, through the gate).
  const [necessity, eta] = treeResults;
  const etaSummary = await ok(app, `${base}/e2e-stages?situation=all&${q("etaDates", [eta.year])}`);
  const noneSummary = await ok(app, `${base}/e2e-stages?situation=all&necessityDates=`);
  const invalid = await call(app, `${base}?etaDates=2026-13`);
  const chartField = await call(app, `${base}/filter-options?stage=T1`);
  const textPart = await call(app, `${base}/filter-options?product=P`);

  // A burst of calls with different filters reads the combinations once in the cache window: no new query after the first call.
  const queriesBefore = stats.queries;
  const started = Date.now();
  const burst = await Promise.all(Array.from({ length: 8 }, (_, index) => call(app,
    `${base}/filter-options?${index % 2 ? q("importers", [importer]) : q("etaDates", [eta.year])}&situation=all`)));
  const burstMs = Date.now() - started;
  const burstQueries = stats.queries - queriesBefore;

  const after = await counts();
  const checks = {
    optionsHoldPreviousRelease: subset(all.groups, oldOptions.groups) && subset(all.purposes, oldOptions.purposes)
      && subset(all.importers, oldOptions.importers) && subset(all.purchaseOrders, oldOptions.purchaseOrders)
      && subset(all.ipNumbers, oldOptions.ipNumbers) && subset(all.products.map(product => product.code), oldOptions.products.map(product => product.code)),
    datesCoverEveryLine: necessityTotal === total && etaTotal === total && total > 0,
    statusesHaveLines: statusCounts.every(count => count > 0) && missingStatusCounts.every(count => count === 0),
    importerKeepsOwnList: same(byImporter.importers, all.importers),
    importerKeepsListsWithLines: keptPo.length > 0 && keptPoCounts.every(count => count > 0) && keptCodeCounts.every(count => count > 0)
      && keptStatuses.every(count => count > 0),
    importerDropsListsWithoutLines: droppedPoCounts.every(count => count === 0) && droppedCodeCounts.every(count => count === 0)
      && droppedStatuses.every(count => count === 0),
    poNarrowsTheOthers: poLines > 0 && poSampleCounts.every(count => count > 0) && byPo.ipNumbers.length <= all.ipNumbers.length,
    poKeepsOwnList: same(byPo.purchaseOrders, all.purchaseOrders),
    yearItemsMatchList: treeResults.every(result => result.year !== "" && result.inYear === result.underYear && result.inYear > 0),
    monthItemsMatchList: treeResults.every(result => result.inMonth === result.underMonth && result.inMonth > 0),
    blankItemMatchesList: treeResults.every(result => result.onlyBlank === result.blank),
    noItemsKeepsNone: treeResults.every(result => result.none === 0) && noneSummary.body.totalCount === 0,
    yearAndBlankAdd: treeResults.every(result => result.yearAndBlank === result.inYear + result.blank),
    summaryTakesItems: etaSummary.body.totalCount === eta.inYear,
    ownItemsDoNotNarrowDates: treeResults.every(result => result.ownItemsKeep),
    ownPeriodNarrowsDates: treeResults.every(result => result.periodNarrows),
    invalidItemRefused: invalid.status === 400,
    chartFieldAndTextPartRefused: chartField.status === 400 && textPart.status === 400,
    burstReadsOnce: burst.every(response => response.status === 200) && burstQueries === 0,
    unchanged: same(before, after),
  };
  const result = {
    scopes: scopes.length, checks, before, after, queries: stats.queries, lines: total,
    options: { firstMs: allCall.ms, groups: all.groups.length, purposes: all.purposes.length, importers: all.importers.length,
      purchaseOrders: all.purchaseOrders.length, ipNumbers: all.ipNumbers.length, products: all.products.length,
      statuses: all.statuses, necessityDays: necessity.days.length, necessityBlank: necessity.blank, etaDays: eta.days.length,
      etaBlank: eta.blank, poLines },
    trees: treeResults, importer, summaryMs: etaSummary.ms,
    burst: { calls: burst.length, ms: burstMs, queries: burstQueries }, heapMb: Math.round(process.memoryUsage().heapUsed / 1048576),
  };
  await writeFile(outputFile, `${JSON.stringify(result, null, 2)}\n`);
  const passed = Object.values(checks).every(Boolean);
  console.log(JSON.stringify({ checks, lines: total, options: result.options, burst: result.burst, summaryMs: result.summaryMs,
    heapMb: result.heapMb, passed }));
  if (!passed) process.exitCode = 1;
} finally {
  await Promise.all(apps.map(app => app.close()));
  await realPool.end();
}
