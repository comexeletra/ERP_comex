import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const path = name => fileURLToPath(new URL(`../../../deploy/hostinger/${name}`, import.meta.url));
const read = name => readFileSync(path(name), "utf8");
const code = text => text.split("\n").filter(line => !line.trim().startsWith("#")).join("\n");
const scripts = ["backup-hml-db.sh", "restore-hml-reference.sh"];

test("both scripts stop on error, use LF and never target the production database", () => {
  for (const name of scripts) {
    const text = read(name);
    assert.match(text, /^#!\/usr\/bin\/env bash\n/, name);
    assert.match(text, /^set -euo pipefail$/m, name);
    assert.ok(!text.includes("\r"), `${name} has CRLF`);
    assert.ok(!code(text).includes("erp_po_totvs_test"), `${name} names the production database`);
  }
});

test("the backup targets the HML database, checks the dump list and the restore, and needs free space", () => {
  const text = code(read("backup-hml-db.sh"));
  assert.match(text, /erp_po_totvs_hml/);
  assert.match(text, /erp_po_totvs_hml_pre_process_test_/);
  assert.match(text, /pg_restore --list/);
  assert.match(text, /schema_migration/);
  assert.match(text, /df /);
});

test("the reference database is read only, closed to other roles and never overwritten", () => {
  const text = code(read("restore-hml-reference.sh"));
  assert.match(text, /erp_po_totvs_hml_antes_teste/);
  assert.match(text, /default_transaction_read_only = on/);
  assert.match(text, /REVOKE CONNECT ON DATABASE .* FROM PUBLIC/);
  assert.ok(!/dropdb/.test(text), "must not drop a database");
  assert.match(text, /already exists/);
});

test("both scripts parse with bash", { skip: spawnSync("bash", ["--version"]).error ? "bash not found" : false }, () => {
  for (const name of scripts) {
    const result = spawnSync("bash", ["-n", path(name)], { encoding: "utf8" });
    assert.equal(result.status, 0, `${name}: ${result.stderr}`);
  }
});
