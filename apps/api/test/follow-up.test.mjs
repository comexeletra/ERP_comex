import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { registerAuthorization } from "../dist/authorization.js";
import { FOLLOW_UP_COLUMNS, registerFollowUpRoutes } from "../dist/follow-up.js";

const actorId = "00000000-0000-4000-8000-000000000001";
const poId = "00000000-0000-4000-8000-000000000051";
const itemId = "00000000-0000-4000-8000-000000000052";
const secondItemId = "00000000-0000-4000-8000-000000000053";
const processId = "00000000-0000-4000-8000-000000000054";
const cancelledProcessId = "00000000-0000-4000-8000-000000000055";
const allocationId = "00000000-0000-4000-8000-000000000056";

const purchaseOrder = { id: poId, number: "030201", importer: "ELETRA MATRIZ", supplierText: "EX000495",
  orderDate: "2026-06-02", analyst: "Nathália", siNumber: "SI-7" };
const item = { id: itemId, lineNumber: 1, productCode: "P-1", description: "Medidor", orderedQuantity: "100.00000000",
  unit: "UN", unitPrice: "2.50000000", currencyCode: "USD", ncm: "90283031", priority: "Prioridade", requester: "PCM - JESSICA",
  scNumber: "001234", demand: "Plano comercial", demandType: "MTS", purpose: "Revenda", costCenter: "CC-1", draftPo: "D-9",
  category: "WATER METER", group: "Water", remarks: "Urgente", necessityDate: "2026-12-20", scApprovalDate: "2026-05-02",
  poApprovalDate: "2026-06-03", poSentDate: "2026-06-04", sourceStatus: null };
const secondItem = { ...item, id: secondItemId, lineNumber: 2, productCode: "P-2", description: "Cabo", unitPrice: "10.00000000",
  demand: "Pós-venda", demandType: "Não MTS", necessityDate: null };
const process = { id: processId, ip_number: "IPH034A/2026", importer: "ELETRA MATRIZ", transport_mode: "SEA", incoterm: "FOB",
  broker: "Broker 1", port_loading: "NGB", port_discharge: "PECEM", etd: "2026-09-01", bl_number: "BL-1", bl_date: "2026-09-03",
  arrival_date: null, logistics_status: null, ip_totvs_date: "2026-08-10", priority: "Prioridade", customs_channel: null };

const preRows = [
  { line_id: allocationId, line_kind: "ALLOCATION", line_quantity: "60.00000000", factory_ship_date: null,
    purchase_order: purchaseOrder, item, process },
  { line_id: itemId, line_kind: "BALANCE", line_quantity: "40.00000000", factory_ship_date: null,
    purchase_order: purchaseOrder, item, process: null },
  { line_id: secondItemId, line_kind: "BALANCE", line_quantity: "5.00000000", factory_ship_date: null,
    purchase_order: purchaseOrder, item: secondItem, process: null },
];
const documents = [
  { id: "00000000-0000-4000-8000-000000000057", process_id: processId, kind: "INVOICE", status: "ACTIVE", number: "INV-1",
    purchase_order_item_id: itemId, quantity: "60.00000000", unit_price: "2.50000000", amount: null, currency_code: "USD" },
  { id: "00000000-0000-4000-8000-000000000058", process_id: processId, kind: "NF", status: "ACTIVE", number: "NF-9",
    purchase_order_item_id: null, issue_date: "2026-10-30", homologation_date: "2026-11-02" },
];
const postRows = [
  { id: processId, ip_number: "IPH034A/2026", importer: "ELETRA MATRIZ", record_status: "ACTIVE", logistics_status: null,
    priority: "Prioridade", supplier: "EX000495", transport_mode: "SEA", incoterm: "FOB", port_loading: "NGB",
    port_discharge: "PECEM", broker: "Broker 1", bl_number: "BL-1", etd: "2026-09-01", eta_confirmed: null, ete_confirmed: null,
    bl_date: "2026-09-03", actual_port_departure_date: null, freight_currency: "USD", freight_cost: "1500.00", container_number: "MSCU1",
    container_type: "40'GP", container_quantity: "0.50000000", forwarder: "Fwd", documents_ok_date: "2026-09-10",
    arrival_date: "2026-10-20", storage_due_override: null, taxes_paid_brl: "900.10", duimp_number: "26BR1",
    duimp_date: "2026-10-21", customs_channel: "VERDE", clearance_date: "2026-10-25", nf_request_date: "2026-10-26",
    delivery_date: null, fine_brl: null, storage_brl: null, demurrage_brl: "10.00", demurrage_container_quantity: "1" },
  { id: cancelledProcessId, ip_number: "IPC001/2026",
    importer: "ELETRA FOR", record_status: "CANCELLED", logistics_status: null, priority: null, supplier: "ZLINK",
    transport_mode: "AIR", etd: "2026-08-01", bl_date: null, arrival_date: null, delivery_date: null },
];

async function followUpApp(t, { pre = preRows, post = postRows, docs = documents, scopes = ["ELETRA MATRIZ", "ELETRA FOR"], cache } = {}) {
  const queries = [];
  const pool = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (sql.includes("identity.erp_user AS u")) {
        return { rows: scopes.map(importer_code => ({ role: "Consulta", importer_code })) };
      }
      if (sql.includes("line_kind")) return { rows: [{ total_count: pre.length, items: pre }] };
      if (sql.includes("follow_up_ip")) return { rows: post };
      if (sql.includes("FROM imports.process_document")) return { rows: docs };
      return { rows: [] };
    },
  };
  const app = Fastify();
  t.after(() => app.close());
  app.decorateRequest("authContext", null);
  await registerAuthorization(app, pool);
  app.addHook("onRequest", async request => {
    request.authContext = { issuer: "ci", subject: "reader", userId: actorId, displayName: null, sessionToken: "ci" };
  });
  await registerFollowUpRoutes(app, pool, undefined, cache);
  return { app, queries };
}

const rowsUrl = query => `/api/v1/follow-up/rows?${new URLSearchParams(query)}`;
const optionsUrl = query => `/api/v1/follow-up/filter-options?${new URLSearchParams(query)}`;
const cellsOf = body => body.items.map(item => item.cells);

test("the columns follow the letters and headers of the Follow Up spreadsheet", () => {
  // Same letters as migration.source_row (CANONICAL_PRE/CANONICAL_POST of the historical loader).
  assert.deepEqual(FOLLOW_UP_COLUMNS.pre.map(column => [column.key, column.header]), [
    ["B", "Necessity"], ["C", "Priority"], ["D", "Alert"], ["E", "Status"], ["F", "Importer"], ["G", "Demand"],
    ["H", "Requester"], ["I", "SC Totvs"], ["J", "SC Appr. Date"], ["K", "Finalidade"], ["L", "Cost Center"],
    ["M", "Draft PO"], ["N", "PO Totvs"], ["O", "PO Date"], ["P", "PO Appr. Date"], ["Q", "PO Sent Date"],
    ["R", "Supplier"], ["S", "Category"], ["T", "Product Code"], ["U", "Product Description"], ["V", "NCM"],
    ["W", "Qty"], ["X", "Unit Price"], ["Y", "Total Price"], ["Z", "Currency"], ["AA", "Remarks"], ["AB", "IP Number"],
    ["AC", "IP Date Totvs"], ["AD", "Mode"], ["AE", "Incoterm"], ["AF", "Broker"], ["AG", "POL"], ["AH", "POD"],
    ["AI", "ETD"], ["AJ", "ETA"], ["AK", "Transit Time"], ["AL", "Invoice"], ["AM", "BL Number"], ["AN", "BL Date"],
    ["AO", "Arrival"], ["AP", "Duimp"], ["AQ", "Duimp Date"], ["AR", "Channel"], ["AS", "Clearance"], ["AT", "ETE"],
    ["AU", "NF Request"], ["AV", "NF"], ["AW", "NF Issue Date"], ["AX", "Delivery Date"], ["AY", "LT Total"],
    ["AZ", "Rupture Risk"], ["BC", "SI"], ["BD", "Analyst"], ["BE", "Group"],
  ]);
  assert.deepEqual(FOLLOW_UP_COLUMNS.post.map(column => [column.key, column.header]), [
    ["B", "IP Number"], ["C", "Priority"], ["D", "Alert"], ["E", "Status"], ["F", "Importer"], ["G", "Supplier"],
    ["H", "Invoice"], ["I", "Currency"], ["J", "Total Amount"], ["K", "Mode"], ["L", "Incoterm"], ["M", "POL"],
    ["N", "POD"], ["O", "Broker"], ["P", "BL Number"], ["Q", "ETD"], ["R", "Transit Time"], ["S", "ETA"],
    ["T", "ETE Eletra"], ["U", "BL Date"], ["V", "Freight Ccy."], ["W", "Freight Cost"], ["X", "Container"],
    ["Y", "Ctnr Type"], ["Z", "Ctnr Qty"], ["AA", "Forwarder"], ["AB", "Doc ok"], ["AC", "Arrival"], ["AD", "Due Storage"],
    ["AE", "Taxes Paid (R$)"], ["AF", "Duimp"], ["AG", "Duimp Date"], ["AH", "Channel"], ["AI", "Clearance"],
    ["AJ", "NF Request"], ["AK", "NF"], ["AL", "NF Issue Date"], ["AM", "NF Homolog."], ["AN", "Delivery Date"],
    ["AP", "Fines R$"], ["AQ", "Storage R$"], ["AR", "Demurrage R$"], ["AS", "Qty Ctnr Dem"],
  ]);
  // The platform calculates these with the spreadsheet rules; the screen marks them.
  const calculated = sheet => FOLLOW_UP_COLUMNS[sheet].filter(column => column.calculated).map(column => column.header);
  assert.deepEqual(calculated("pre"), ["Alert", "Status", "Total Price", "ETA", "Transit Time", "ETE", "LT Total", "Rupture Risk"]);
  assert.deepEqual(calculated("post"), ["Alert", "Status", "Transit Time", "ETA", "ETE Eletra", "Due Storage"]);
});

test("the Pre sheet has one row per allocation and balance, with the IP repeated on the allocation", async t => {
  const { app, queries } = await followUpApp(t);
  const response = await app.inject({ method: "GET", url: rowsUrl({ sheet: "pre" }) });
  assert.equal(response.statusCode, 200, response.body);
  const body = response.json();
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(body.totalCount, 3);
  assert.deepEqual(body.columns.slice(0, 2), [
    { key: "B", header: "Necessity", type: "date", calculated: false },
    { key: "C", header: "Priority", type: "text", calculated: false },
  ]);
  const [allocation, balance, second] = body.items;
  assert.equal(allocation.id, allocationId);
  assert.equal(allocation.purchaseOrderId, poId);
  assert.equal(allocation.processId, processId);
  assert.deepEqual(allocation.cells, {
    B: "2026-12-20", C: "Prioridade", D: "Conferir chegada da carga", E: "AGUARDANDO CHEGADA", F: "ELETRA MATRIZ",
    G: "MTS", H: "PCM - JESSICA", I: "001234", J: "2026-05-02", K: "Revenda", L: "CC-1", M: "D-9", N: "030201",
    O: "2026-06-02", P: "2026-06-03", Q: "2026-06-04", R: "EX000495", S: "WATER METER", T: "P-1", U: "Medidor",
    V: "90283031", W: "60", X: "2.5", Y: "150", Z: "USD", AA: "Urgente", AB: "IPH034A/2026", AC: "2026-08-10", AD: "SEA",
    AE: "FOB", AF: "Broker 1", AG: "NGB", AH: "PECEM", AI: "2026-09-01", AJ: "2026-10-26", AK: "55", AL: "INV-1",
    AM: "BL-1", AN: "2026-09-03", AO: null, AP: null, AQ: null, AR: null, AS: null, AT: "2026-11-05", AU: null,
    AV: "NF-9", AW: "2026-10-30", AX: null, AY: null, AZ: "SEM RISCO", BC: "SI-7", BD: "Nathália", BE: "Water",
  });
  // The balance has no IP: the IP columns and the IP calculations stay empty.
  assert.equal(balance.processId, null);
  assert.equal(balance.cells.E, "AGUARDANDO PRODUÇÃO");
  assert.equal(balance.cells.W, "40");
  assert.equal(balance.cells.Y, "100");
  for (const key of ["D", "AB", "AI", "AJ", "AK", "AL", "AT", "AV", "AY", "AZ"]) assert.equal(balance.cells[key], null, key);
  // Not MTS: the Demand column shows the origin of the demand, as the spreadsheet did.
  assert.equal(second.cells.G, "Pós-venda");
  // Every line of the user's importers, whatever the status, in one calculation.
  const lineQuery = queries.find(query => query.sql.includes("line_kind"));
  assert.deepEqual(lineQuery.params[0], ["ELETRA MATRIZ", "ELETRA FOR"]);
  assert.ok(lineQuery.params.includes("all"));
  assert.equal(lineQuery.params.at(-2), null, "no page in the database: the filters run on the calculated rows");
});

test("column filters, search, importer, sort and pages run on the spreadsheet cells", async t => {
  const { app, queries } = await followUpApp(t);
  const get = async query => {
    const response = await app.inject({ method: "GET", url: rowsUrl({ sheet: "pre", ...query }) });
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  };
  // Chosen values, the excluded ones, the blank value and the text part.
  assert.deepEqual(cellsOf(await get({ filters: JSON.stringify({ T: { values: ["P-2"] } }) })).map(cells => cells.T), ["P-2"]);
  assert.deepEqual(cellsOf(await get({ filters: JSON.stringify({ T: { values: ["P-2"], exclude: true } }) }))
    .map(cells => cells.W), ["60", "40"]);
  assert.deepEqual(cellsOf(await get({ filters: JSON.stringify({ AB: { values: [""] } }) })).map(cells => cells.W), ["40", "5"]);
  assert.deepEqual(cellsOf(await get({ filters: JSON.stringify({ U: "cab" }) })).map(cells => cells.T), ["P-2"]);
  // A date matches as stored and as the screen shows it (MM/DD/YYYY).
  assert.equal((await get({ filters: JSON.stringify({ AI: { text: "09/01/2026" } }) })).totalCount, 1);
  assert.equal((await get({ filters: JSON.stringify({ AI: { text: "2026-09" } }) })).totalCount, 1);
  // Several filters combine with AND.
  assert.equal((await get({ filters: JSON.stringify({ T: { values: ["P-1"] }, W: { values: ["40"] } }) })).totalCount, 1);
  // The general search looks at every cell.
  assert.deepEqual(cellsOf(await get({ search: "iph034a" })).map(cells => cells.W), ["60"]);
  // Numbers sort as numbers, blanks last.
  assert.deepEqual(cellsOf(await get({ sortColumn: "W", sortDirection: "asc" })).map(cells => cells.W), ["5", "40", "60"]);
  assert.deepEqual(cellsOf(await get({ sortColumn: "AI", sortDirection: "desc" })).map(cells => cells.AI), ["2026-09-01", null, null]);
  // Pages.
  const second = await get({ page: "2", pageSize: "2" });
  assert.equal(second.totalCount, 3);
  assert.deepEqual(cellsOf(second).map(cells => cells.W), ["5"]);
  // The importer goes to the database as the exact importer.
  await get({ importer: "ELETRA MATRIZ" });
  assert.ok(queries.filter(query => query.sql.includes("line_kind")).at(-1).params.some(param =>
    Array.isArray(param) && param.length === 1 && param[0] === "ELETRA MATRIZ"));
});

test("invalid sheets, filters and sorts are refused", async t => {
  const { app } = await followUpApp(t);
  for (const query of [{ sheet: "all" }, { sheet: "pre", filters: "{" }, { sheet: "pre", filters: JSON.stringify({ ZZ: "x" }) },
    { sheet: "post", filters: JSON.stringify({ BE: "x" }) }, { sheet: "pre", sortColumn: "W" },
    { sheet: "pre", sortColumn: "BA", sortDirection: "asc" }, { sheet: "pre", pageSize: "500" },
    { sheet: "pre", filters: JSON.stringify({ T: { values: Array.from({ length: 501 }, (_, index) => `P-${index}`) } }) }]) {
    const response = await app.inject({ method: "GET", url: rowsUrl(query) });
    assert.equal(response.statusCode, 400, JSON.stringify(query));
  }
});

test("a list filter takes up to 500 chosen values, as the search lists of the block select", async t => {
  const { app } = await followUpApp(t);
  const values = Array.from({ length: 500 }, (_, index) => `P-${index}`);
  const response = await app.inject({ method: "GET", url: rowsUrl({ sheet: "pre", filters: JSON.stringify({ N: { values } }) }) });
  assert.equal(response.statusCode, 200, response.body);
});

test("period filters keep the dates inside the range, with both ends, and drop the blanks", async t => {
  const { app } = await followUpApp(t);
  const total = async filters => {
    const response = await app.inject({ method: "GET", url: rowsUrl({ sheet: "pre", filters: JSON.stringify(filters) }) });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().totalCount;
  };
  // Necessity: two lines on 2026-12-20 and one without date.
  assert.equal(await total({ B: { from: "2026-12-01" } }), 2);
  assert.equal(await total({ B: { from: "2026-12-21" } }), 0);
  assert.equal(await total({ B: { to: "2026-12-19" } }), 0);
  assert.equal(await total({ B: { to: "2026-12-20" } }), 2);
  assert.equal(await total({ B: { from: "2026-12-20", to: "2026-12-20" } }), 2);
  // A period on the calculated ETA, and on a column with no date in any row.
  assert.equal(await total({ AJ: { from: "2026-10-26", to: "2026-10-26" } }), 1);
  assert.equal(await total({ AJ: { from: "2026-10-27" } }), 0);
  assert.equal(await total({ AO: { from: "2000-01-01" } }), 0);
  // Combined with another column filter by AND.
  assert.equal(await total({ O: { from: "2026-06-01", to: "2026-06-30" } }), 3);
  assert.equal(await total({ O: { from: "2026-06-01", to: "2026-06-30" }, T: { values: ["P-2"] } }), 1);
  const post = await app.inject({ method: "GET", url: rowsUrl({ sheet: "post",
    filters: JSON.stringify({ U: { from: "2026-09-01", to: "2026-09-30" } }) }) });
  assert.deepEqual(post.json().items.map(row => row.cells.B), ["IPH034A/2026"]);
});

test("a period filter is refused on a column without dates and with broken dates", async t => {
  const { app } = await followUpApp(t);
  for (const filters of [{ T: { from: "2026-01-01" } }, { B: { from: "01/12/2026" } }, { B: { from: "2026-02-31" } },
    { B: { to: "2026-13-01" } }, { B: { from: "2026-12-31", to: "2026-12-01" } }, { B: { from: "2026-12-01", extra: "x" } }]) {
    const response = await app.inject({ method: "GET", url: rowsUrl({ sheet: "pre", filters: JSON.stringify(filters) }) });
    assert.equal(response.statusCode, 400, JSON.stringify(filters));
  }
});

test("date items keep the rows whose date starts with a chosen year, month or day, and the blanks when asked", async t => {
  const { app } = await followUpApp(t);
  const total = async (filters, sheet = "pre") => {
    const response = await app.inject({ method: "GET", url: rowsUrl({ sheet, filters: JSON.stringify(filters) }) });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().totalCount;
  };
  // Necessity: two lines on 2026-12-20 and one without date.
  assert.equal(await total({ B: { dates: ["2026"] } }), 2);
  assert.equal(await total({ B: { dates: ["2026-12"] } }), 2);
  assert.equal(await total({ B: { dates: ["2026-12-20"] } }), 2);
  assert.equal(await total({ B: { dates: ["2026-11", "2025"] } }), 0);
  assert.equal(await total({ B: { dates: ["2025", "2026-12-20"] } }), 2);
  // An empty list is a filter that chooses nothing; only the blank item chooses the rows without date.
  assert.equal(await total({ B: { dates: [] } }), 0);
  assert.equal(await total({ B: { blank: true } }), 1);
  assert.equal(await total({ B: { dates: [], blank: true } }), 1);
  assert.equal(await total({ B: { dates: ["2026"], blank: true } }), 3);
  assert.equal(await total({ B: { blank: false } }), 3);
  // The items and the period add up: a period never lets a row without date through.
  assert.equal(await total({ B: { dates: ["2026"], from: "2026-12-01", to: "2026-12-31" } }), 2);
  assert.equal(await total({ B: { dates: ["2026-12-20"], from: "2026-12-21" } }), 0);
  assert.equal(await total({ B: { dates: ["2026"], blank: true, from: "2026-12-01" } }), 2);
  // And they combine with the filters of other columns, and apply to the Post sheet.
  assert.equal(await total({ B: { dates: ["2026-12"] }, T: { values: ["P-2"] } }), 0);
  assert.equal(await total({ B: { blank: true }, T: { values: ["P-2"] } }), 1);
  assert.equal(await total({ U: { dates: ["2026-09"] } }, "post"), 1);
  assert.equal(await total({ U: { dates: ["2026-08"] } }, "post"), 0);
});

test("date items are refused on a column without dates, with a malformed prefix and over 200 items", async t => {
  const { app } = await followUpApp(t);
  const tooMany = Array.from({ length: 201 }, (_, index) => `${2000 + index}`);
  for (const filters of [{ T: { dates: ["2026"] } }, { T: { blank: true } }, { B: { dates: ["26"] } }, { B: { dates: ["2026-1"] } },
    { B: { dates: ["2026-13"] } }, { B: { dates: ["2026-00"] } }, { B: { dates: ["2026-02-31"] } }, { B: { dates: ["2026-12-20T00"] } },
    { B: { dates: ["12/2026"] } }, { B: { dates: [""] } }, { B: { dates: "2026" } }, { B: { blank: "yes" } }, { B: { dates: tooMany } }]) {
    const response = await app.inject({ method: "GET", url: rowsUrl({ sheet: "pre", filters: JSON.stringify(filters) }) });
    assert.equal(response.statusCode, 400, JSON.stringify(filters).slice(0, 80));
  }
  const accepted = await app.inject({ method: "GET", url: rowsUrl({ sheet: "pre",
    filters: JSON.stringify({ B: { dates: tooMany.slice(0, 200) } }) }) });
  assert.equal(accepted.statusCode, 200, accepted.body);
});

test("the options of a date column are the dates of the rows the other filters leave, with the blank last", async t => {
  const { app } = await followUpApp(t);
  const get = async filters => (await app.inject({ method: "GET",
    url: optionsUrl({ sheet: "pre", columns: "B,AJ,T", filters: JSON.stringify(filters) }) })).json().columns;
  const all = await get({});
  assert.deepEqual(all.B.items, [{ value: "2026-12-20", rowCount: 2 }, { value: "", rowCount: 1 }]);
  // Its own chosen items do not narrow it, as in the other lists, so a date can be ticked again.
  const own = await get({ B: { dates: ["2026-12"] } });
  assert.deepEqual(own.B.items, all.B.items);
  assert.deepEqual((await get({ B: { dates: [], blank: true } })).B.items, all.B.items);
  // Its own period does narrow it: the list shows the dates inside De/Até, and no blank.
  assert.deepEqual((await get({ B: { from: "2026-12-21" } })).B.items, []);
  assert.deepEqual((await get({ B: { from: "2026-12-01", dates: ["2025"] } })).B.items, [{ value: "2026-12-20", rowCount: 2 }]);
  // The other columns narrow it, and its items narrow the other columns.
  assert.deepEqual((await get({ T: { values: ["P-2"] } })).B.items, [{ value: "", rowCount: 1 }]);
  const byDate = await get({ B: { dates: ["2026"] } });
  assert.deepEqual(byDate.T.items, [{ value: "P-1", rowCount: 2 }]);
  assert.deepEqual((await get({ B: { blank: true } })).T.items, [{ value: "P-2", rowCount: 1 }]);
});

test("the filter options list the values of every requested column in one calculation", async t => {
  const { app, queries } = await followUpApp(t, { scopes: ["ELETRA FOR"] });
  const response = await app.inject({ method: "GET", url: optionsUrl({ sheet: "pre", columns: "G,T,AD" }) });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(response.json(), { sheet: "pre", columns: {
    G: { items: [{ value: "MTS", rowCount: 2 }, { value: "Pós-venda", rowCount: 1 }], hasMore: false },
    T: { items: [{ value: "P-1", rowCount: 2 }, { value: "P-2", rowCount: 1 }], hasMore: false },
    AD: { items: [{ value: "SEA", rowCount: 1 }, { value: "", rowCount: 2 }], hasMore: false },
  } });
  // One calculation for all the columns, over the importers of the user.
  const lineQueries = queries.filter(query => query.sql.includes("line_kind"));
  assert.equal(lineQueries.length, 1);
  assert.deepEqual(lineQueries[0].params[0], ["ELETRA FOR"]);
  const post = (await app.inject({ method: "GET", url: optionsUrl({ sheet: "post", columns: "G,K,O" }) })).json();
  assert.deepEqual(post.columns.G.items, [{ value: "EX000495", rowCount: 1 }, { value: "ZLINK", rowCount: 1 }]);
  assert.deepEqual(post.columns.K.items, [{ value: "AIR", rowCount: 1 }, { value: "SEA", rowCount: 1 }]);
  assert.deepEqual(post.columns.O.items, [{ value: "Broker 1", rowCount: 1 }, { value: "", rowCount: 1 }]);
});

test("the rows and the options of a burst share one calculation for a few seconds", async t => {
  let time = 0;
  const { app, queries } = await followUpApp(t, { cache: { ttlMs: 15000, now: () => time } });
  const calculations = () => queries.filter(query => query.sql.includes("line_kind")).length;
  await Promise.all([app.inject({ method: "GET", url: rowsUrl({ sheet: "pre" }) }),
    app.inject({ method: "GET", url: optionsUrl({ sheet: "pre", columns: "G" }) })]);
  assert.equal(calculations(), 1);
  // Other filters, sorts and pages read the same rows.
  const filtered = await app.inject({ method: "GET", url: rowsUrl({ sheet: "pre", sortColumn: "W", sortDirection: "asc",
    filters: JSON.stringify({ G: { values: ["MTS"] } }) }) });
  assert.deepEqual(cellsOf(filtered.json()).map(cells => cells.W), ["40", "60"]);
  assert.equal(calculations(), 1);
  // Another sheet or another importer is another calculation.
  await app.inject({ method: "GET", url: rowsUrl({ sheet: "post" }) });
  await app.inject({ method: "GET", url: rowsUrl({ sheet: "pre", importer: "ELETRA FOR" }) });
  assert.equal(calculations(), 2);
  assert.equal(queries.filter(query => query.sql.includes("follow_up_ip")).length, 1);
  // After the time the rows are calculated again.
  time = 15000;
  await app.inject({ method: "GET", url: rowsUrl({ sheet: "pre" }) });
  assert.equal(calculations(), 3);
});

test("the options of each column follow the other filters, search and importer, but not its own filter", async t => {
  const { app, queries } = await followUpApp(t);
  const get = async query => (await app.inject({ method: "GET", url: optionsUrl({ sheet: "pre", columns: "G,T,AD", ...query }) })).json().columns;
  // Product code P-2 narrows Demand and Mode to what its rows have; the Product code list keeps both codes.
  const byProduct = await get({ filters: JSON.stringify({ T: { values: ["P-2"] } }) });
  assert.deepEqual(byProduct.G.items, [{ value: "Pós-venda", rowCount: 1 }]);
  assert.deepEqual(byProduct.AD.items, [{ value: "", rowCount: 1 }]);
  assert.deepEqual(byProduct.T.items, [{ value: "P-1", rowCount: 2 }, { value: "P-2", rowCount: 1 }]);
  // Mode SEA leaves the rows of the allocation; the Mode list keeps every mode.
  const byMode = await get({ filters: JSON.stringify({ AD: { values: ["SEA"] } }) });
  assert.deepEqual(byMode.G.items, [{ value: "MTS", rowCount: 1 }]);
  assert.deepEqual(byMode.T.items, [{ value: "P-1", rowCount: 1 }]);
  assert.deepEqual(byMode.AD.items, [{ value: "SEA", rowCount: 1 }, { value: "", rowCount: 2 }]);
  // Filters combine: the options only have what passes all the other columns, and a period counts too.
  const both = await get({ filters: JSON.stringify({ T: { values: ["P-1"] }, AD: { values: ["SEA"] } }) });
  assert.deepEqual(both.G.items, [{ value: "MTS", rowCount: 1 }]);
  assert.deepEqual(both.T.items, [{ value: "P-1", rowCount: 1 }]);
  const byPeriod = await get({ filters: JSON.stringify({ O: { from: "2030-01-01" } }) });
  assert.deepEqual(byPeriod.G.items, []);
  // The general search narrows them too.
  const bySearch = await get({ search: "cabo" });
  assert.deepEqual(bySearch.T.items, [{ value: "P-2", rowCount: 1 }]);
  // The importer goes to the database, as in the rows.
  await get({ importer: "ELETRA FOR" });
  assert.ok(queries.filter(query => query.sql.includes("line_kind")).at(-1).params.some(param =>
    Array.isArray(param) && param.length === 1 && param[0] === "ELETRA FOR"));
});

test("the Importer is a list like the others: narrowed by the other filters and not by its own", async t => {
  const { app } = await followUpApp(t);
  const get = async filters => (await app.inject({ method: "GET",
    url: optionsUrl({ sheet: "pre", columns: "F,T", filters: JSON.stringify(filters) }) })).json().columns;
  const byProduct = await get({ T: { values: ["P-2"] } });
  assert.deepEqual(byProduct.F.items, [{ value: "ELETRA MATRIZ", rowCount: 1 }]);
  const byImporter = await get({ F: { values: ["ELETRA FOR"], exclude: false } });
  assert.deepEqual(byImporter.T.items, []);
  assert.deepEqual(byImporter.F.items, [{ value: "ELETRA MATRIZ", rowCount: 3 }]);
});

test("the filter options refuse missing, malformed and unknown columns and broken filters", async t => {
  const { app } = await followUpApp(t);
  for (const query of [{ sheet: "pre" }, { sheet: "pre", columns: "" }, { sheet: "pre", columns: "g" },
    { sheet: "post", columns: "BE" }, { sheet: "all", columns: "G" }, { sheet: "pre", columns: "G", filters: "{" },
    { sheet: "pre", columns: "G", filters: JSON.stringify({ T: { from: "2026-01-01" } }) },
    { sheet: "pre", columns: "G", filters: JSON.stringify({ ZZ: "x" }) }, { sheet: "pre", columns: "G", extra: "x" },
    { sheet: "pre", columns: Array.from({ length: 21 }, () => "G").join(",") }]) {
    const response = await app.inject({ method: "GET", url: optionsUrl(query) });
    assert.equal(response.statusCode, 400, JSON.stringify(query));
  }
  assert.equal((await app.inject({ method: "GET", url: "/api/v1/follow-up/column-values?sheet=pre&column=T" })).statusCode, 404);
});

test("the Post sheet has one row per IP with its invoices, NFs and costs", async t => {
  const { app, queries } = await followUpApp(t);
  const response = await app.inject({ method: "GET", url: rowsUrl({ sheet: "post" }) });
  assert.equal(response.statusCode, 200, response.body);
  const [ip, cancelled] = response.json().items;
  assert.equal(ip.processId, processId);
  assert.equal(ip.purchaseOrderId, null);
  assert.deepEqual(ip.cells, {
    B: "IPH034A/2026", C: "Prioridade", D: "Conferir entrega", E: "DESEMBARAÇO", F: "ELETRA MATRIZ", G: "EX000495",
    H: "INV-1", I: "USD", J: "150", K: "SEA", L: "FOB", M: "NGB", N: "PECEM", O: "Broker 1", P: "BL-1", Q: "2026-09-01",
    R: "55", S: "2026-10-26", T: "2026-11-05", U: "2026-09-03", V: "USD", W: "1500", X: "MSCU1", Y: "40'GP", Z: "0.5",
    AA: "Fwd", AB: "2026-09-10", AC: "2026-10-20", AD: "2026-10-29", AE: "900.1", AF: "26BR1", AG: "2026-10-21",
    AH: "VERDE", AI: "2026-10-25", AJ: "2026-10-26", AK: "NF-9", AL: "2026-10-30", AM: "2026-11-02", AN: null,
    AP: null, AQ: null, AR: "10", AS: "1",
  });
  // A cancelled IP record is CANCELADO, as in the Post Shipment dashboard, and has no alert.
  assert.equal(cancelled.cells.E, "CANCELADO");
  assert.equal(cancelled.cells.D, null);
  const ipQuery = queries.find(query => query.sql.includes("follow_up_ip"));
  assert.deepEqual(ipQuery.params[0], ["ELETRA MATRIZ", "ELETRA FOR"]);
  assert.match(ipQuery.sql, /record_status <> 'DELETED'/u);
  const documentQuery = queries.find(query => query.sql.includes("FROM imports.process_document"));
  assert.deepEqual(documentQuery.params[0], [processId, cancelledProcessId]);
});

test("invoices of several currencies keep each total with its currency", async t => {
  const docs = [
    { id: "a", process_id: processId, kind: "INVOICE", status: "ACTIVE", number: "INV-2", purchase_order_item_id: null,
      amount: "10.00000000", currency_code: "USD" },
    { id: "b", process_id: processId, kind: "INVOICE", status: "ACTIVE", number: "INV-1", purchase_order_item_id: null,
      amount: "20.50000000", currency_code: "CNY" },
  ];
  const { app } = await followUpApp(t, { post: [postRows[0]], docs });
  const [ip] = (await app.inject({ method: "GET", url: rowsUrl({ sheet: "post" }) })).json().items;
  assert.equal(ip.cells.H, "INV-1, INV-2");
  assert.equal(ip.cells.I, "CNY, USD");
  assert.equal(ip.cells.J, "20.5 CNY / 10 USD");
});

test("historical invoices keep their total without a currency", async t => {
  // The historical load wrote the Total Amount of the Post sheet without the currency.
  const historical = [
    { id: "a", process_id: processId, kind: "INVOICE", status: "ACTIVE", number: "INV-H", purchase_order_item_id: null,
      amount: "1234.50000000", currency_code: null },
    { id: "b", process_id: processId, kind: "INVOICE", status: "ACTIVE", number: "INV-H2", purchase_order_item_id: null,
      amount: "0.50000000", currency_code: null },
  ];
  const { app } = await followUpApp(t, { post: [postRows[0]], docs: historical });
  const [ip] = (await app.inject({ method: "GET", url: rowsUrl({ sheet: "post" }) })).json().items;
  assert.equal(ip.cells.I, null);
  assert.equal(ip.cells.J, "1235");
  const mixed = [...historical, { id: "c", process_id: processId, kind: "INVOICE", status: "ACTIVE", number: "INV-1",
    purchase_order_item_id: null, amount: "10.00000000", currency_code: "USD" }];
  const { app: mixedApp } = await followUpApp(t, { post: [postRows[0]], docs: mixed });
  const [mixedIp] = (await mixedApp.inject({ method: "GET", url: rowsUrl({ sheet: "post" }) })).json().items;
  assert.equal(mixedIp.cells.I, "USD");
  assert.equal(mixedIp.cells.J, "10 USD / 1235");
});

// What each filter field of the block shows: the column header it points to in the spreadsheet.
const fieldHeaders = { importer: "Importer", po: "PO Totvs", ip: "IP Number", invoice: "Invoice", productCode: "Product Code", demand: "Demand",
  priority: "Priority", purpose: "Finalidade", supplier: "Supplier", mode: "Mode", broker: "Broker", group: "Group", eta: "ETA",
  etd: "ETD", blDate: "BL Date", scApprovalDate: "SC Appr. Date", poDate: "PO Date", poApprovalDate: "PO Appr. Date",
  poSentDate: "PO Sent Date", arrival: "Arrival", deliveryDate: "Delivery Date" };

test("every filter field of the screen points to a column of its sheet with the right kind", async () => {
  const { FOLLOW_UP_FIELDS } = await import("../../web/lib/follow-up.ts");
  for (const sheet of ["pre", "post"]) {
    assert.ok(FOLLOW_UP_FIELDS[sheet].length > 0);
    for (const field of FOLLOW_UP_FIELDS[sheet]) {
      const column = FOLLOW_UP_COLUMNS[sheet].find(item => item.key === field.column);
      assert.ok(column, `${sheet} ${field.id}: column ${field.column}`);
      assert.equal(column.header, fieldHeaders[field.id], `${sheet} ${field.id}`);
      assert.equal(column.type, field.kind === "period" ? "date" : "text", `${sheet} ${field.id}`);
    }
  }
});

test("the queries of the web screen are accepted by the routes", async t => {
  const { followUpRowsQuery, followUpOptionsQuery, followUpUrlQuery, FOLLOW_UP_FIELDS } = await import("../../web/lib/follow-up.ts");
  const { app } = await followUpApp(t);
  const view = { sheet: "pre", search: "P-", filters: { F: { values: ["ELETRA MATRIZ"], exclude: false }, T: { values: ["P-1"], exclude: false },
    U: { text: "med" }, O: { from: "2026-06-01", to: "2026-06-30" } }, sort: { column: "W", direction: "desc" }, page: 1 };
  const rows = await app.inject({ method: "GET", url: `/api/v1/follow-up/rows?${followUpRowsQuery(view)}` });
  assert.equal(rows.statusCode, 200, rows.body);
  assert.deepEqual(cellsOf(rows.json()).map(cells => cells.W), ["60", "40"]);
  // The address of the screen is the query of the API; the date tree (prefixes and the blank) is a filter the routes read.
  assert.equal(followUpUrlQuery(view).toString(), followUpRowsQuery(view).toString());
  const dated = { ...view, filters: { B: { dates: ["2026-12", "2025"], blank: false, from: "2026-01-01" } } };
  const byDate = await app.inject({ method: "GET", url: `/api/v1/follow-up/rows?${followUpRowsQuery(dated)}` });
  assert.equal(byDate.statusCode, 200, byDate.body);
  assert.equal(byDate.json().totalCount, 2);
  // The lists accept the same importer, search and filters as the rows, and narrow by them.
  const scoped = await app.inject({ method: "GET", url: `/api/v1/follow-up/filter-options?${followUpOptionsQuery("pre", view)}` });
  assert.equal(scoped.statusCode, 200, scoped.body);
  assert.deepEqual(scoped.json().columns.G.items, [{ value: "MTS", rowCount: 2 }]);
  for (const sheet of ["pre", "post"]) {
    const empty = { sheet, search: "", filters: {}, sort: null, page: 1 };
    const response = await app.inject({ method: "GET", url: `/api/v1/follow-up/rows?${followUpRowsQuery(empty)}` });
    assert.equal(response.statusCode, 200, response.body);
    // The options come for the lists and for the date columns, whose tree lists the dates the rows have.
    const lists = FOLLOW_UP_FIELDS[sheet].filter(field => field.kind !== "text").map(field => field.column);
    const options = await app.inject({ method: "GET", url: `/api/v1/follow-up/filter-options?${followUpOptionsQuery(sheet)}` });
    assert.equal(options.statusCode, 200, options.body);
    assert.deepEqual(Object.keys(options.json().columns).sort(), [...lists].sort());
  }
});
