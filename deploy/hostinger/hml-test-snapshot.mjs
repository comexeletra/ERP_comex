#!/usr/bin/env node
// Photo of the HML database between the steps of a manual process test (read only).
//
//   node --max-old-space-size=256 --env-file=/etc/import-erp/homologation-db.env \
//     ERP_API_RELEASE_DIR=/opt/import-erp/apps/api/hml-release-<sha> hml-test-snapshot.mjs take <label>
//   node hml-test-snapshot.mjs diff hml-snapshot-<a>.json hml-snapshot-<b>.json
//
// `take` counts the rows of every base table of SNAPSHOT_SCHEMAS and lists the numbers of the POs,
// IPs and SCs, and writes hml-snapshot-<label>.json in the current directory. `diff` prints what
// changed between two photos. It refuses any DATABASE_URL that is not the HML database.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertHmlDatabase } from "./check-hml-database.mjs";

export const SNAPSHOT_SCHEMAS = ["procurement", "imports", "costs", "catalog", "migration", "jobs", "audit"];
const KEY_GROUPS = ["importProcesses", "purchaseOrders", "purchaseRequests"];

export function buildSnapshot(label, tables, keys, takenAt) {
  return { label, takenAt, tables: [...tables].sort((a, b) => a.table.localeCompare(b.table)), keys };
}

export function diffSnapshots(a, b) {
  const rows = new Map(a.tables.map(entry => [entry.table, entry.rows]));
  const changes = [];
  const names = new Set([...a.tables, ...b.tables].map(entry => entry.table));
  const after = new Map(b.tables.map(entry => [entry.table, entry.rows]));
  for (const table of [...names].sort()) {
    const before = rows.get(table) ?? null;
    const now = after.get(table) ?? null;
    if (before !== now) changes.push({ table, before, after: now });
  }
  for (const group of KEY_GROUPS) {
    const was = new Set(a.keys[group] ?? []);
    const is = new Set(b.keys[group] ?? []);
    const added = [...is].filter(key => !was.has(key)).sort();
    const removed = [...was].filter(key => !is.has(key)).sort();
    if (added.length || removed.length) changes.push({ table: `keys.${group}`, added, removed });
  }
  return changes;
}

async function takeSnapshot(label) {
  assertHmlDatabase();
  const releaseDir = resolve(process.env.ERP_API_RELEASE_DIR ?? "");
  const releaseRequire = createRequire(join(releaseDir, "package.json"));
  const { default: pg } = await import(pathToFileURL(releaseRequire.resolve("pg")).href);
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5_000,
    statement_timeout: 30_000, application_name: "hml-test-snapshot" });
  try {
    const { rows: found } = await pool.query(
      `SELECT table_schema || '.' || table_name AS name FROM information_schema.tables
        WHERE table_type = 'BASE TABLE' AND table_schema = ANY($1::text[]) ORDER BY 1`, [SNAPSHOT_SCHEMAS]);
    const tables = [];
    for (const { name } of found) {
      try {
        const { rows } = await pool.query(`SELECT count(*)::bigint AS n FROM ${name}`);
        tables.push({ table: name, rows: Number(rows[0].n) });
      } catch (error) {
        tables.push({ table: name, rows: null, error: error instanceof Error ? error.message : String(error) });
      }
    }
    const list = async sql => (await pool.query(sql)).rows.map(row => row.key);
    const keys = {
      purchaseOrders: await list("SELECT importer || ' / ' || external_number AS key FROM procurement.purchase_order ORDER BY 1"),
      importProcesses: await list("SELECT ip_number AS key FROM imports.import_process ORDER BY 1"),
      purchaseRequests: await list("SELECT importer || ' / ' || sc_number AS key FROM procurement.purchase_request ORDER BY 1"),
    };
    return buildSnapshot(label, tables, keys, new Date().toISOString());
  } finally {
    await pool.end();
  }
}

function printSummary(snapshot) {
  const withRows = snapshot.tables.filter(entry => entry.rows);
  console.log(`Photo "${snapshot.label}" (${snapshot.takenAt}): ${snapshot.tables.length} tables, ${withRows.length} with rows.`);
  for (const entry of snapshot.tables.filter(table => table.error)) console.log(`  ERROR ${entry.table}: ${entry.error}`);
  for (const group of KEY_GROUPS) console.log(`  ${group}: ${snapshot.keys[group].length}`);
}

function printDiff(changes) {
  if (!changes.length) return console.log("No difference.");
  for (const change of changes) {
    if ("added" in change) console.log(`${change.table}: +[${change.added.join(", ")}] -[${change.removed.join(", ")}]`);
    else console.log(`${change.table}: ${change.before ?? "error"} -> ${change.after ?? "error"}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const [mode, first, second] = process.argv.slice(2);
    if (mode === "take" && first) {
      assertHmlDatabase();
      const snapshot = await takeSnapshot(first);
      const file = `hml-snapshot-${first}.json`;
      writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`);
      printSummary(snapshot);
      console.log(`Written: ${file}`);
    } else if (mode === "diff" && first && second) {
      printDiff(diffSnapshots(JSON.parse(readFileSync(first, "utf8")), JSON.parse(readFileSync(second, "utf8"))));
    } else {
      throw new Error("Usage: hml-test-snapshot.mjs take <label> | diff <a.json> <b.json>");
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
