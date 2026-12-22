import assert from "node:assert/strict";
import test from "node:test";
import { makeTotvsPoBrowseFile, makeTotvsPoFile, totvsPoBrowseHeaders, totvsPoHeaders } from "./fixtures/totvs-po-fixture.mjs";
import { parseTotvsPoXlsx, totvsImporterResolved, totvsItemOperational } from "../lib/totvs-po-xlsx.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";

const parsePo = file => parseTotvsPoXlsx(file, ptBR);

test("derives unit prices from Valor Total and returns the PO header and totals", async () => {
  const result = await parsePo(await makeTotvsPoFile({ rows: [
    { item: "0001", productCode: 123, quantity: 2, unitPrice: 0.01, total: 10.12345678 },
    { item: "0002", productCode: "GADGET-RF.R120", quantity: 3, unitPrice: 0, total: 1.00000001 },
    { blank: true },
    { item: "0003", productCode: "HXAP1000R31044-CEMIG", quantity: 4, unitPrice: 99.99, total: 0 },
  ] }));

  assert.deepEqual(result.header, {
    number: "030201", importerCnpj: "12345678000190", supplierCode: "EX000135",
    supplierName: "FORNECEDOR SINTÉTICO", scNumber: "020028", issueDate: "",
  });
  assert.deepEqual(result.rows.map(row => [row.externalLineReference, row.productCode, row.unitPrice]), [
    ["0001", "0000000123", "5.06172839"],
    ["0002", "GADGET-RF.R120", "0.33333334"],
    ["0003", "HXAP1000R31044-CEMIG", "0"],
  ]);
  assert.equal(result.spreadsheetTotal, "11.12345679");
  assert.equal(result.calculatedTotal, "11.1234568");
  assert.deepEqual(result.rows.map(row => row.totalWithinTolerance), [true, true, true]);
});

test("requires the complete TOTVS purchase order layout and names missing columns", async () => {
  const headersWithoutSupplierCode = totvsPoHeaders.filter(header => header !== "Codigo");
  await assert.rejects(
    parsePo(await makeTotvsPoFile({ columnHeaders: headersWithoutSupplierCode })),
    /coluna.*Codigo/i,
  );
  await assert.rejects(
    parsePo(await makeTotvsPoFile({ columnHeaders: ["Item", "Produto"] })),
    /cabeçalhos|colunas/i,
  );
});

test("rejects a file containing more than one purchase order number", async () => {
  await assert.rejects(parsePo(await makeTotvsPoFile({ rows: [
    { poNumber: "030201" }, { item: "0002", poNumber: "030202" },
  ] })), /PC \/ AE.*mais de um valor/i);
});

test("marks derived prices that differ from a line total by more than one cent", async () => {
  const result = await parsePo(await makeTotvsPoFile({ rows: [
    { item: "0001", quantity: 3_000_000, total: 0.015 },
  ] }));
  assert.equal(result.rows[0].totalWithinTolerance, false);
});

test("reads the Protheus Browse export: title row, no CNPJ, Unidade, Vlr.Total, Centro Custo and Desc Fornec", async () => {
  const result = await parsePo(await makeTotvsPoBrowseFile());
  assert.deepEqual(result.header, {
    number: "022822", importerCnpj: "", supplierCode: "EX000219",
    supplierName: "NANJING HEXING GRID TECHNOLOGIES CO., LTD", scNumber: "014213", issueDate: "2026-02-10",
  });
  assert.deepEqual(result.rows.map(row => [row.externalLineReference, row.productCode, row.orderedQuantity, row.unit,
    row.unitPrice, row.spreadsheetLineTotal, row.costCenter, row.totalWithinTolerance]), [
    ["0001", "5134001820", "177", "UN", "117.17", "20739.09", "1202027", true],
    ["0002", "5901017704", "250", "UN", "243.7", "60925", "1202027", true],
  ]);
  assert.equal(result.spreadsheetTotal, "81664.09");
});

test("the Browse export without Centro Custo is refused and names the column; two POs are refused", async () => {
  await assert.rejects(parsePo(await makeTotvsPoBrowseFile({
    columnHeaders: totvsPoBrowseHeaders.filter(header => header !== "Centro Custo") })), /Centro Custo/);
  await assert.rejects(parsePo(await makeTotvsPoBrowseFile({ rows: [
    { poNumber: "022822" }, { item: "0002", poNumber: "022823" },
  ] })), /mais de um valor/i);
});

test("the Browse export row with an empty cost center is refused", async () => {
  await assert.rejects(parsePo(await makeTotvsPoBrowseFile({ rows: [{ item: "0001", costCenter: "" }] })), /CC.*vazio/i);
});

test("the standard layout still requires the CNPJ column", async () => {
  await assert.rejects(parsePo(await makeTotvsPoFile({
    columnHeaders: totvsPoHeaders.filter(header => header !== "CNPJ/CPF") })), /CNPJ/);
});

test("without a CNPJ in the sheet the importer chosen on screen is enough; with one only a match counts", () => {
  assert.equal(totvsImporterResolved("", [], "ELETRA MATRIZ"), true);
  assert.equal(totvsImporterResolved("", [], ""), false);
  assert.equal(totvsImporterResolved("12115480000115", ["ELETRA MATRIZ"], "ELETRA MATRIZ"), true);
  assert.equal(totvsImporterResolved("12115480000115", ["ELETRA MATRIZ"], "OUTRA"), false);
  assert.equal(totvsImporterResolved("12115480000115", [], "ELETRA MATRIZ"), false);
});

test("an imported item takes the NCM of the catalog product, and leaves it empty when the product has none", () => {
  const blank = { ncm: "", costCenter: "", priority: "Normal" };
  assert.deepEqual(totvsItemOperational({ costCenter: "1202027" }, { ncmCode: "85176290" }, blank),
    { ncm: "85176290", costCenter: "1202027", priority: "Normal" });
  assert.deepEqual(totvsItemOperational({ costCenter: "1202027" }, { ncmCode: null }, blank),
    { ncm: "", costCenter: "1202027", priority: "Normal" });
  assert.deepEqual(totvsItemOperational({ costCenter: "1202027" }, undefined, blank),
    { ncm: "", costCenter: "1202027", priority: "Normal" });
});

test("the Browse export keeps issueDate empty when the cell is not a date, is blank, or the rows disagree", async () => {
  const cases = [
    [[{ item: "0001", issueDate: "não é data" }], 1],
    [[{ item: "0001", issueDate: null }], 1],
    [[{ item: "0001", issueDate: new Date(Date.UTC(2026, 1, 10)) },
      { item: "0002", issueDate: new Date(Date.UTC(2026, 1, 11)) }], 2],
  ];
  for (const [rows, count] of cases) {
    const result = await parsePo(await makeTotvsPoBrowseFile({ rows }));
    assert.equal(result.header.issueDate, "");
    assert.equal(result.rows.length, count);
  }
});

test("the Browse export without the Data Emissao column still imports", async () => {
  const result = await parsePo(await makeTotvsPoBrowseFile({
    columnHeaders: totvsPoBrowseHeaders.filter(header => header !== "Data Emissao") }));
  assert.equal(result.header.issueDate, "");
  assert.equal(result.rows.length, 2);
});

test("reads a text emission date dd/mm/yyyy", async () => {
  const result = await parsePo(await makeTotvsPoBrowseFile({ rows: [{ item: "0001", issueDate: "10/02/2026" }] }));
  assert.equal(result.header.issueDate, "2026-02-10");
});
