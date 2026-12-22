import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { registerAuthorization } from "../dist/authorization.js";
import { assertOrderDateNotFuture, registerOperationalRoutes, saoPauloToday } from "../dist/operations.js";
import { registerFollowupRoutes } from "../dist/followup.js";

const actorId = "00000000-0000-4000-8000-000000000010";
const poId = "00000000-0000-4000-8000-000000000012";
const itemId = "00000000-0000-4000-8000-000000000013";
const savedDate = "2026-01-15";
const emission = "2026-02-10";
const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

const header = (extra = {}) => ({ importer: "ELETRA MATRIZ", number: "030201", supplierText: "SUP-1",
  purchaseRequestId: null, orderDate: null, notes: "", reason: "Registro realizado pelo usuário", ...extra });
const completePayload = orderDate => ({ header: header({ orderDate }),
  items: [{ base: { externalLineReference: "0001", productCode: "PROD-1", description: "Produto teste",
    orderedQuantity: "1", unit: "UN", unitPrice: "2", currency: "CNY", reason: "Validação" }, fields: {} }] });

async function createApp(t, { storedDate = savedDate } = {}) {
  const queries = [];
  const po = { id: poId, importer: "ELETRA MATRIZ", external_number: "030201", lifecycle_status: "ACTIVE",
    source_kind: "MANUAL_TOTVS_REFERENCE", purchase_request_id: null, supplier_text: "SUP-1", version: "7",
    order_date: storedDate };
  const client = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (sql.includes("SELECT payload_sha256, resource_type, resource_id")) return { rows: [], rowCount: 0 };
      if (sql.includes("UNION SELECT importer FROM imports.import_process")) return { rows: [{ importer: "ELETRA MATRIZ" }], rowCount: 1 };
      if (sql.includes("entity_key='IMPORTER'")) return { rows: [{ cnpj: "12.345.678/0001-90" }], rowCount: 1 };
      if (sql.includes("WHERE normalized_number=upper(btrim($1::text))")) return { rows: [], rowCount: 0 };
      if (sql.includes("kind='SUPPLIER'") && sql.includes("status='ACTIVE'")) {
        return { rows: [{ id: "supplier-id", code: "SUP-1", name: "Fornecedor" }], rowCount: 1 };
      }
      if (sql.includes("FROM catalog.entry") && sql.includes("kind='PRODUCT'")) {
        return { rows: [{ normalized_code: "PROD-1", product_ncm_code: null }], rowCount: 1 };
      }
      if (sql.includes("entity_key='UNIT_OF_MEASURE'")) return { rows: [{ normalized_value: "UN" }], rowCount: 1 };
      if (sql.includes("SELECT * FROM procurement.purchase_order WHERE id = $1")) return { rows: [{ ...po }], rowCount: 1 };
      if (sql.includes("SELECT id FROM procurement.purchase_order_item")) return { rows: [{ id: itemId }], rowCount: 1 };
      if (sql.includes("INSERT INTO procurement.purchase_order\n") || /INSERT INTO procurement\.purchase_order\s*\(/u.test(sql)) {
        return { rows: [{ id: poId, importer: "ELETRA MATRIZ", number: "030201", version: "1",
          orderDate: params.find(value => /^\d{4}-\d{2}-\d{2}$/u.test(String(value))) ?? "2026-12-22" }], rowCount: 1 };
      }
      if (sql.includes("UPDATE procurement.purchase_order_item")) return { rows: [], rowCount: 1 };
      if (sql.includes("UPDATE procurement.purchase_order")) return { rows: [{ id: poId, version: "8" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
    release() {},
  };
  const pool = {
    async query(sql) {
      if (sql.includes("identity.erp_user AS u")) return { rows: [{ role: "Compras", importer_code: "ELETRA MATRIZ" }] };
      return { rows: [] };
    },
    async connect() { return client; },
  };
  const app = Fastify();
  t.after(() => app.close());
  app.decorateRequest("authContext", null);
  await registerAuthorization(app, pool);
  app.addHook("onRequest", async request => {
    request.authContext = { issuer: "ci", subject: "buyer", userId: actorId, displayName: null, sessionToken: "ci" };
  });
  await registerOperationalRoutes(app, pool);
  await registerFollowupRoutes(app, pool);
  return { app, queries };
}

const poInserts = queries => queries.filter(query => /INSERT INTO procurement\.purchase_order\s*\(/u.test(query.sql));
const poUpdates = queries => queries.filter(query => /UPDATE procurement\.purchase_order AS po SET|UPDATE procurement\.purchase_order\s+AS po/u.test(query.sql)
  || (query.sql.includes("UPDATE procurement.purchase_order") && !query.sql.includes("purchase_order_item")));
const auditUpdate = queries => queries.find(query => query.sql.includes("INSERT INTO audit.audit_log") && query.params[5] === "UPDATE");

test("saoPauloToday follows the São Paulo calendar day, not the UTC one", () => {
  assert.equal(saoPauloToday(new Date("2026-12-22T02:30:00Z")), "2026-12-21");
  assert.equal(saoPauloToday(new Date("2026-12-22T12:00:00Z")), "2026-12-22");
});

test("assertOrderDateNotFuture refuses only dates after today in São Paulo", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  assert.throws(() => assertOrderDateNotFuture("2026-12-23", now), error => error.code === "ORDER_DATE_IN_FUTURE" && error.status === 400);
  assert.doesNotThrow(() => assertOrderDateNotFuture("2026-12-22", now));
  assert.doesNotThrow(() => assertOrderDateNotFuture("2025-01-01", now));
  assert.doesNotThrow(() => assertOrderDateNotFuture(null, now));
  assert.doesNotThrow(() => assertOrderDateNotFuture(undefined, now));
  // 23:30 in São Paulo on the 21st is already the 22nd in UTC: the 22nd is still in the future there.
  assert.throws(() => assertOrderDateNotFuture("2026-12-22", new Date("2026-12-22T02:30:00Z")));
});

for (const [name, url, payloadOf, orderDateIndex] of [
  ["POST /purchase-orders/complete", "/api/v1/purchase-orders/complete", orderDate => completePayload(orderDate), 6],
  ["POST /purchase-orders", "/api/v1/purchase-orders", orderDate => header({ orderDate }), 9],
]) {
  test(`${name} stores the informed order date, defaults to today when empty and refuses a future date`, async t => {
    const informed = await createApp(t);
    const created = await informed.app.inject({ method: "POST", url, payload: payloadOf(emission),
      headers: { "content-type": "application/json", "idempotency-key": `informed-${url}` } });
    assert.equal(created.statusCode, 201, created.body);
    const [insert] = poInserts(informed.queries);
    assert.equal(insert.params[orderDateIndex], emission);
    assert.match(insert.sql, /COALESCE\(\$\d+::date, \(now\(\) AT TIME ZONE 'America\/Sao_Paulo'\)::date\)/u);

    const empty = await createApp(t);
    const defaulted = await empty.app.inject({ method: "POST", url, payload: payloadOf(null),
      headers: { "content-type": "application/json", "idempotency-key": `empty-${url}` } });
    assert.equal(defaulted.statusCode, 201, defaulted.body);
    assert.equal(poInserts(empty.queries)[0].params[orderDateIndex], null);

    const refused = await createApp(t);
    const response = await refused.app.inject({ method: "POST", url, payload: payloadOf(future),
      headers: { "content-type": "application/json", "idempotency-key": `future-${url}` } });
    assert.equal(response.statusCode, 400, response.body);
    assert.equal(response.json().code, "ORDER_DATE_IN_FUTURE");
    assert.equal(poInserts(refused.queries).length, 0);
  });
}

for (const [name, url, payloadOf] of [
  ["PATCH /purchase-orders/:id/complete", `/api/v1/purchase-orders/${poId}/complete`,
    orderDate => ({ header: header({ orderDate, importer: undefined }), itemIds: [itemId], fields: {} })],
  ["PATCH /purchase-orders/:id", `/api/v1/purchase-orders/${poId}`, orderDate => header({ orderDate })],
]) {
  test(`${name} changes the order date only when one is informed, audits it and refuses a future date`, async t => {
    const edit = payload => ({ method: "PATCH", url, payload, headers: { "x-record-version": "7" } });

    const informed = await createApp(t);
    const saved = await informed.app.inject(edit(payloadOf(emission)));
    assert.equal(saved.statusCode, 200, saved.body);
    const [update] = poUpdates(informed.queries);
    assert.match(update.sql, /order_date\s*=\s*COALESCE\(\$\d+::date,\s*(po\.)?order_date\)/u);
    assert.equal(update.params.at(-2), emission);
    assert.equal(JSON.parse(auditUpdate(informed.queries).params[7]).orderDate, emission);
    assert.equal(JSON.parse(auditUpdate(informed.queries).params[6]).order_date, savedDate);

    const empty = await createApp(t);
    const kept = await empty.app.inject(edit(payloadOf(null)));
    assert.equal(kept.statusCode, 200, kept.body);
    assert.equal(poUpdates(empty.queries)[0].params.at(-2), null);
    assert.equal(JSON.parse(auditUpdate(empty.queries).params[7]).orderDate, savedDate);

    const refused = await createApp(t);
    const response = await refused.app.inject(edit(payloadOf(future)));
    assert.equal(response.statusCode, 400, response.body);
    assert.equal(response.json().code, "ORDER_DATE_IN_FUTURE");
    assert.equal(poUpdates(refused.queries).length, 0);
  });

  test(`${name} keeps saving a PO whose stored date is already in the future when the date is not changed`, async t => {
    const edit = payload => ({ method: "PATCH", url, payload, headers: { "x-record-version": "7" } });
    const [year, month, day] = future.split("-").map(Number);
    // The pg driver returns a `date` column as a Date at local midnight; the fake also covers the string form.
    for (const storedDate of [future, new Date(year, month - 1, day)]) {
      const fixture = await createApp(t, { storedDate });
      const response = await fixture.app.inject(edit(payloadOf(future)));
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(poUpdates(fixture.queries).length, 1);
    }
    const changed = await createApp(t, { storedDate: future });
    const otherFuture = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    assert.equal((await changed.app.inject(edit(payloadOf(otherFuture)))).statusCode, 400);
  });
}
