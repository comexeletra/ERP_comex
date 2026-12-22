import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { en } from "../lib/i18n/en.ts";
import { displayValue } from "../lib/i18n/labels.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { zhCN } from "../lib/i18n/zh-CN.ts";

// Every date is written dd/mm/yyyy (docs/superpowers/specs/2026-12-22-datas-dd-mm-aaaa-design.md): typed in DateField,
// shown by lib/date-format.ts. These checks fail when a screen goes back to the browser's own date field or to a US format.

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");

async function listFiles(directory, extensions) {
  const entries = await readdir(new URL(directory, root), { withFileTypes: true });
  const nested = await Promise.all(entries.map(entry => entry.isDirectory()
    ? listFiles(`${directory}${entry.name}/`, extensions)
    : extensions.some(extension => entry.name.endsWith(extension)) ? [`${directory}${entry.name}`] : []));
  return nested.flat();
}

test("no screen uses the browser's own date field: only DateField opens the picker", async () => {
  const offenders = [];
  for (const file of [...await listFiles("app/", [".tsx"]), ...await listFiles("components/", [".tsx"])]) {
    if (file === "components/DateField.tsx") continue;
    const code = await source(file);
    if (/type=["']date["']|type=\{[^}]*["']date["']/u.test(code)) offenders.push(file);
  }
  assert.deepEqual(offenders, [], "use <DateField> from components/DateField.tsx instead of <input type=\"date\">");
  const field = await source("components/DateField.tsx");
  assert.equal([...field.matchAll(/type="date"/gu)].length, 1, "the only native date input is the hidden picker");
  assert.match(field, /className="date-field-native"[^>]*type="date"|type="date"[^>]*className="date-field-native"|date-field-native"\s*type="date"/u);
});

test("no code uses the US date helpers or formats a date by the language of the browser", async () => {
  const offenders = [];
  for (const file of [...await listFiles("app/", [".tsx", ".ts"]), ...await listFiles("components/", [".tsx", ".ts"]), ...await listFiles("lib/", [".ts"])]) {
    const code = await source(file);
    if (/formatUsDate|parseUsDate|formatUsDateTime/u.test(code)) offenders.push(`${file}: US helper`);
    if (/toLocaleDateString|dateStyle:\s*["'](short|medium)["']/u.test(code)) offenders.push(`${file}: date by locale`);
  }
  assert.deepEqual(offenders, []);
});

test("the dictionaries never tell the reader to type a MM/DD/YYYY date", () => {
  for (const [name, messages] of [["pt-BR", ptBR], ["en", en], ["zh-CN", zhCN]]) {
    assert.doesNotMatch(JSON.stringify(messages, (key, value) => typeof value === "function" ? value("x") : value), /MM\/DD\/Y|MM\/DD\/A/u, name);
  }
});

test("DateField keeps the ISO value in and out, reports a half-typed date and never uses the native tooltip", async () => {
  const field = await source("components/DateField.tsx");
  // The text goes through the mask and the parser of lib/date-format.ts; the parent gets an ISO date or "".
  assert.match(field, /maskDateInput\(next\)/u);
  assert.match(field, /parseDateInput\(masked, \{ min, max \}\)/u);
  assert.match(field, /const emitted = iso \?\? ""/u);
  assert.match(field, /setCustomValidity\(message\)/u);
  assert.match(field, /aria-invalid=/u);
  assert.match(field, /placeholder=\{t\.placeholder\}/u);
  assert.doesNotMatch(field, /\stitle=/u);
  // The props the screens used on the native field are all kept.
  for (const prop of ["value", "onChange", "min", "max", "required", "readOnly", "disabled", "id", "name"]) assert.match(field, new RegExp(`\\b${prop}\\b`, "u"), prop);
});

test("a plain date read from the API is shown dd/mm/yyyy by the shared display helper", () => {
  assert.equal(displayValue(ptBR, "2026-02-10"), "10/02/2026");
  assert.equal(displayValue(en, "2026-12-31"), "31/12/2026");
  assert.equal(displayValue(ptBR, "SC 2026-02-10 x"), "SC 2026-02-10 x");
  assert.equal(displayValue(ptBR, ""), "—");
  assert.equal(displayValue(ptBR, 12), "12");
});

test("the placeholder and the error texts exist in the three languages, in dd/mm/yyyy", () => {
  assert.equal(ptBR.dateField.placeholder, "dd/mm/aaaa");
  assert.equal(en.dateField.placeholder, "dd/mm/yyyy");
  assert.match(zhCN.dateField.placeholder, /dd\/mm\/yyyy/u);
  for (const messages of [ptBR, en, zhCN]) {
    assert.ok(messages.dateField.incomplete && messages.dateField.invalid && messages.dateField.openCalendar);
    assert.match(messages.dateField.beforeMin("10/02/2026"), /10\/02\/2026/u);
    assert.match(messages.dateField.afterMax("10/02/2026"), /10\/02\/2026/u);
  }
});
