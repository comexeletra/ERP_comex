import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { en } from "../lib/i18n/en.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { zhCN } from "../lib/i18n/zh-CN.ts";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const [panel, newRecord] = await Promise.all([
  read("components/OperationalPoPanel.tsx"), read("components/NewOperationalRecord.tsx")]);

test("the PO date of a new PO is an editable date field filled from the issue date of the file", () => {
  assert.match(newRecord, /const \[orderDate, setOrderDate\] = useState\(""\)/u);
  assert.match(newRecord, /<input type="date" value=\{orderDate\} onChange=\{event => setOrderDate\(event\.target\.value\)\}/u);
  assert.doesNotMatch(newRecord, /poDateAuto/u);
  assert.match(newRecord, /setOrderDate\(result\.header\.issueDate\)/u);
});

test("a new PO sends the PO date on both creation paths and keeps it in the draft", () => {
  assert.equal([...newRecord.matchAll(/orderDate: orderDate \|\| null/gu)].length, 2);
  assert.doesNotMatch(newRecord, /orderDate: null/u);
  assert.match(newRecord, /orderDate\?: string;/u);
  assert.match(newRecord, /setOrderDate\(typeof draft\.orderDate === "string" \? draft\.orderDate : ""\)/u);
  assert.match(newRecord, /const draft: PoDraft = \{[^}]*\borderDate\b/u);
});

test("the saved PO date is compared with the informed one after the PO is created", () => {
  assert.match(newRecord, /\(orderDate && savedHeader\.orderDate !== orderDate\)/u);
});

test("the PO screen lets the PO date be edited", () => {
  assert.match(panel, /<input type="date" value=\{orderDate\} onChange=\{event => setOrderDate\(event\.target\.value\)\} \/>/u);
  assert.doesNotMatch(panel, /type="date" value=\{orderDate\} readOnly/u);
});

test("the PO date hint exists in the three languages and the old automatic text is gone", () => {
  for (const messages of [ptBR, en, zhCN]) {
    const text = JSON.stringify(messages);
    assert.ok(text.includes('"poDateHint"'), "poDateHint missing");
    assert.equal(text.includes('"poDateAuto"'), false);
  }
});
