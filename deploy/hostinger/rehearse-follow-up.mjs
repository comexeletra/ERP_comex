// Read-only rehearsal of the live Follow Up (docs/PLANO_FOLLOW_UP_VIVO.md): the routes of a release run against
// erp_po_totvs_hml, every query inside BEGIN READ ONLY ... ROLLBACK, with the scopes of every importer. It checks the
// rows against the database (line count, quantity per PO, the IP of each row, one row per IP and its dates), times the
// calls, checks the options of the filter block and a period filter against the database, sends a burst of calls and
// checks that nothing was written.
//
//   MIGRATION_ENV=isolated /opt/node-v24/bin/node --env-file=/etc/import-erp/homologation-db.env \
//     --max-old-space-size=256 rehearse-follow-up.mjs <release dir> <output.json>
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [releaseArgument, outputFile] = process.argv.slice(2);
const databaseUrl = process.env.DATABASE_URL;
if (process.env.MIGRATION_ENV !== "isolated" || !databaseUrl || new URL(databaseUrl).pathname !== "/erp_po_totvs_hml") {
  throw new Error("Use MIGRATION_ENV=isolated with DATABASE_URL targeting only erp_po_totvs_hml.");
}
if (!outputFile) throw new Error("Usage: rehearse-follow-up.mjs <release dir> <output.json>");
const releaseDir = resolve(releaseArgument);
const releaseRequire = createRequire(join(releaseDir, "package.json"));
const { default: pg } = await import(pathToFileURL(releaseRequire.resolve("pg")).href);
const { default: Fastify } = await import(pathToFileURL(releaseRequire.resolve("fastify")).href);
const { registerFollowUpRoutes } = await import(pathToFileURL(join(releaseDir, "dist", "follow-up.js")).href);

const realPool = new pg.Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5_000,
  application_name: "hml-follow-up-rehearsal" });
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

const app = Fastify();
try {
  const target = (await readOnly("SELECT current_database() AS database, current_user AS role")).rows[0];
  if (target.database !== "erp_po_totvs_hml" || target.role !== "import_erp_hml_app") {
    throw new Error("The rehearsal requires erp_po_totvs_hml with role import_erp_hml_app.");
  }
  const scopes = (await readOnly(`SELECT coalesce(array_agg(DISTINCT importer), '{}') AS importers FROM (
    SELECT importer FROM procurement.purchase_order UNION SELECT importer FROM imports.import_process) AS scoped`)).rows[0].importers;
  // The routes run as they are registered; the session check is not part of the rehearsal.
  app.addHook("onRequest", async request => { request.authorizationContext = { importerScopes: scopes }; });
  await registerFollowUpRoutes(app, pool);
  const counts = async () => (await readOnly(`SELECT
    (SELECT count(*) FROM procurement.po_item_allocation)::int AS allocations,
    (SELECT count(*) FROM procurement.purchase_order_item)::int AS items,
    (SELECT count(*) FROM imports.import_process)::int AS processes,
    (SELECT count(*) FROM audit.audit_log)::int AS audits`)).rows[0];
  const before = await counts();
  const timed = async url => {
    const started = Date.now();
    const response = await app.inject({ method: "GET", url });
    if (response.statusCode !== 200) throw new Error(`${url}: ${response.statusCode} ${response.body}`);
    return { body: response.json(), ms: Date.now() - started };
  };
  const all = async sheet => {
    const first = await timed(`/api/v1/follow-up/rows?sheet=${sheet}&pageSize=100`);
    const items = [...first.body.items];
    let nextPageMs = null;
    for (let page = 2; items.length < first.body.totalCount; page++) {
      const next = await timed(`/api/v1/follow-up/rows?sheet=${sheet}&pageSize=100&page=${page}`);
      nextPageMs ??= next.ms;
      items.push(...next.body.items);
    }
    return { ...first, items, nextPageMs };
  };

  // Pre: one row per active allocation of an active or closed PO, plus the balances, as the product lines screen.
  const pre = await all("pre");
  const expectedPre = (await readOnly(`SELECT
    (SELECT count(*) FROM procurement.po_item_allocation AS a
      JOIN procurement.purchase_order_item AS item ON item.id = a.purchase_order_item_id
      JOIN procurement.purchase_order AS po ON po.id = item.purchase_order_id
      WHERE a.status = 'ACTIVE' AND po.lifecycle_status IN ('ACTIVE', 'CLOSED'))::int AS allocations`)).rows[0];
  const preAllocations = pre.items.filter(row => row.processId !== null);
  const poIds = [...new Set(pre.items.map(row => row.purchaseOrderId))];
  const samplePos = poIds.filter((_, index) => index % Math.max(1, Math.floor(poIds.length / 8)) === 0).slice(0, 8);
  const poChecks = [];
  for (const id of samplePos) {
    const db = (await readOnly(`SELECT po.external_number, po.importer,
        (SELECT coalesce(sum(a.quantity), 0)::text FROM procurement.po_item_allocation AS a
          JOIN procurement.purchase_order_item AS item ON item.id = a.purchase_order_item_id
          WHERE item.purchase_order_id = po.id AND a.status = 'ACTIVE') AS allocated
      FROM procurement.purchase_order AS po WHERE po.id = $1`, [id])).rows[0];
    const rows = preAllocations.filter(row => row.purchaseOrderId === id);
    const allocated = rows.reduce((sum, row) => sum + Number(row.cells.W), 0);
    poChecks.push({ po: db.external_number, rows: rows.length, allocated, dbAllocated: Number(db.allocated),
      ok: Math.abs(allocated - Number(db.allocated)) < 1e-6 && rows.every(row => row.cells.N === db.external_number
        && row.cells.F === db.importer) });
  }

  // Post: one row per IP that is not deleted, with the IP dates of the database.
  const post = await all("post");
  const dbIps = (await readOnly(`SELECT id, ip_number, etd::text AS etd, arrival_date::text AS arrival,
      delivery_date::text AS delivery FROM imports.import_process WHERE record_status <> 'DELETED'`)).rows;
  const byId = new Map(post.items.map(row => [row.processId, row]));
  const ipMismatches = dbIps.filter(ip => {
    const row = byId.get(ip.id);
    return !row || row.cells.B !== ip.ip_number || row.cells.Q !== ip.etd || row.cells.AC !== ip.arrival
      || row.cells.AN !== ip.delivery;
  }).map(ip => ip.ip_number);
  // The IP of each Pre allocation is an IP of the Post sheet.
  const preIpsOutsidePost = [...new Set(preAllocations.map(row => row.processId))].filter(id => !byId.has(id));
  const withInvoice = post.items.filter(row => row.cells.H !== null);

  // Filters, the options of the filter block, a period and a burst of clicks.
  const filtered = await timed(`/api/v1/follow-up/rows?sheet=pre&filters=${encodeURIComponent(JSON.stringify({ AB: { values: [""] } }))}`);
  // The options of the filter block come in one request; the modes must be those of the IPs in the database.
  const options = await timed("/api/v1/follow-up/filter-options?sheet=post&columns=K,G,O,C");
  const dbModes = (await readOnly(`SELECT coalesce(transport_mode, '') AS value, count(*)::int AS "rowCount"
    FROM imports.import_process WHERE record_status <> 'DELETED' GROUP BY 1`)).rows;
  const sortedModes = rows => [...rows].sort((a, b) => a.value.localeCompare(b.value));
  // The options follow the other filters: with the mode SEA chosen, the Broker list only has the brokers of SEA IPs, and the
  // Mode list itself is not narrowed by its own filter.
  const seaOptions = await timed(`/api/v1/follow-up/filter-options?sheet=post&columns=K,O&filters=${encodeURIComponent(JSON.stringify({ K: { values: ["SEA"], exclude: false } }))}`);
  const dbSeaBrokers = (await readOnly(`SELECT coalesce(broker, '') AS value, count(*)::int AS "rowCount"
    FROM imports.import_process WHERE record_status <> 'DELETED' AND transport_mode = 'SEA' GROUP BY 1`)).rows;
  // A period on the ETD (Q): the rows inside it are those of the database, both ends included.
  const period = { from: "2026-01-01", to: "2026-12-31" };
  const periodRows = await timed(`/api/v1/follow-up/rows?sheet=post&filters=${encodeURIComponent(JSON.stringify({ Q: period }))}`);
  const dbPeriod = (await readOnly(`SELECT count(*)::int AS total FROM imports.import_process
    WHERE record_status <> 'DELETED' AND etd BETWEEN $1 AND $2`, [period.from, period.to])).rows[0].total;
  const periodRefused = await app.inject({ method: "GET",
    url: `/api/v1/follow-up/rows?sheet=post&filters=${encodeURIComponent(JSON.stringify({ B: period }))}` });
  // The items of the date tree on the ETD (Q): a year chosen, the blank, and the dates the list brings are those of the database.
  const dbEtd = (await readOnly(`SELECT coalesce(etd::text, '') AS value, count(*)::int AS "rowCount"
    FROM imports.import_process WHERE record_status <> 'DELETED' GROUP BY 1`)).rows;
  const etdYear = dbEtd.find(item => item.value)?.value.slice(0, 4) ?? "";
  const dbEtdYear = dbEtd.filter(item => item.value.startsWith(etdYear) && item.value).reduce((sum, item) => sum + item.rowCount, 0);
  const dbEtdBlank = dbEtd.find(item => item.value === "")?.rowCount ?? 0;
  const dateFilter = filter => encodeURIComponent(JSON.stringify({ Q: filter }));
  const yearRows = await timed(`/api/v1/follow-up/rows?sheet=post&filters=${dateFilter({ dates: [etdYear] })}`);
  const blankRows = await timed(`/api/v1/follow-up/rows?sheet=post&filters=${dateFilter({ blank: true })}`);
  const dateOptions = await timed(`/api/v1/follow-up/filter-options?sheet=post&columns=Q&filters=${dateFilter({ dates: [etdYear], blank: true })}`);
  const dateRefused = await app.inject({ method: "GET",
    url: `/api/v1/follow-up/rows?sheet=post&filters=${encodeURIComponent(JSON.stringify({ B: { dates: ["2026"] } }))}` });
  const burstStarted = Date.now();
  await Promise.all(Array.from({ length: 5 }, (_, index) =>
    app.inject({ method: "GET", url: `/api/v1/follow-up/rows?sheet=${index % 2 ? "post" : "pre"}&page=${index + 1}` })));
  const burstMs = Date.now() - burstStarted;

  const after = await counts();
  const checks = {
    preRowsAreAllocationsPlusBalances: preAllocations.length === expectedPre.allocations,
    preQuantitiesMatch: poChecks.every(check => check.ok),
    postRowPerIp: post.body.totalCount === dbIps.length && ipMismatches.length === 0,
    preIpsInPost: preIpsOutsidePost.length === 0,
    withoutIpFilterKeepsBalances: filtered.body.totalCount === pre.body.totalCount - preAllocations.length,
    // The next page of the same sheet reuses the calculation of the first one (cache of a few seconds).
    cacheReusesCalculation: pre.nextPageMs !== null && pre.nextPageMs < Math.max(500, pre.ms / 2),
    optionsMatchDatabase: JSON.stringify(sortedModes(options.body.columns.K.items)) === JSON.stringify(sortedModes(dbModes)),
    optionsFollowOtherFilters: JSON.stringify(sortedModes(seaOptions.body.columns.O.items)) === JSON.stringify(sortedModes(dbSeaBrokers))
      && JSON.stringify(sortedModes(seaOptions.body.columns.K.items)) === JSON.stringify(sortedModes(dbModes)),
    periodMatchesDatabase: periodRows.body.totalCount === dbPeriod && dbPeriod > 0,
    periodRefusedOnText: periodRefused.statusCode === 400,
    dateItemsMatchDatabase: etdYear !== "" && yearRows.body.totalCount === dbEtdYear && blankRows.body.totalCount === dbEtdBlank,
    dateOptionsMatchDatabase: JSON.stringify(sortedModes(dateOptions.body.columns.Q.items)) === JSON.stringify(sortedModes(dbEtd)),
    dateItemsRefusedOnText: dateRefused.statusCode === 400,
    unchanged: JSON.stringify(before) === JSON.stringify(after),
  };
  const result = {
    scopes: scopes.length, checks, before, after, queries: stats.queries,
    pre: { rows: pre.body.totalCount, allocations: preAllocations.length, balances: pre.body.totalCount - preAllocations.length,
      firstPageMs: pre.ms, nextPageMs: pre.nextPageMs, sample: poChecks },
    post: { rows: post.body.totalCount, ips: dbIps.length, withInvoice: withInvoice.length,
      withInvoiceWithoutTotal: withInvoice.filter(row => row.cells.J === null).length, mismatches: ipMismatches.slice(0, 20),
      firstPageMs: post.ms },
    filteredMs: filtered.ms, optionsMs: options.ms, modes: options.body.columns.K.items,
    period: { ...period, rows: periodRows.body.totalCount, dbRows: dbPeriod, ms: periodRows.ms }, burstMs,
    heapMb: Math.round(process.memoryUsage().heapUsed / 1048576),
  };
  await writeFile(outputFile, `${JSON.stringify(result, null, 2)}\n`);
  const passed = Object.values(checks).every(Boolean);
  console.log(JSON.stringify({ checks, pre: { rows: result.pre.rows, ms: pre.ms }, post: { rows: result.post.rows, ms: post.ms },
    burstMs, heapMb: result.heapMb, passed }));
  if (!passed) process.exitCode = 1;
} finally {
  await app.close();
  await realPool.end();
}
