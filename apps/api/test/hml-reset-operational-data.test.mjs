import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderResetSql } from "../../../deploy/hostinger/reset-hml-operational-data.mjs";

const loader = readFileSync(new URL("../../../deploy/hostinger/import-follow-up-workbook.py", import.meta.url), "utf8");
const deletes = text => [...text.matchAll(/^DELETE FROM ([a-z_.]+);$/gm)].map(match => match[1]);
const lastLine = sql => sql.trim().split("\n").at(-1);

test("the reset opens inside a transaction guarded by the HML database name", () => {
  const sql = renderResetSql({ commit: false });
  assert.match(sql, /^\\set ON_ERROR_STOP on\nBEGIN;/);
  assert.match(sql, /current_database\(\) <> 'erp_po_totvs_hml'/);
  assert.ok(sql.indexOf("current_database()") < sql.indexOf("DELETE FROM"));
});

test("it deletes exactly the tables, in the order, that the Follow Up reload wipes for POs, IPs and SCs", () => {
  const wipeBlock = loader.slice(loader.indexOf('WIPE_SIMULATION = """'), loader.indexOf('REPLACE_PREVIOUS_LOAD = """'));
  const expected = deletes(wipeBlock);
  assert.equal(expected.length, 11);
  assert.deepEqual(deletes(renderResetSql({ commit: false })), expected);
});

test("the quality pendencies, reviews and the source rows they point to are kept (user decision, 2026-12-17)", () => {
  const sql = renderResetSql({ commit: true });
  for (const table of ["migration.data_issue", "migration.quality_review", "migration.quality_rule_waiver", "migration.source_row"]) {
    assert.ok(!sql.includes(`DELETE FROM ${table}`), table);
  }
});

test("triggers are off only while deleting and back to origin before the end", () => {
  const sql = renderResetSql({ commit: false });
  const replica = sql.indexOf("session_replication_role = replica");
  const origin = sql.indexOf("session_replication_role = origin");
  assert.ok(replica > -1 && origin > replica);
  assert.ok(replica < sql.indexOf("DELETE FROM") && sql.lastIndexOf("DELETE FROM") < origin);
});

test("it fails if a PO, IP or SC is left after the deletes", () => {
  const sql = renderResetSql({ commit: false });
  const check = sql.slice(sql.indexOf("session_replication_role = origin"));
  for (const table of ["procurement.purchase_order", "imports.import_process", "procurement.purchase_request"]) {
    assert.ok(check.includes(`EXISTS (SELECT 1 FROM ${table})`), table);
  }
  assert.match(check, /RAISE EXCEPTION/);
});

test("it ends in ROLLBACK unless commit is asked, and never names the production database", () => {
  assert.equal(lastLine(renderResetSql({ commit: false })), "ROLLBACK;");
  assert.equal(lastLine(renderResetSql({ commit: true })), "COMMIT;");
  assert.ok(!renderResetSql({ commit: true }).includes("erp_po_totvs_test"));
});

test("it leaves the catalog, users and reference loads alone", () => {
  const tables = deletes(renderResetSql({ commit: true }));
  assert.ok(tables.every(table => !/^(identity|catalog\.(entry|operational_value|reference_|ncm|tax))/.test(table)), tables.join());
  assert.ok(!tables.includes("migration.import_batch"));
});
