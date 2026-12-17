import assert from "node:assert/strict";
import test from "node:test";
import { makeProtheusScFile, protheusScHeaders } from "./fixtures/protheus-sc-fixture.mjs";
import { matchRequester, parseProtheusScXlsx, purchaseRequestCreateBody, scImportStatus } from "../lib/protheus-sc-xlsx.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";

const parse = file => parseProtheusScXlsx(file, ptBR);
const request = { scNumber: "014213", scDate: "2026-02-05", requester: "rudnick.pinheiro", poNumbers: ["022822"], itemCount: 2 };

test("groups the rows of one SC into one request with its date, requester, orders and item count", async () => {
  assert.deepEqual(await parse(await makeProtheusScFile()), [request]);
});

test("keeps one request per SC in file order and lists each order once", async () => {
  const result = await parse(await makeProtheusScFile({ rows: [
    { sc: "000010", order: "100", date: new Date(Date.UTC(2026, 0, 2)) },
    { sc: "000011", order: "", requester: "ana.souza" },
    { sc: "000010", item: "0002", order: "100", date: new Date(Date.UTC(2026, 0, 2)) },
    { sc: "000010", item: "0003", order: "101", date: new Date(Date.UTC(2026, 0, 2)) },
  ] }));
  assert.deepEqual(result.map(item => [item.scNumber, item.scDate, item.requester, item.poNumbers, item.itemCount]), [
    ["000010", "2026-01-02", "rudnick.pinheiro", ["100", "101"], 3],
    ["000011", "2026-02-05", "ana.souza", [], 1],
  ]);
});

test("reads a day/month/year text date and leaves an empty date as null", async () => {
  const result = await parse(await makeProtheusScFile({ rows: [{ sc: "1", date: "05/02/2026" }, { sc: "2", date: null }] }));
  assert.deepEqual(result.map(item => item.scDate), ["2026-02-05", null]);
  await assert.rejects(parse(await makeProtheusScFile({ rows: [{ sc: "3", date: "ontem" }] })), /data de emissão/i);
});

test("refuses two dates or two requesters in one SC, a file without the SC columns, no SCs and a non-xlsx name", async () => {
  await assert.rejects(parse(await makeProtheusScFile({ rows: [
    { sc: "1" }, { sc: "1", item: "0002", date: new Date(Date.UTC(2026, 5, 1)) },
  ] })), /mais de uma data/i);
  await assert.rejects(parse(await makeProtheusScFile({ rows: [
    { sc: "1" }, { sc: "1", item: "0002", requester: "outra.pessoa" },
  ] })), /mais de um solicitante/i);
  await assert.rejects(parse(await makeProtheusScFile({
    columnHeaders: protheusScHeaders.filter(header => header !== "Solicitante") })), /Numero da SC.*Solicitante/);
  await assert.rejects(parse(await makeProtheusScFile({ rows: [] })), /Não encontrei SCs/);
  await assert.rejects(parse(await makeProtheusScFile({ name: "mata110.csv" })), /\.xlsx/);
});

test("matches the file requester to a registered one ignoring case and spaces, or gives nothing", () => {
  assert.equal(matchRequester(" Rudnick.Pinheiro ", ["PCM - RUDINIK", "rudnick.pinheiro"]), "rudnick.pinheiro");
  assert.equal(matchRequester("rudnick.pinheiro", ["PCM - RUDINIK"]), "");
});

test("the import status says why an SC cannot be sent, the existing SC first", () => {
  const exists = new Set(["014213"]);
  assert.equal(scImportStatus(request, exists, "PCM - RUDINIK", "EX000219"), "exists");
  assert.equal(scImportStatus({ ...request, scNumber: " 014213 " }, new Set(["014213"]), "", ""), "exists");
  assert.equal(scImportStatus({ ...request, scNumber: "9" }, exists, "", "EX000219"), "needs-requester");
  assert.equal(scImportStatus({ ...request, scNumber: "9" }, exists, "PCM - RUDINIK", ""), "needs-supplier");
  assert.equal(scImportStatus({ ...request, scNumber: "9" }, exists, "PCM - RUDINIK", "EX000219"), "new");
});

test("the create body has exactly the fields of the SC route, without approval and commercial plan dates", () => {
  assert.deepEqual(purchaseRequestCreateBody({ importer: "ELETRA MATRIZ", request, requester: "PCM - RUDINIK",
    supplier: "EX000219", reason: "Registro realizado pelo usuário no portal." }), {
    importer: "ELETRA MATRIZ", scNumber: "014213", supplierText: "EX000219", scDate: "2026-02-05",
    commercialPlanReceivedDate: null, requester: "PCM - RUDINIK", approvalDate: null,
    reason: "Registro realizado pelo usuário no portal." });
});
