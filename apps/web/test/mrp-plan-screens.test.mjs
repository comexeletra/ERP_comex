import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { en } from "../lib/i18n/en.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { zhCN } from "../lib/i18n/zh-CN.ts";

const source = async path => (await readFile(new URL(path, import.meta.url), "utf8")).replace(/\r\n/gu, "\n");

test("a new SC in /pcm gets the plan date when the number is left, only while the date is empty", async () => {
  const page = await source("../app/pcm/page.tsx");
  assert.match(page, /loadMrpPlanLookup\(path => apiFetch\(path, \{ cache: "no-store" \}\), \[number\], \[\]\)/u);
  assert.match(page, /async function suggestPlanDate\(number: string, forEditingId = ""\)/u);
  assert.match(page, /if \(editingIdRef\.current !== forEditingId \|\| planDateRef\.current \|\| !number\.trim\(\)\) return;/u);
  assert.match(page, /\[number\], \[\]\)/u);
  // The answer can arrive after the analyst typed: the date is read again from the latest value.
  assert.match(page, /applyMrpSuggestion\(planDateRef\.current, suggestion\)/u);
  assert.match(page, /onBlur=\{\(\) => void suggestPlanDate\(scNumber\)\}/u);
  // Opening an old SC with an empty plan date suggests it too; the analyst confirms by saving, and the suggestion is
  // dropped when another SC is opened meanwhile.
  assert.match(page, /if \(!item\.commercialPlanReceivedDate\) void suggestPlanDate\(item\.scNumber, item\.id\);/u);
  assert.match(page, /useEffect\(\(\) => \{ editingIdRef\.current = editingId; \}, \[editingId\]\);/u);
  assert.match(page, /onChange=\{event => \{ setCommercialPlanReceivedDate\(event\.target\.value\); setMrpHint\(""\); \}\}/u);
});

test("the SC import asks the MRP load once, shows the date in the preview and sends it only when there is one", async () => {
  const component = await source("../components/PurchaseRequestImport.tsx");
  assert.match(component, /loadMrpPlanLookup\(path => apiFetch\(path, \{ cache: "no-store" \}\), parsed\.map\(item => item\.scNumber\),/u);
  assert.match(component, /mrpSuggestionsForImport\(parsed, lookup\)/u);
  assert.match(component, /<th>\{t\.columns\.mrpPlan\}<\/th>/u);
  assert.match(component, /commercialPlanReceivedDate: planBySc\[request\.scNumber\]\?\.receivedDate/u);
});

test("PO creation suggests the date for an SC without it, a new SC and a PO without SC, never over a typed value", async () => {
  const component = await source("../components/NewOperationalRecord.tsx");
  assert.match(component, /loadMrpPlanLookup\(path => apiFetch\(path, \{ cache: "no-store" \}\), \[scNumber\], \[poNumber\]\)/u);
  assert.match(component, /mrpPlanDateFor\(lookup, scNumber, \[poNumber\]\)/u);
  assert.match(component, /current\.commercialPlanReceivedDate \? current : \{ \.\.\.current, commercialPlanReceivedDate: suggestion\.receivedDate \}/u);
  assert.match(component, /setNewScCommercialPlanReceivedDate\(current => current \|\| suggestion\.receivedDate\)/u);
});

test("the suggestion texts exist in the three languages", () => {
  for (const messages of [ptBR, en, zhCN]) {
    assert.match(messages.pcm.mrpPlanSuggested("FUP.xlsx", "SC"), /FUP\.xlsx/u);
    assert.match(messages.pcm.mrpPlanSuggested("FUP.xlsx", "PO"), /PO/u);
    assert.ok(messages.pcm.import.columns.mrpPlan.length > 2);
  }
});
