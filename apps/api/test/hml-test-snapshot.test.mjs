import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { SNAPSHOT_SCHEMAS, buildSnapshot, diffSnapshots } from "../../../deploy/hostinger/hml-test-snapshot.mjs";

const script = fileURLToPath(new URL("../../../deploy/hostinger/hml-test-snapshot.mjs", import.meta.url));
const noKeys = { purchaseOrders: [], importProcesses: [], purchaseRequests: [] };
const table = (name, rows, error) => (error ? { table: name, rows: null, error } : { table: name, rows });

test("the snapshot keeps label, time and tables ordered by name", () => {
  const snapshot = buildSnapshot("antes", [table("procurement.purchase_order", 3), table("catalog.entry", 9)],
    noKeys, "2026-12-17T10:00:00.000Z");
  assert.equal(snapshot.label, "antes");
  assert.equal(snapshot.takenAt, "2026-12-17T10:00:00.000Z");
  assert.deepEqual(snapshot.tables.map(entry => entry.table), ["catalog.entry", "procurement.purchase_order"]);
});

test("the snapshot schemas have no repeated name", () => {
  assert.equal(new Set(SNAPSHOT_SCHEMAS).size, SNAPSHOT_SCHEMAS.length);
  assert.ok(SNAPSHOT_SCHEMAS.includes("procurement") && SNAPSHOT_SCHEMAS.includes("imports"));
});

test("the diff lists only the tables whose count changed", () => {
  const before = buildSnapshot("a", [table("procurement.purchase_order", 0), table("catalog.entry", 5)], noKeys, "t1");
  const after = buildSnapshot("b", [table("procurement.purchase_order", 3), table("catalog.entry", 5)], noKeys, "t2");
  assert.deepEqual(diffSnapshots(before, after), [{ table: "procurement.purchase_order", before: 0, after: 3 }]);
});

test("a table in error on both sides is not a change, on one side it is", () => {
  const both = diffSnapshots(buildSnapshot("a", [table("x.t", null, "denied")], noKeys, "t1"),
    buildSnapshot("b", [table("x.t", null, "denied")], noKeys, "t2"));
  assert.deepEqual(both, []);
  const one = diffSnapshots(buildSnapshot("a", [table("x.t", 4)], noKeys, "t1"),
    buildSnapshot("b", [table("x.t", null, "denied")], noKeys, "t2"));
  assert.deepEqual(one, [{ table: "x.t", before: 4, after: null }]);
});

test("the diff reports the POs, IPs and SCs added and removed", () => {
  const before = buildSnapshot("a", [], { purchaseOrders: ["A"], importProcesses: ["I1", "I2"], purchaseRequests: [] }, "t1");
  const after = buildSnapshot("b", [], { purchaseOrders: ["A", "B"], importProcesses: ["I2"], purchaseRequests: ["S1"] }, "t2");
  assert.deepEqual(diffSnapshots(before, after), [
    { table: "keys.importProcesses", added: [], removed: ["I1"] },
    { table: "keys.purchaseOrders", added: ["B"], removed: [] },
    { table: "keys.purchaseRequests", added: ["S1"], removed: [] },
  ]);
});

test("the command refuses a database that is not the HML one", () => {
  const result = spawnSync(process.execPath, [script, "take", "x"], { encoding: "utf8",
    env: { ...process.env, DATABASE_URL: "postgres://user@host/erp_po_totvs_test" } });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DATABASE_URL must target \/erp_po_totvs_hml/);
});
