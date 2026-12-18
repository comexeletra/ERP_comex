import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { excelSerialToIsoDate, parseMrpPlanXlsx } from "../lib/audit-reference-xlsx.ts";
import { en } from "../lib/i18n/en.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { zhCN } from "../lib/i18n/zh-CN.ts";
import { mrpPlanPayload } from "../lib/reference-loads.ts";
import { makeMrpPlanFile, mrpPlanHeaders } from "./fixtures/mrp-plan-fixture.mjs";

test("reads PO, SC and the plan-received date by header name, not the look-alike columns", async () => {
  const book = await parseMrpPlanXlsx(await makeMrpPlanFile(), ptBR);
  assert.deepEqual(book.rows, [
    { sourceRow: 3, poNumber: "14619", scNumber: "11413", receivedDate: "2025-07-05" },
    { sourceRow: 4, poNumber: "14619", scNumber: "11413", receivedDate: "2025-07-05" },
    { sourceRow: 5, poNumber: "16116", scNumber: "11977", receivedDate: "2025-08-05" },
  ]);
  assert.equal(book.fileName, "FUP POS - MRP.xlsx");
  assert.match(book.fileSha256, /^[0-9a-f]{64}$/u);
});

test("converts Excel serial dates and accepts ISO text, and nothing else", () => {
  assert.equal(excelSerialToIsoDate("45843"), "2025-07-05");
  assert.equal(excelSerialToIsoDate("45843.75"), "2025-07-05");
  assert.equal(excelSerialToIsoDate("2025-07-05"), "2025-07-05");
  for (const bad of ["", "0", "-4", "abc", "2025-02-30", "05/07/2025", "999999999"]) assert.equal(excelSerialToIsoDate(bad), null, bad);
});

test("a row without a readable date keeps an empty date for the API to refuse, and empty rows are ignored", async () => {
  const file = await makeMrpPlanFile({ rows: [{ po: "1", sc: "2", received: null }, { po: "", sc: "", received: null },
    { po: "3", sc: "4", received: new Date(Date.UTC(2026, 0, 2)) }] });
  const { rows } = await parseMrpPlanXlsx(file, ptBR);
  assert.deepEqual(rows.map(row => [row.sourceRow, row.poNumber, row.scNumber, row.receivedDate]),
    [[3, "1", "2", ""], [5, "3", "4", "2026-01-02"]]);
});

test("refuses a file without the columns, without the sheet and not in .xlsx", async () => {
  await assert.rejects(parseMrpPlanXlsx(await makeMrpPlanFile({ headers: mrpPlanHeaders.map(header => header === "SC" ? "SC TOTVS 2" : header) }),
    ptBR), error => error.message === ptBR.mrpPlanSheet.missingColumns("SC"));
  await assert.rejects(parseMrpPlanXlsx(await makeMrpPlanFile({ sheetName: "Outra" }), ptBR),
    error => error.message === ptBR.mrpPlanSheet.sheetMissing);
  await assert.rejects(parseMrpPlanXlsx(new File([new Uint8Array([1])], "mrp.csv"), ptBR),
    error => error.message === ptBR.mrpPlanSheet.xlsxRequired);
});

test("the payload keeps the kind, the file and the rows as read", async () => {
  const book = await parseMrpPlanXlsx(await makeMrpPlanFile(), ptBR);
  assert.deepEqual(mrpPlanPayload(book), { kind: "MRP_PLAN", fileName: book.fileName, fileSha256: book.fileSha256, rows: book.rows });
});

test("the reader messages exist in the three languages", () => {
  for (const messages of [ptBR, en, zhCN]) {
    const t = messages.mrpPlanSheet;
    for (const key of ["xlsxRequired", "fileSize", "unreadable", "sheetMissing", "headerMissing"]) assert.ok(t[key].length > 5, key);
    assert.ok(t.missingColumns("SC").includes("SC"));
  }
});

// The real workbook is the user's file (ignored by git): checked only where it exists.
const real = new URL("../../../FUP POS - MRP.xlsx", import.meta.url);
test("reads the real MRP workbook: 303 rows, 127 SCs, 132 POs", { skip: !existsSync(real) }, async () => {
  const file = new File([await readFile(real)], "FUP POS - MRP.xlsx");
  const { rows } = await parseMrpPlanXlsx(file, ptBR);
  assert.equal(rows.length, 303);
  assert.equal(new Set(rows.map(row => row.scNumber)).size, 127);
  assert.equal(new Set(rows.map(row => row.poNumber)).size, 132);
  assert.ok(rows.every(row => /^\d{4}-\d{2}-\d{2}$/u.test(row.receivedDate)));
  const dates = rows.map(row => row.receivedDate).sort();
  assert.equal(dates[0], "2025-07-05");
  assert.equal(dates.at(-1), "2026-09-22");
});
