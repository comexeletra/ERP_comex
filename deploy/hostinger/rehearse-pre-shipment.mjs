// Read-only rehearsal of the Pré Embarque filters (docs/superpowers/specs/2026-12-15-filtros-cascata-e-data-indicadores-design.md):
// the routes of the new release run against erp_po_totvs_hml, every query inside BEGIN READ ONLY ... ROLLBACK, with the scopes
// of every importer. It checks that the lists of `filter-options` (including PO, SC, IP, product code and description) follow the other
// filters using the real table query (a value
// the list offers leaves lines in the table, a value it dropped leaves none), that the date tree items (`necessityDates`,
// `necessityBlank`) filter the summary and the table as the lines' dates say, that a burst of calls reads the combinations once,
// that the lists of the previous release hold the new ones, and that nothing was written.
//
//   MIGRATION_ENV=isolated /opt/node-v24/bin/node --env-file=/etc/import-erp/homologation-db.env \
//     --max-old-space-size=256 rehearse-pre-shipment.mjs <previous release dir> <new release dir> <output.json>
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [previousArgument, nextArgument, outputFile] = process.argv.slice(2);
const databaseUrl = process.env.DATABASE_URL;
if (process.env.MIGRATION_ENV !== "isolated" || !databaseUrl || new URL(databaseUrl).pathname !== "/erp_po_totvs_hml") {
  throw new Error("Use MIGRATION_ENV=isolated with DATABASE_URL targeting only erp_po_totvs_hml.");
}
if (!outputFile) throw new Error("Usage: rehearse-pre-shipment.mjs <previous release> <new release> <output.json>");
const [previousDir, nextDir] = [resolve(previousArgument), resolve(nextArgument)];
const releaseRequire = createRequire(join(nextDir, "package.json"));
const { default: pg } = await import(pathToFileURL(releaseRequire.resolve("pg")).href);
const { default: Fastify } = await import(pathToFileURL(releaseRequire.resolve("fastify")).href);
const load = dir => import(pathToFileURL(join(dir, "dist", "pre-shipment-dashboard.js")).href);
const [previous, next] = await Promise.all([load(previousDir), load(nextDir)]);

const realPool = new pg.Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5_000,
  application_name: "hml-pre-shipment-rehearsal" });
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
    await module.registerPreShipmentDashboardRoutes(app, pool);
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
  const base = "/api/v1/reports/pre-shipment";
  const lineCount = async query => (await ok(app, `${base}/lines?pageSize=1${query ? `&${query}` : ""}`)).body.totalCount;
  const q = (key, values) => values.map(value => `${key}=${encodeURIComponent(value)}`).join("&");

  const allOptions = await ok(app, `${base}/filter-options`);
  const oldOptions = await ok(oldApp, `${base}/filter-options`);
  const total = await lineCount("");
  const summary = await ok(app, `${base}/summary`);

  // The lists hold the previous release's values (the previous one read every item of the scope, the new one the lines).
  const subset = (list, container) => list.every(value => container.includes(value));
  const options = allOptions.body;

  // A mode chosen narrows the other lists: each value it keeps leaves lines in the table with that mode, each one it dropped none.
  const mode = options.modes[0];
  const modeOptions = (await ok(app, `${base}/filter-options?${q("modes", [mode])}`)).body;
  const kept = modeOptions.importers;
  const dropped = options.importers.filter(value => !kept.includes(value));
  const keptCounts = await Promise.all(kept.map(value => lineCount(`${q("modes", [mode])}&${q("importers", [value])}`)));
  const droppedCounts = await Promise.all(dropped.map(value => lineCount(`${q("modes", [mode])}&${q("importers", [value])}`)));
  // The same with the status list: statuses of the mode, then the lines of each.
  const keptStatuses = await Promise.all(modeOptions.statuses.map(status => lineCount(`${q("modes", [mode])}&${q("status", [status])}`)));
  const droppedStatuses = await Promise.all(options.statuses.filter(status => !modeOptions.statuses.includes(status))
    .map(status => lineCount(`${q("modes", [mode])}&${q("status", [status])}`)));

  // PO, SC, IP, product code and description are lists too: a PO chosen leaves, in each of the others, only values that have lines
  // in the table with that PO, and the lines of the PO are those of the exact value (not "contains").
  const po = options.purchaseOrders[0];
  const poOptions = (await ok(app, `${base}/filter-options?${q("purchaseOrder", [po])}`)).body;
  const poLines = await lineCount(q("purchaseOrder", [po]));
  const sampled = (key, values) => values.slice(0, 5).map(value => [key, value]);
  const poSamples = [...sampled("scNumber", poOptions.scNumbers), ...sampled("ipNumber", poOptions.ipNumbers),
    ...sampled("productCode", poOptions.productCodes), ...sampled("productDescription", poOptions.productDescriptions)];
  const poSampleCounts = await Promise.all(poSamples.map(([key, value]) => lineCount(`${q("purchaseOrder", [po])}&${q(key, [value])}`)));
  const droppedSc = options.scNumbers.filter(value => !poOptions.scNumbers.includes(value)).slice(0, 5);
  const droppedScCounts = await Promise.all(droppedSc.map(value => lineCount(`${q("purchaseOrder", [po])}&${q("scNumber", [value])}`)));
  const partOfPo = await lineCount(q("purchaseOrder", [po.slice(0, -1)]));

  // The date tree: a year, a month, the blank item, none chosen, and the combination.
  const days = options.necessityDates.filter(day => day.value !== "");
  const blank = options.necessityDates.find(day => day.value === "")?.rowCount ?? 0;
  const year = days[0]?.value.slice(0, 4) ?? "";
  const month = days[0]?.value.slice(0, 7) ?? "";
  const under = prefix => days.filter(day => day.value.startsWith(prefix)).reduce((sum, day) => sum + day.rowCount, 0);
  const inYear = await lineCount(q("necessityDates", [year]));
  const inMonth = await lineCount(q("necessityDates", [month]));
  const onlyBlank = await lineCount("necessityBlank=true");
  const none = await lineCount("necessityDates=");
  const yearAndBlank = await lineCount(`${q("necessityDates", [year])}&necessityBlank=true`);
  const yearSummary = await ok(app, `${base}/summary?${q("necessityDates", [year])}`);
  const noneSummary = await ok(app, `${base}/summary?necessityDates=`);
  // The own items do not narrow the date list; the own De/Até does.
  const ownItems = (await ok(app, `${base}/filter-options?${q("necessityDates", [month])}`)).body;
  const ownPeriod = (await ok(app, `${base}/filter-options?necessityFrom=${days.at(-1)?.value ?? "2026-01-01"}`)).body;
  const invalid = await call(app, `${base}/lines?necessityDates=2026-13`);
  const chartField = await call(app, `${base}/filter-options?aging=upTo45`);
  // The chart selection (aging) is not a field of the form; the SC, a list since 2026-12-15, is.
  const listField = await call(app, `${base}/filter-options?${q("scNumber", [options.scNumbers[0]])}`);

  // A burst of calls with different filters reads the combinations once in the cache window: no new query after the first call.
  const queriesBefore = stats.queries;
  const started = Date.now();
  const burst = await Promise.all(Array.from({ length: 8 }, (_, index) => call(app,
    `${base}/filter-options?${index % 2 ? q("modes", [mode]) : q("necessityDates", [year])}&${q("status", [options.statuses[0]])}`)));
  const burstMs = Date.now() - started;
  const burstQueries = stats.queries - queriesBefore;

  const after = await counts();
  const byStatus = Object.entries(summary.body.byStatus).filter(([, part]) => part.products > 0).map(([status]) => status);
  const checks = {
    optionsHoldPreviousRelease: ["demands", "requesters", "groups", "suppliers", "purposes", "importers", "modes"]
      .every(key => subset(options[key], oldOptions.body[key])),
    datesCoverEveryLine: options.necessityDates.reduce((sum, day) => sum + day.rowCount, 0) === total && total === summary.body.totalProducts,
    statusesAreThoseOfTheSummary: same(options.statuses, ["AGUARDANDO PRODUÇÃO", "AGUARDANDO EMBARQUE", "AGUARDANDO CHEGADA", "DESEMBARAÇO",
      "ENTREGUE", "CANCELADO"].filter(status => byStatus.includes(status))),
    modeKeepsListsWithLines: kept.length > 0 && keptCounts.every(count => count > 0) && keptStatuses.every(count => count > 0),
    modeDropsListsWithoutLines: droppedCounts.every(count => count === 0) && droppedStatuses.every(count => count === 0),
    textFieldsAreLists: ["purchaseOrders", "scNumbers", "ipNumbers", "productCodes", "productDescriptions"]
      .every(key => Array.isArray(options[key]) && options[key].length > 0),
    poKeepsOwnList: same(poOptions.purchaseOrders, options.purchaseOrders),
    poNarrowsTheOthers: poLines > 0 && poSampleCounts.every(count => count > 0) && poOptions.scNumbers.length <= options.scNumbers.length,
    poDropsValuesWithoutLines: droppedScCounts.every(count => count === 0),
    poIsAnExactValue: partOfPo === 0 || po.slice(0, -1) === po,
    modeKeepsItsOwnList: same(modeOptions.modes, options.modes),
    yearItemsMatchList: year !== "" && inYear === under(year) && inYear > 0,
    monthItemsMatchList: inMonth === under(month) && inMonth > 0,
    blankItemMatchesList: onlyBlank === blank,
    noItemsKeepsNone: none === 0 && noneSummary.body.totalProducts === 0,
    yearAndBlankAdd: yearAndBlank === inYear + blank,
    summaryTakesItems: yearSummary.body.totalProducts === inYear,
    ownItemsDoNotNarrowDates: same(ownItems.necessityDates, options.necessityDates),
    ownPeriodNarrowsDates: ownPeriod.necessityDates.every(day => day.value !== "" && day.value >= (days.at(-1)?.value ?? "")),
    invalidItemRefused: invalid.status === 400,
    chartFieldRefusedListFieldTaken: chartField.status === 400 && listField.status === 200,
    burstReadsOnce: burst.every(response => response.status === 200) && burstQueries === 0,
    unchanged: same(before, after),
  };
  const result = {
    scopes: scopes.length, checks, before, after, queries: stats.queries, lines: total,
    options: { firstMs: allOptions.ms, importers: options.importers.length, modes: options.modes, statuses: options.statuses,
      priorities: options.priorities, days: days.length, blank, demands: options.demands.length, suppliers: options.suppliers.length,
      purchaseOrders: options.purchaseOrders.length, scNumbers: options.scNumbers.length, ipNumbers: options.ipNumbers.length,
      productCodes: options.productCodes.length, productDescriptions: options.productDescriptions.length, poLines },
    mode, year, month, inYear, inMonth, kept: kept.length, dropped: dropped.length,
    burst: { calls: burst.length, ms: burstMs, queries: burstQueries }, heapMb: Math.round(process.memoryUsage().heapUsed / 1048576),
  };
  await writeFile(outputFile, `${JSON.stringify(result, null, 2)}\n`);
  const passed = Object.values(checks).every(Boolean);
  console.log(JSON.stringify({ checks, lines: total, options: result.options, burst: result.burst, heapMb: result.heapMb, passed }));
  if (!passed) process.exitCode = 1;
} finally {
  await Promise.all(apps.map(app => app.close()));
  await realPool.end();
}
