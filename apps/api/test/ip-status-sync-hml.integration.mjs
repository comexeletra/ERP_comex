// Rehearsal of M085 (informed IP status follows the dates) against the real HML database. Everything runs inside one
// transaction that always ends in ROLLBACK: if M085 is not applied yet it is applied inside that transaction (the role
// must be allowed to run migrations), so the same file validates the rehearsal before the release and the release after it.
//
//   MIGRATION_ENV=isolated node --env-file=/etc/import-erp/homologation-db.env --max-old-space-size=256 \
//     test/ip-status-sync-hml.integration.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Pool } from "pg";
import { shipmentStatusSql } from "../dist/shipment-lines.js";

const databaseUrl = process.env.DATABASE_URL;
if (process.env.MIGRATION_ENV !== "isolated" || !databaseUrl
  || new URL(databaseUrl).pathname !== "/erp_po_totvs_hml") {
  throw new Error("Use MIGRATION_ENV=isolated with DATABASE_URL targeting only erp_po_totvs_hml.");
}

const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5_000,
  application_name: "ip-status-sync-hml-validation" });
const client = await pool.connect();
const target = await client.query("SELECT current_database() AS database");
if (target.rows[0].database !== "erp_po_totvs_hml") {
  client.release(); await pool.end();
  throw new Error("The rehearsal requires erp_po_totvs_hml.");
}
const migration = await readFile(new URL("../migrations/M085_ip_logistics_status_sync.sql", import.meta.url), "utf8");
const importer = (await client.query(
  "SELECT value FROM catalog.operational_value WHERE entity_key = 'IMPORTER' ORDER BY value LIMIT 1")).rows[0]?.value;
if (!importer) { client.release(); await pool.end(); throw new Error("HML has no configured importer."); }

await client.query("BEGIN");
const applied = (await client.query(
  "SELECT to_regprocedure('imports.derive_logistics_status(text,date,date,date)') IS NOT NULL AS present")).rows[0].present;
const alreadyAppliedTrigger = (await client.query(
  "SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'import_process_logistics_status_sync') AS present")).rows[0].present;
if (!applied && !alreadyAppliedTrigger) await client.query(migration);

const runId = randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
let sequence = 0;
async function insertIp({ status = null, bl = null, arrival = null, delivery = null, record = "ACTIVE" } = {}) {
  const id = randomUUID();
  sequence += 1;
  await client.query(
    `INSERT INTO imports.import_process
       (id, importer, ip_number, normalized_ip_number, logistics_status, source_kind, version, supplier_text,
        bl_date, arrival_date, delivery_date, record_status)
     VALUES ($1, $2, $3::text, upper($3::text), $4, 'MANUAL', 1, 'TEST', $5, $6, $7, $8)`,
    [id, importer, `TEST-IP-STATUS-${runId}-${sequence}`, status, bl, arrival, delivery, record]);
  return id;
}
const statusOf = async id =>
  (await client.query("SELECT logistics_status FROM imports.import_process WHERE id = $1", [id])).rows[0].logistics_status;
const derive = async (informed, bl, arrival, delivery) => (await client.query(
  "SELECT imports.derive_logistics_status($1, $2::date, $3::date, $4::date) AS value", [informed, bl, arrival, delivery])).rows[0].value;

const bl = "2026-03-30", arrival = "2026-05-20", delivery = "2026-05-27";
const matrix = [
  ["delivery only", [null, null, null, delivery], "DELIVERED"],
  ["delivery without BL", ["WAITING SHIPMENT", null, arrival, delivery], "DELIVERED"],
  ["BL and arrival", ["WAITING ARRIVAL", bl, arrival, null], "CUSTOMS CLEARANCE"],
  ["BL only", ["WAITING PRODUCTION", bl, null, null], "WAITING ARRIVAL"],
  ["arrival without BL", ["WAITING SHIPMENT", null, arrival, null], "WAITING SHIPMENT"],
  ["arrival without BL keeps no production", ["WAITING PRODUCTION", null, arrival, null], "WAITING SHIPMENT"],
  ["no dates, production", ["WAITING PRODUCTION", null, null, null], "WAITING PRODUCTION"],
  ["no dates, shipment", ["WAITING SHIPMENT", null, null, null], "WAITING SHIPMENT"],
  ["no dates, empty stays empty", [null, null, null, null], null],
  ["no dates, blank stays empty", ["   ", null, null, null], null],
  ["no dates, old value contradicts the dates", ["WAITING ARRIVAL", null, null, null], "WAITING SHIPMENT"],
  ["no dates, mixed case and spaces", [" waiting production ", null, null, null], "WAITING PRODUCTION"],
];

try {
  for (const [name, [informed, blDate, arrivalDate, deliveryDate], expected] of matrix) {
    test(`derive_logistics_status: ${name}`, async () => {
      assert.equal(await derive(informed, blDate, arrivalDate, deliveryDate), expected);
    });
  }

  test("an IP inserted with a BL stores WAITING ARRIVAL", async () => {
    assert.equal(await statusOf(await insertIp({ status: "WAITING SHIPMENT", bl })), "WAITING ARRIVAL");
  });

  test("an IP that was waiting for production moves with the BL, and back when the dates are cleared", async () => {
    const id = await insertIp({ status: "WAITING PRODUCTION" });
    assert.equal(await statusOf(id), "WAITING PRODUCTION");
    await client.query("UPDATE imports.import_process SET bl_date = $2 WHERE id = $1", [id, bl]);
    assert.equal(await statusOf(id), "WAITING ARRIVAL");
    await client.query("UPDATE imports.import_process SET arrival_date = $2 WHERE id = $1", [id, arrival]);
    assert.equal(await statusOf(id), "CUSTOMS CLEARANCE");
    await client.query("UPDATE imports.import_process SET delivery_date = $2 WHERE id = $1", [id, delivery]);
    assert.equal(await statusOf(id), "DELIVERED");
    await client.query("UPDATE imports.import_process SET delivery_date = NULL WHERE id = $1", [id]);
    assert.equal(await statusOf(id), "CUSTOMS CLEARANCE");
    await client.query("UPDATE imports.import_process SET arrival_date = NULL WHERE id = $1", [id]);
    assert.equal(await statusOf(id), "WAITING ARRIVAL");
    await client.query("UPDATE imports.import_process SET bl_date = NULL WHERE id = $1", [id]);
    assert.equal(await statusOf(id), "WAITING SHIPMENT");
  });

  test("a closed IP follows its dates without error", async () => {
    const id = await insertIp({ status: "WAITING SHIPMENT" });
    await client.query(
      `UPDATE imports.import_process SET lifecycle_status = 'CLOSED', closed_at = now(), closed_by = 'hml-validation',
         close_reason = 'HML validation' WHERE id = $1`, [id]);
    await client.query("UPDATE imports.import_process SET bl_date = $2, arrival_date = $3 WHERE id = $1", [id, bl, arrival]);
    assert.equal(await statusOf(id), "CUSTOMS CLEARANCE");
  });

  test("cancelling keeps CANCELLED and reactivating with dates keeps the null status M067 requires", async () => {
    const id = await insertIp({ status: "WAITING SHIPMENT", bl, arrival });
    assert.equal(await statusOf(id), "CUSTOMS CLEARANCE");
    await client.query(
      "UPDATE imports.import_process SET record_status = 'CANCELLED', logistics_status = 'CANCELLED' WHERE id = $1", [id]);
    assert.equal(await statusOf(id), "CANCELLED");
    await client.query(
      "UPDATE imports.import_process SET record_status = 'ACTIVE', lifecycle_status = 'OPEN', logistics_status = NULL WHERE id = $1", [id]);
    assert.equal(await statusOf(id), null);
  });

  test("every active IP of HML agrees with the status calculated from its dates", async () => {
    const rows = (await client.query(
      `SELECT process.ip_number, process.logistics_status AS informed, ${shipmentStatusSql("process")} AS calculated
         FROM imports.import_process AS process WHERE process.record_status = 'ACTIVE'`)).rows;
    const expected = { "ENTREGUE": ["DELIVERED"], "DESEMBARAÇO": ["CUSTOMS CLEARANCE"], "AGUARDANDO CHEGADA": ["WAITING ARRIVAL"],
      "AGUARDANDO PRODUÇÃO": ["WAITING PRODUCTION"], "AGUARDANDO EMBARQUE": ["WAITING SHIPMENT", null] };
    const divergent = rows.filter(row => !(expected[row.calculated] ?? []).includes(row.informed));
    assert.deepEqual(divergent, [], `${divergent.length} active IPs diverge`);
  });
} finally {
  test("the rehearsal leaves nothing behind", async () => {
    await client.query("ROLLBACK");
    const left = await pool.query("SELECT count(*)::int AS total FROM imports.import_process WHERE ip_number LIKE $1", [`TEST-IP-STATUS-${runId}-%`]);
    assert.equal(left.rows[0].total, 0);
    client.release();
    await pool.end();
  });
}
