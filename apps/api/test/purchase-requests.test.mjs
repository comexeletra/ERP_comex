import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { registerAuthorization } from "../dist/authorization.js";
import { registerPurchaseRequestRoutes } from "../dist/purchase-requests.js";
import { BusinessError, validatePurchaseRequest } from "../dist/operations.js";

const actorId = "00000000-0000-4000-8000-000000000010";
const scId = "00000000-0000-4000-8000-000000000011";

async function createApp(t, { linkedPoStatus = null, storedNecessity = null } = {}) {
  let writes = 0;
  const transactionQueries = [];
  const pool = {
    async query(sql, values) {
      if (sql.includes("identity.erp_user_role")) {
        const role = values[1] === "pcm" ? "PCM" : values[1] === "buyer" ? "Compras" : "Consulta";
        return { rows: [{ role, importer_code: "ELETRA MATRIZ" }] };
      }
      if (sql.includes("FROM procurement.purchase_request sc")) {
        assert.deepEqual(values[0], ["ELETRA MATRIZ"]);
        assert.ok(values[1] === "ELETRA MATRIZ" || values[1] === null);
        return { rows: [{ id: scId, importer: "ELETRA MATRIZ", scNumber: "SC-100", supplierText: "SUP-100", scDate: "2026-10-07", requester: "Ana",
          commercialPlanReceivedDate: "2026-10-10", approvalDate: null, version: "1", purchaseOrderCount: 0 }] };
      }
      throw new Error(`Unexpected pool query: ${sql}`);
    },
    async connect() {
      return {
        async query(sql, values) {
          writes += 1;
          transactionQueries.push({ sql, values });
          if (sql.includes("FROM procurement.purchase_request") && sql.includes("FOR UPDATE")) {
            return { rows: [{ id: scId, importer: "ELETRA MATRIZ", sc_number: "SC-100",
              supplier_entry_id: null, supplier_text: "SUP-100", sc_date: "2026-10-07",
              commercial_plan_received_date: "2026-10-10", requester: "Ana",
              approval_date: null, necessity_date: storedNecessity, version: "1" }], rowCount: 1 };
          }
          if (sql.includes("FROM procurement.purchase_order") && sql.includes("purchase_request_id = $1")
            && sql.includes("FOR UPDATE")) {
            return { rows: linkedPoStatus ? [{ id: "po-closed", supplier_text: "SUP-100",
              lifecycle_status: linkedPoStatus }] : [], rowCount: linkedPoStatus ? 1 : 0 };
          }
          if (sql.includes("UPDATE procurement.purchase_request") && sql.includes("RETURNING id")) {
            return { rows: [{ id: scId, importer: values[1], scNumber: values[2], supplierText: values[3],
              scDate: values[4], commercialPlanReceivedDate: values[5], requester: values[6],
              approvalDate: values[7], necessityDate: values[8], version: "2" }], rowCount: 1 };
          }
          if (sql.includes("SELECT importer FROM procurement.purchase_order")) {
            return { rows: [{ importer: "ELETRA MATRIZ" }], rowCount: 1 };
          }
          if (sql.includes("SELECT payload_sha256, resource_type, resource_id")) return { rows: [] };
          if (sql.includes("INSERT INTO procurement.purchase_request")) {
            assert.match(sql, /VALUES \(\$1,\$2,\$3::varchar,upper\(btrim\(\$3::varchar\)\)/);
            return { rows: [{ id: scId, importer: values[1], scNumber: values[2], supplierText: values[3], scDate: values[4],
              commercialPlanReceivedDate: values[5], requester: values[6], approvalDate: values[7], necessityDate: values[9], version: "1" }] };
          }
          return { rows: [], rowCount: 1 };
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
    const subject = request.headers["x-test-subject"];
    if (typeof subject === "string") request.authContext = {
      issuer: "ci", subject, userId: actorId, displayName: null, sessionToken: "ci",
    };
  });
  await registerPurchaseRequestRoutes(app, pool);
  return { app, get writes() { return writes; }, transactionQueries };
}

test("PCM manages SCs; PO writers can read them; importer scope is enforced", async t => {
  const fixture = await createApp(t);
  const call = (subject, method, url, payload, headers = {}) => fixture.app.inject({
    method, url, payload, headers: { "x-test-subject": subject, ...headers },
  });

  const list = await call("pcm", "GET", "/api/v1/purchase-requests?importer=ELETRA%20MATRIZ");
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.json().items[0].scNumber, "SC-100");
  assert.equal(list.json().items[0].scDate, "2026-10-07");
  assert.equal((await call("buyer", "GET", "/api/v1/purchase-requests")).statusCode, 200);
  assert.equal((await call("reader", "POST", "/api/v1/purchase-requests", {},
    { "idempotency-key": "reader" })).statusCode, 403);

  const payload = { importer: "ELETRA MATRIZ", scNumber: "SC-200", supplierText: "SUP-200", scDate: "2026-10-11", requester: "Bruno",
    commercialPlanReceivedDate: null, approvalDate: "2026-10-12", reason: "Cadastro validado" };
  const created = await call("pcm", "POST", "/api/v1/purchase-requests", payload,
    { "idempotency-key": "pcm-sc-200" });
  assert.equal(created.statusCode, 201);
  assert.equal(created.json().scNumber, "SC-200");

  const beforeOutOfScope = fixture.writes;
  const outOfScope = await call("pcm", "POST", "/api/v1/purchase-requests",
    { ...payload, importer: "ELETRA FILIAL" }, { "idempotency-key": "pcm-foreign-sc" });
  assert.equal(outOfScope.statusCode, 404);
  assert.equal(fixture.writes, beforeOutOfScope);
});

test("a PO can only link an SC from the same importer", async () => {
  const calls = [];
  const client = { async query(sql, values) {
    calls.push({ sql, values });
    return { rows: values[1] === "ELETRA MATRIZ" ? [{ id: scId }] : [] };
  } };
  await validatePurchaseRequest(client, scId, "ELETRA MATRIZ");
  await assert.rejects(validatePurchaseRequest(client, scId, "ELETRA FILIAL"),
    error => error instanceof BusinessError && error.status === 404);
  assert.deepEqual(calls.map(call => call.values[1]), ["ELETRA MATRIZ", "ELETRA FILIAL"]);
});

test("editing an SC is blocked while a linked PO is not active", async t => {
  const fixture = await createApp(t, { linkedPoStatus: "CLOSED" });
  const response = await fixture.app.inject({
    method: "PATCH",
    url: `/api/v1/purchase-requests/${scId}`,
    headers: { "x-test-subject": "pcm", "x-record-version": "1" },
    payload: { importer: "ELETRA MATRIZ", scNumber: "SC-100", supplierText: "SUP-100",
      scDate: "2026-10-07", commercialPlanReceivedDate: "2026-10-10", requester: "Beatriz",
      approvalDate: null, reason: "Atualização solicitada" },
  });

  assert.equal(response.statusCode, 409, response.body);
  assert.equal(response.json().code, "PO_NOT_ACTIVE");
  assert.equal(fixture.transactionQueries.some(query => query.sql.includes("UPDATE procurement.purchase_request")), false);
});

test("the body the SC import builds in the web is accepted by the SC route", async t => {
  const { purchaseRequestCreateBody } = await import("../../web/lib/protheus-sc-xlsx.ts");
  const fixture = await createApp(t);
  const body = purchaseRequestCreateBody({
    importer: "ELETRA MATRIZ",
    request: { scNumber: " 014213 ", scDate: "2026-02-05", necessityDate: "2026-04-25", filial: "010101-ELETRA ENERGY SOLUTIONS - MATRIZ",
      requester: "rudnick.pinheiro", poNumbers: ["022822"], itemCount: 2 },
    requester: "PCM - RUDINIK", supplier: "EX000219", reason: "Registro realizado pelo usuário no portal.",
  });
  assert.deepEqual(Object.keys(body).sort(), ["approvalDate", "commercialPlanReceivedDate", "importer", "necessityDate", "reason",
    "requester", "scDate", "scNumber", "supplierText"]);
  const created = await fixture.app.inject({ method: "POST", url: "/api/v1/purchase-requests", payload: body,
    headers: { "x-test-subject": "pcm", "idempotency-key": "pcm-sc-import-014213" } });
  assert.equal(created.statusCode, 201, created.body);
  assert.equal(created.json().scNumber, "014213");
  assert.equal(created.json().supplierText, "EX000219");
  assert.equal(created.json().scDate, "2026-02-05");
  assert.equal(created.json().approvalDate, null);
  assert.equal(created.json().necessityDate, "2026-04-25");
});

test("an SC keeps the necessity date given on creation, and none when it is not given", async t => {
  const fixture = await createApp(t);
  const base = { importer: "ELETRA MATRIZ", scNumber: "SC-300", supplierText: "SUP-300", scDate: "2026-02-05", requester: "Ana",
    commercialPlanReceivedDate: null, approvalDate: null, reason: "Importação do Protheus" };
  const post = (payload, key) => fixture.app.inject({ method: "POST", url: "/api/v1/purchase-requests", payload,
    headers: { "x-test-subject": "pcm", "idempotency-key": key } });
  const withDate = await post({ ...base, necessityDate: "2026-04-25" }, "sc-300-with");
  assert.equal(withDate.statusCode, 201, withDate.body);
  assert.equal(withDate.json().necessityDate, "2026-04-25");
  const without = await post({ ...base, scNumber: "SC-301" }, "sc-301-without");
  assert.equal(without.statusCode, 201, without.body);
  assert.equal(without.json().necessityDate, null);
  const inserts = fixture.transactionQueries.filter(query => query.sql.includes("INSERT INTO procurement.purchase_request"));
  assert.equal(inserts.length, 2);
  assert.match(inserts[0].sql, /necessity_date/);
  assert.equal((await post({ ...base, necessityDate: "25/04/2026" }, "sc-302-bad")).statusCode, 400);
});

test("editing an SC keeps the stored necessity date unless the request sends one", async t => {
  const fixture = await createApp(t, { storedNecessity: "2026-04-25" });
  const patch = payload => fixture.app.inject({ method: "PATCH", url: `/api/v1/purchase-requests/${scId}`,
    headers: { "x-test-subject": "pcm", "x-record-version": "1" },
    payload: { importer: "ELETRA MATRIZ", scNumber: "SC-100", supplierText: "SUP-100", scDate: "2026-10-07",
      commercialPlanReceivedDate: "2026-10-10", requester: "Ana", approvalDate: null, reason: "Atualização solicitada", ...payload } });
  const updates = () => fixture.transactionQueries.filter(query =>
    query.sql.includes("UPDATE procurement.purchase_request") && query.sql.includes("RETURNING id"));

  const renamed = await patch({ requester: "Beatriz" });
  assert.equal(renamed.statusCode, 200, renamed.body);
  assert.equal(updates()[0].values[8], "2026-04-25");
  assert.match(updates()[0].sql, /necessity_date = \$9/);

  const changed = await patch({ necessityDate: "2026-05-01" });
  assert.equal(changed.statusCode, 200, changed.body);
  assert.equal(updates()[1].values[8], "2026-05-01");

  const cleared = await patch({ necessityDate: null });
  assert.equal(cleared.statusCode, 200, cleared.body);
  assert.equal(updates()[2].values[8], null);

  const same = await patch({ necessityDate: "2026-04-25" });
  assert.equal(same.statusCode, 400);
  assert.equal(same.json().code, "NO_CHANGES");
});

test("M083 only adds the optional necessity column to the SC", async () => {
  const { readFile } = await import("node:fs/promises");
  const sql = (await readFile(new URL("../migrations/M083_purchase_request_necessity.sql", import.meta.url), "utf8"))
    .replace(/--.*$/gmu, "").replace(/\s+/gu, " ").trim();
  assert.match(sql, /^ALTER TABLE procurement\.purchase_request ADD COLUMN necessity_date date NULL;/u);
  assert.doesNotMatch(sql, /\b(DROP|DELETE|UPDATE|NOT NULL)\b/iu);
});

test("the SC update the web builds to adopt the file supplier is accepted and changes only the supplier", async t => {
  const { scSupplierUpdateBody } = await import("../../web/lib/totvs-purchase-request.ts");
  const fixture = await createApp(t, { storedNecessity: "2026-04-25" });
  const body = scSupplierUpdateBody({ id: scId, importer: "ELETRA MATRIZ", scNumber: "SC-100", supplierText: "SUP-100", scDate: "2026-10-07",
    necessityDate: "2026-04-25", commercialPlanReceivedDate: "2026-10-10", requester: "Ana", approvalDate: null, version: "1" },
  "SUP-200", "Fornecedor da SC atualizado para o do arquivo ao criar a PO.");
  const response = await fixture.app.inject({ method: "PATCH", url: `/api/v1/purchase-requests/${scId}`,
    headers: { "x-test-subject": "pcm", "x-record-version": "1" }, payload: body });
  assert.equal(response.statusCode, 200, response.body);
  const update = fixture.transactionQueries.find(query => query.sql.includes("UPDATE procurement.purchase_request") && query.sql.includes("RETURNING id"));
  assert.equal(update.values[3], "SUP-200");
  assert.equal(update.values[8], "2026-04-25");
  assert.equal(response.json().supplierText, "SUP-200");
});

test("changing the SC supplier also releases the old supplier entity, or the database trigger puts the old supplier back", async t => {
  const fixture = await createApp(t);
  const response = await fixture.app.inject({ method: "PATCH", url: `/api/v1/purchase-requests/${scId}`,
    headers: { "x-test-subject": "pcm", "x-record-version": "1" },
    payload: { importer: "ELETRA MATRIZ", scNumber: "SC-100", supplierText: "SUP-200", scDate: "2026-10-07",
      commercialPlanReceivedDate: "2026-10-10", requester: "Ana", approvalDate: null, reason: "Código de fornecedor errado" } });
  assert.equal(response.statusCode, 200, response.body);
  const update = fixture.transactionQueries.find(query => query.sql.includes("UPDATE procurement.purchase_request") && query.sql.includes("RETURNING id"));
  assert.match(update.sql, /supplier_entry_id = CASE WHEN supplier_text IS DISTINCT FROM \$4::varchar THEN NULL ELSE supplier_entry_id END/u);
  // A parameter used twice needs the same explicit type each time, or PostgreSQL answers 42P08 (the fake database cannot).
  const uses = update.sql.match(/\$4(?!\d)(::\w+)?/gu);
  assert.ok(uses.length >= 2 && uses.every(use => use === "$4::varchar"), `parameter $4 needs the same cast everywhere: ${uses}`);
  assert.equal(update.values[3], "SUP-200");
});

test("the body the SC import builds with the MRP plan date is accepted and the date is saved", async t => {
  const { purchaseRequestCreateBody } = await import("../../web/lib/protheus-sc-xlsx.ts");
  const fixture = await createApp(t);
  const body = purchaseRequestCreateBody({
    importer: "ELETRA MATRIZ",
    request: { scNumber: "014213", scDate: "2026-02-05", necessityDate: null, filial: "", requester: "x", poNumbers: [], itemCount: 1 },
    requester: "PCM - RUDINIK", supplier: "EX000219", reason: "Registro realizado pelo usuário no portal.",
    commercialPlanReceivedDate: "2025-07-05",
  });
  const created = await fixture.app.inject({ method: "POST", url: "/api/v1/purchase-requests", payload: body,
    headers: { "x-test-subject": "pcm", "idempotency-key": "pcm-sc-import-mrp-014213" } });
  assert.equal(created.statusCode, 201, created.body);
  assert.equal(created.json().commercialPlanReceivedDate, "2025-07-05");
});
