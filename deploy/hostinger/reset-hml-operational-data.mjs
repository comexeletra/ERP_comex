#!/usr/bin/env node
// Writes the SQL that empties the operational data of the HML database (SCs, POs, items, IPs,
// allocations, documents and costs) and keeps the catalog, users, reference loads, the batch history,
// the source rows of the load and the quality pendencies, reviews and waivers (user decision,
// 2026-12-17: the quality work is not redone). It does not connect to the database: run the file
// with psql on the VPS. Without --commit the transaction ends in ROLLBACK (rehearsal).
//
//   node reset-hml-operational-data.mjs [--commit]      # writes reset-hml-operational-data.sql
//
// The deletes are the ones of `import-follow-up-workbook.py --wipe-simulation`, without the
// `--replace-previous-load` part (test/hml-reset-operational-data.test.mjs compares the lists).
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EXPECTED_DATABASE = "erp_po_totvs_hml";

const OPERATIONAL_TABLES = [
  "imports.process_document",
  "procurement.po_item_allocation",
  "procurement.process_purchase_order",
  "costs.process_cost",
  "catalog.product_price_observation",
  "catalog.product_totvs_description_observation",
  "procurement.purchase_order_item",
  "procurement.po_line_observation",
  "procurement.purchase_order",
  "imports.import_process",
  "procurement.purchase_request",
];

const remove = tables => tables.map(table => `DELETE FROM ${table};`).join("\n");

export function renderResetSql({ commit }) {
  return `\\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '30s';
DO $guard$
BEGIN
  IF current_database() <> '${EXPECTED_DATABASE}' THEN
    RAISE EXCEPTION 'Refusing to reset %: only ${EXPECTED_DATABASE} is allowed', current_database();
  END IF;
END $guard$;
SET LOCAL session_replication_role = replica;
${remove(OPERATIONAL_TABLES)}
SET LOCAL session_replication_role = origin;
DO $empty$
BEGIN
  IF EXISTS (SELECT 1 FROM procurement.purchase_order) OR EXISTS (SELECT 1 FROM imports.import_process)
     OR EXISTS (SELECT 1 FROM procurement.purchase_request) THEN
    RAISE EXCEPTION 'The reset left POs, IPs or SCs behind';
  END IF;
END $empty$;
${commit ? "COMMIT;" : "ROLLBACK;"}
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const commit = process.argv.includes("--commit");
  writeFileSync("reset-hml-operational-data.sql", renderResetSql({ commit }));
  console.log(`Written reset-hml-operational-data.sql (${commit ? "COMMIT" : "ROLLBACK rehearsal"}).`);
}
