import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationsUrl = new URL("../migrations/", import.meta.url);
const read = () => readFile(new URL("M085_ip_logistics_status_sync.sql", migrationsUrl), "utf8");

test("M085 derives the informed IP status in a pure SQL function that mirrors the calculated status", async () => {
  const migration = await read();

  assert.match(migration, /CREATE OR REPLACE FUNCTION imports\.derive_logistics_status\(/u);
  assert.match(migration, /IMMUTABLE/u);
  for (const status of ["DELIVERED", "CUSTOMS CLEARANCE", "WAITING ARRIVAL", "WAITING PRODUCTION", "WAITING SHIPMENT"]) {
    assert.match(migration, new RegExp(`'${status}'`, "u"));
  }
  // Delivery wins; the arrival only counts together with the BL, as shipmentStatus() does.
  assert.match(migration, /delivery_date IS NOT NULL THEN 'DELIVERED'/u);
  assert.match(migration, /bl_date IS NOT NULL AND arrival_date IS NOT NULL THEN 'CUSTOMS CLEARANCE'/u);
  assert.match(migration, /bl_date IS NOT NULL THEN 'WAITING ARRIVAL'/u);
  // WAITING PRODUCTION only holds while no date exists; an arrival without BL already reads as awaiting shipment.
  assert.match(migration, /= 'WAITING PRODUCTION' AND arrival_date IS NULL THEN 'WAITING PRODUCTION'/u);
});

test("M085 syncs the status in a trigger that leaves cancelled and reactivated IPs alone", async () => {
  const migration = await read();

  assert.match(migration, /CREATE OR REPLACE FUNCTION imports\.sync_import_process_logistics_status\(\)/u);
  assert.match(migration, /CREATE TRIGGER import_process_logistics_status_sync\s+BEFORE INSERT OR UPDATE ON imports\.import_process/u);
  assert.match(migration, /NEW\.record_status <> 'ACTIVE'/u);
  // M067 requires a null status when a cancelled IP is reactivated.
  assert.match(migration, /OLD\.record_status = 'CANCELLED'/u);
});

test("M085 corrects the existing active IPs with an audit trail and never deletes data", async () => {
  const migration = await read();

  assert.match(migration, /UPDATE imports\.import_process/u);
  assert.match(migration, /record_status = 'ACTIVE'/u);
  assert.match(migration, /IS DISTINCT FROM/u);
  assert.match(migration, /'HISTORICAL_BACKFILL'/u);
  assert.match(migration, /'migration:M085'/u);
  assert.doesNotMatch(migration, /DELETE FROM|DROP TABLE|DROP COLUMN/u);
  // The corrected rows keep their version: only the informed status moves, derived from existing dates.
  assert.doesNotMatch(migration, /version\s*=\s*version\s*\+/u);
  // The trigger is created after the correction so the audited rows are the ones the function changed.
  assert.ok(migration.indexOf("INSERT INTO audit.audit_log") < migration.indexOf("CREATE TRIGGER"));
});
