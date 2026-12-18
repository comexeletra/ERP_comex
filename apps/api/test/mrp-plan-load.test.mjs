import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Fastify from "fastify";
import { registerAuthorization } from "../dist/authorization.js";
import { mrpNumberKey, refuseMrpPlanRows, summarizeMrpPlan } from "../dist/mrp-plan-load.js";
import { referenceLoadBody, registerReferenceLoadRoutes } from "../dist/reference-loads.js";

// Load of the MRP workbook (docs/superpowers/specs/2026-12-18-mrp-plan-load-design.md): only the date the
// commercial plan was received, by PO and SC, kept as a reference load and never written into SCs or POs.

const actorId = "00000000-0000-4000-8000-000000000090";
const sha = "b".repeat(64);
const rows = [
  { sourceRow: 3, poNumber: "14619", scNumber: "11413", receivedDate: "2025-07-05" },
  { sourceRow: 4, poNumber: "14619", scNumber: "11413", receivedDate: "2025-07-05" },
  { sourceRow: 5, poNumber: "16116", scNumber: "11977", receivedDate: "2025-08-05" },
];
const body = { kind: "MRP_PLAN", fileName: "FUP POS - MRP.xlsx", fileSha256: sha, rows };
const reasons = list => list.map(item => [item.sourceRow, item.reason]);

test("PO and SC numbers compare without zeros on the left, spaces or case", () => {
  assert.equal(mrpNumberKey("011413"), mrpNumberKey(" 11413 "));
  assert.equal(mrpNumberKey("0"), "");
  assert.equal(mrpNumberKey("ab-01"), "AB-01");
  assert.equal(mrpNumberKey(""), "");
});

test("refuses unreadable dates, rows without PO and SC, repeated rows and the same PO or SC and PO pair with two dates", () => {
  assert.deepEqual(refuseMrpPlanRows(rows), []);
  const base = { poNumber: "1", scNumber: "2", receivedDate: "2026-01-02" };
  assert.deepEqual(reasons(refuseMrpPlanRows([
    { ...base, sourceRow: 3, receivedDate: "" },
    { ...base, sourceRow: 4, receivedDate: "2026-02-30" },
    { ...base, sourceRow: 5, poNumber: "", scNumber: " " },
    { ...base, sourceRow: 6 },
    { ...base, sourceRow: 6, poNumber: "9", scNumber: "9" },
    { ...base, sourceRow: 7, poNumber: "001", scNumber: "02", receivedDate: "2026-03-03" },
    { ...base, sourceRow: 8, poNumber: "01", scNumber: "7", receivedDate: "2026-03-04" },
    { ...base, sourceRow: 9, poNumber: "001", scNumber: "2" },
  ])), [[3, "DATE_INVALID"], [4, "DATE_INVALID"], [5, "KEY_MISSING"], [6, "ROW_REPEATED"], [7, "DATE_CONFLICT"], [8, "DATE_CONFLICT"]]);
});

test("a PO with several SCs and an SC with several POs are not conflicts while the dates agree", () => {
  assert.deepEqual(refuseMrpPlanRows([
    { sourceRow: 3, poNumber: "1", scNumber: "10", receivedDate: "2026-01-02" },
    { sourceRow: 4, poNumber: "1", scNumber: "11", receivedDate: "2026-01-02" },
    { sourceRow: 5, poNumber: "2", scNumber: "10", receivedDate: "2026-01-02" },
    { sourceRow: 6, poNumber: "", scNumber: "12", receivedDate: "2026-01-09" },
  ]), []);
});

test("an SC split in two POs with two dates is kept: each PO has its own date (SC 019725 of the real workbook)", () => {
  assert.deepEqual(refuseMrpPlanRows([
    { sourceRow: 274, poNumber: "29570", scNumber: "19725", receivedDate: "2026-07-05" },
    { sourceRow: 275, poNumber: "29570", scNumber: "19725", receivedDate: "2026-07-05" },
    { sourceRow: 276, poNumber: "29165", scNumber: "19725", receivedDate: "2026-07-17" },
  ]), []);
  // Without a PO on one side the SC cannot tell which date is right.
  assert.deepEqual(reasons(refuseMrpPlanRows([
    { sourceRow: 3, poNumber: "", scNumber: "19725", receivedDate: "2026-07-05" },
    { sourceRow: 4, poNumber: "29165", scNumber: "19725", receivedDate: "2026-07-17" },
  ])), [[4, "DATE_CONFLICT"]]);
});

test("the summary counts rows, distinct SCs and POs and the repeated lines", () => {
  assert.deepEqual(summarizeMrpPlan(rows), { rows: 3, scs: 2, pos: 2, repeated: 1 });
  assert.deepEqual(summarizeMrpPlan([{ sourceRow: 3, poNumber: "", scNumber: "5", receivedDate: "2026-01-02" }]),
    { rows: 1, scs: 1, pos: 0, repeated: 0 });
});

test("the body takes only the MRP fields and at most 5000 rows", () => {
  assert.equal(referenceLoadBody.safeParse(body).success, true);
  assert.equal(referenceLoadBody.safeParse({ ...body, rows: [{ ...rows[0], extra: 1 }] }).success, false);
  assert.equal(referenceLoadBody.safeParse({ ...body, rows: [{ ...rows[0], poNumber: "9".repeat(41) }] }).success, false);
  assert.equal(referenceLoadBody.safeParse({ ...body, rows: [] }).success, false);
  assert.equal(referenceLoadBody.safeParse({ ...body, rows: Array.from({ length: 5001 }, (_, i) => ({ ...rows[0], sourceRow: i + 1 })) }).success, false);
});

async function fixture(t, { role = "Administrador", latest = null, lookupLoad = null, lookupRows = [] } = {}) {
  const writes = [];
  let inserted = null;
  const load = () => inserted ?? latest;
  function answer(sql, values = []) {
    if (sql.includes("identity.erp_user AS u")) return { rows: [{ role, importer_code: null }] };
    if (sql.includes("SELECT DISTINCT importer")) return { rows: [] };
    if (sql.includes("FROM catalog.reference_load AS load")) return { rows: load() ? [load()] : [] };
    if (sql.includes("FROM catalog.reference_load WHERE kind = 'MRP_PLAN'")) return { rows: lookupLoad ? [lookupLoad] : [] };
    if (sql.includes("FROM catalog.reference_mrp_plan_row")) {
      const [, scKeys, poKeys] = values;
      const key = value => value.trim().toUpperCase().replace(/^0+/u, "");
      return { rows: lookupRows.filter(row => scKeys.includes(key(row.scNumber)) || poKeys.includes(key(row.poNumber))) };
    }
    return undefined;
  }
  const pool = {
    async query(sql, values = []) {
      writes.push({ sql, values, pool: true });
      const result = answer(sql, values);
      if (result) return result;
      throw new Error(`Unexpected pool query: ${sql}`);
    },
    async connect() {
      return {
        async query(sql, values = []) {
          writes.push({ sql, values });
          if (sql.includes("INSERT INTO catalog.reference_load")) {
            inserted = { id: values[0], kind: values[1], fileName: values[2], fileSha256: values[3], rowCount: values[4],
              summary: JSON.parse(values[5]), loadedAt: "2026-12-18T15:00:00.000Z", loadedBy: "Admin" };
          }
          return answer(sql, values) ?? { rows: [], rowCount: 1 };
        },
        release() {},
      };
    },
  };
  const app = Fastify();
  t.after(() => app.close());
  app.decorateRequest("authContext", null);
  await registerAuthorization(app, pool);
  app.addHook("onRequest", async request => {
    request.authContext = { issuer: "ci", subject: "admin", userId: actorId, displayName: null, sessionToken: "ci" };
  });
  await registerReferenceLoadRoutes(app, pool);
  return { app, writes };
}
const dataWrites = writes => writes.filter(write => !write.sql.includes("identity.erp_user") && !write.sql.includes("SELECT DISTINCT importer"));

test("only Master and Administrador preview and load MRP plans", async t => {
  for (const role of ["Importação", "Compras", "PCM", "Fiscal", "Consulta"]) {
    const { app, writes } = await fixture(t, { role });
    for (const url of ["/api/v1/reference-loads/preview", "/api/v1/reference-loads"]) {
      assert.equal((await app.inject({ method: "POST", url, payload: body })).statusCode, 403, `${role} ${url}`);
    }
    assert.equal(dataWrites(writes).length, 0);
  }
});

test("the preview summarizes the file, flags the same file as the latest load and writes nothing", async t => {
  const { app, writes } = await fixture(t);
  const preview = (await app.inject({ method: "POST", url: "/api/v1/reference-loads/preview", payload: body })).json();
  assert.deepEqual(preview, { kind: "MRP_PLAN", refused: [], summary: { rows: 3, scs: 2, pos: 2, repeated: 1 }, ncms: [], sameAsLatest: false });
  assert.equal(writes.some(write => /INSERT|UPDATE/u.test(write.sql)), false);
  const again = await fixture(t, { latest: { id: "x", kind: "MRP_PLAN", fileName: "a.xlsx", fileSha256: sha, rowCount: 3, summary: {},
    loadedAt: "2026-12-01T00:00:00.000Z", loadedBy: "Admin" } });
  assert.equal((await again.app.inject({ method: "POST", url: "/api/v1/reference-loads/preview", payload: body })).json().sameAsLatest, true);
});

test("a refused row is a 422 and nothing is written", async t => {
  const { app, writes } = await fixture(t);
  const response = await app.inject({ method: "POST", url: "/api/v1/reference-loads",
    payload: { ...body, rows: [...rows, { sourceRow: 6, poNumber: "1", scNumber: "2", receivedDate: "" }] } });
  assert.equal(response.statusCode, 422, response.body);
  assert.equal(response.json().code, "REFERENCE_ROWS_REFUSED");
  assert.equal(writes.some(write => /INSERT|UPDATE/u.test(write.sql)), false);
});

test("the load keeps the rows in their own table with one audit record and changes no catalog entry, SC or PO", async t => {
  const { app, writes } = await fixture(t);
  const response = await app.inject({ method: "POST", url: "/api/v1/reference-loads", payload: body });
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.json().alreadyLoaded, false);
  const load = writes.find(write => write.sql.includes("INSERT INTO catalog.reference_load"));
  assert.deepEqual([load.values[1], load.values[2], load.values[3], load.values[4]], ["MRP_PLAN", body.fileName, sha, 3]);
  assert.deepEqual(JSON.parse(load.values[5]), { rows: 3, scs: 2, pos: 2, repeated: 1 });
  const rowsInsert = writes.find(write => write.sql.includes("INSERT INTO catalog.reference_mrp_plan_row"));
  assert.ok(rowsInsert, "rows are inserted");
  assert.equal(rowsInsert.values[0], load.values[0]);
  assert.deepEqual(JSON.parse(rowsInsert.values[1]), rows);
  assert.ok(writes.some(write => write.sql.includes("pg_advisory_xact_lock") && write.values[0] === "catalog:reference-load:MRP_PLAN"));
  assert.ok(writes.some(write => /INSERT INTO audit\./u.test(write.sql)), "audit record");
  assert.equal(writes.some(write => /(INSERT INTO|UPDATE) (catalog\.entry|procurement\.)/u.test(write.sql)), false);
});

test("the same file again keeps the latest load and inserts nothing", async t => {
  const latest = { id: "00000000-0000-4000-8000-000000000091", kind: "MRP_PLAN", fileName: "FUP.xlsx", fileSha256: sha, rowCount: 3,
    summary: {}, loadedAt: "2026-12-01T00:00:00.000Z", loadedBy: "Admin" };
  const { app, writes } = await fixture(t, { latest });
  const response = await app.inject({ method: "POST", url: "/api/v1/reference-loads", payload: body });
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.json().alreadyLoaded, true);
  assert.equal(writes.some(write => /INSERT INTO/u.test(write.sql)), false);
});

test("the load list brings the latest MRP load next to the other two", async t => {
  const { app } = await fixture(t);
  const list = (await app.inject({ method: "GET", url: "/api/v1/reference-loads" })).json();
  assert.deepEqual(Object.keys(list).sort(), ["manufacturerList", "mrpPlan", "productDatabase"]);
});

test("M084 only widens the load kinds, adds the immutable MRP rows table and grants the application roles", async () => {
  const migration = (await readFile(new URL("../migrations/M084_reference_mrp_plan.sql", import.meta.url), "utf8")).replace(/\r\n/gu, "\n");
  assert.match(migration, /DROP CONSTRAINT reference_load_kind_check/u);
  assert.match(migration, /CHECK \(kind IN \('PRODUCT_DATABASE', 'MANUFACTURER_LIST', 'MRP_PLAN'\)\)/u);
  assert.match(migration, /CREATE TABLE catalog\.reference_mrp_plan_row/u);
  assert.match(migration, /plan_received_date date NOT NULL/u);
  assert.match(migration, /PRIMARY KEY \(load_id, source_row\)/u);
  assert.match(migration, /ON DELETE RESTRICT/u);
  assert.match(migration, /BEFORE UPDATE OR DELETE ON catalog\.reference_mrp_plan_row/u);
  assert.match(migration, /GRANT SELECT, INSERT ON catalog\.reference_mrp_plan_row/u);
  assert.doesNotMatch(migration, /\bDELETE FROM\b|\bUPDATE catalog\.|\bUPDATE procurement\.|INSERT INTO procurement\./u);
});

const lookupLoad = { id: "00000000-0000-4000-8000-000000000092", fileName: "FUP POS - MRP.xlsx", loadedAt: "2026-12-18T15:00:00.000Z" };
const lookupRows = [
  { poNumber: "14619", scNumber: "11413", receivedDate: "2025-07-05" },
  { poNumber: "16116", scNumber: "11977", receivedDate: "2025-08-05" },
];
// SC 19725 has two POs with two dates: the SC answers with the date of the PO that has more rows and says it is ambiguous.
const splitRows = [
  { poNumber: "29570", scNumber: "19725", receivedDate: "2026-07-05" },
  { poNumber: "29570", scNumber: "19725", receivedDate: "2026-07-05" },
  { poNumber: "29165", scNumber: "19725", receivedDate: "2026-07-17" },
  { poNumber: "7", scNumber: "8", receivedDate: "2026-02-02" },
  { poNumber: "9", scNumber: "8", receivedDate: "2026-01-01" },
];
const lookup = async (app, query) => app.inject({ method: "GET", url: `/api/v1/reference-loads/mrp-plan${query}` });

test("the lookup answers the date of each SC and PO asked, ignoring zeros on the left, and reads once", async t => {
  const { app, writes } = await fixture(t, { role: "Compras", lookupLoad, lookupRows });
  const response = await lookup(app, "?sc=011413&sc=99999&po=016116&po=000");
  assert.equal(response.statusCode, 200, response.body);
  assert.deepEqual(response.json(), { load: lookupLoad, dates: [
    { source: "SC", number: "011413", receivedDate: "2025-07-05" },
    { source: "PO", number: "016116", receivedDate: "2025-08-05" },
  ] });
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(writes.filter(write => write.sql.includes("catalog.reference_mrp_plan_row")).length, 1);
});

test("a single SC or PO in the query string works the same as a list", async t => {
  const { app } = await fixture(t, { role: "PCM", lookupLoad, lookupRows });
  assert.deepEqual((await lookup(app, "?sc=11977")).json().dates, [{ source: "SC", number: "11977", receivedDate: "2025-08-05" }]);
  assert.deepEqual((await lookup(app, "?po=14619")).json().dates, [{ source: "PO", number: "14619", receivedDate: "2025-07-05" }]);
});

test("without a load, or without numbers, there is no date and no row is read", async t => {
  const none = await fixture(t, { role: "Compras", lookupRows });
  assert.deepEqual((await lookup(none.app, "?sc=11413")).json(), { load: null, dates: [] });
  const empty = await fixture(t, { role: "Compras", lookupLoad, lookupRows });
  assert.deepEqual((await lookup(empty.app, "")).json(), { load: lookupLoad, dates: [] });
  assert.equal([...none.writes, ...empty.writes].some(write => write.sql.includes("catalog.reference_mrp_plan_row")), false);
});

test("more than 200 numbers, or a number over 40 characters, is a 400", async t => {
  const { app } = await fixture(t, { role: "Compras", lookupLoad, lookupRows });
  const many = Array.from({ length: 201 }, (_, i) => `sc=${i + 1}`).join("&");
  for (const query of [`?${many}`, `?sc=${"9".repeat(41)}`]) {
    const response = await lookup(app, `${query}`);
    assert.equal(response.statusCode, 400, query.slice(0, 30));
    assert.equal(response.json().code, "INVALID_MRP_PLAN_QUERY");
  }
  const limit = Array.from({ length: 200 }, (_, i) => `sc=${i + 1}`).join("&");
  assert.equal((await lookup(app, `?${limit}`)).statusCode, 200);
});

test("who can create SCs and POs can read the lookup; the other roles get 403", async t => {
  for (const role of ["Master", "Administrador", "PCM", "Importação", "Compras"]) {
    const { app } = await fixture(t, { role, lookupLoad, lookupRows });
    assert.equal((await lookup(app, "?sc=11413")).statusCode, 200, role);
  }
  for (const role of ["Fiscal", "Logística", "Gestor", "Consulta"]) {
    const { app, writes } = await fixture(t, { role, lookupLoad, lookupRows });
    assert.equal((await lookup(app, "?sc=11413")).statusCode, 403, role);
    assert.equal(dataWrites(writes).length, 0);
  }
});

test("the query the web builds for the lookup is accepted by the route and answers what the web reads", async t => {
  const { mrpPlanQueries, mrpPlanDateFor } = await import("../../web/lib/mrp-plan.ts");
  const { app } = await fixture(t, { role: "Compras", lookupLoad, lookupRows });
  const [query] = mrpPlanQueries(["011413", "99999"], ["16116", "14619"]);
  const response = await lookup(app, query);
  assert.equal(response.statusCode, 200, response.body);
  assert.deepEqual(mrpPlanDateFor(response.json(), "011413", []), { receivedDate: "2025-07-05", fileName: "FUP POS - MRP.xlsx", source: "SC" });
  assert.deepEqual(mrpPlanDateFor(response.json(), "99999", ["16116"]), { receivedDate: "2025-08-05", fileName: "FUP POS - MRP.xlsx", source: "PO" });
});

test("an SC with two dates answers with the date of the PO that has more rows, flagged as ambiguous; a tie takes the earliest", async t => {
  const { app } = await fixture(t, { role: "Compras", lookupLoad, lookupRows: splitRows });
  const answer = (await lookup(app, "?sc=19725&sc=8&po=29165&po=29570")).json();
  assert.deepEqual(answer.dates, [
    { source: "SC", number: "19725", receivedDate: "2026-07-05", ambiguous: true },
    { source: "SC", number: "8", receivedDate: "2026-01-01", ambiguous: true },
    { source: "PO", number: "29165", receivedDate: "2026-07-17" },
    { source: "PO", number: "29570", receivedDate: "2026-07-05" },
  ]);
});

test("the real MRP workbook read by the web builds no refused rows", { skip: !existsSync(new URL("../../../FUP POS - MRP.xlsx", import.meta.url)) }, async () => {
  const { parseMrpPlanXlsx } = await import("../../web/lib/audit-reference-xlsx.ts");
  const { ptBR } = await import("../../web/lib/i18n/pt-BR.ts");
  const book = await parseMrpPlanXlsx(new File([await readFile(new URL("../../../FUP POS - MRP.xlsx", import.meta.url))], "FUP POS - MRP.xlsx"), ptBR);
  assert.equal(book.rows.length, 303);
  assert.deepEqual(refuseMrpPlanRows(book.rows), []);
});
