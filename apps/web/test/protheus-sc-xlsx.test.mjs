import assert from "node:assert/strict";
import test from "node:test";
import { makeProtheusScFile, protheusScHeaders } from "./fixtures/protheus-sc-fixture.mjs";
import { matchRequester, parseProtheusScXlsx, purchaseRequestCreateBody, scImportStatus } from "../lib/protheus-sc-xlsx.ts";
import { rememberChoice, rememberedChoice } from "../lib/sc-import-memory.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";

const parse = file => parseProtheusScXlsx(file, ptBR);
const filial = "010101-ELETRA ENERGY SOLUTIONS - MATRIZ";
const request = { scNumber: "014213", scDate: "2026-02-05", necessityDate: "2026-04-25", filial, requester: "rudnick.pinheiro",
  poNumbers: ["022822"], itemCount: 2 };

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

test("the create body has exactly the fields of the SC route, with the necessity and without approval and commercial plan dates", () => {
  assert.deepEqual(purchaseRequestCreateBody({ importer: "ELETRA MATRIZ", request, requester: "PCM - RUDINIK",
    supplier: "EX000219", reason: "Registro realizado pelo usuário no portal." }), {
    importer: "ELETRA MATRIZ", scNumber: "014213", supplierText: "EX000219", scDate: "2026-02-05",
    commercialPlanReceivedDate: null, requester: "PCM - RUDINIK", approvalDate: null, necessityDate: "2026-04-25",
    reason: "Registro realizado pelo usuário no portal." });
});

test("the SC necessity is the earliest of its items, empty when no item has one, and the Filial comes along", async () => {
  const result = await parse(await makeProtheusScFile({ rows: [
    { sc: "1", necessity: new Date(Date.UTC(2026, 5, 1)) },
    { sc: "1", item: "0002", necessity: new Date(Date.UTC(2026, 3, 25)) },
    { sc: "2", necessity: null },
    { sc: "3", necessity: "30/04/2026" },
  ] }));
  assert.deepEqual(result.map(item => [item.scNumber, item.necessityDate, item.filial]),
    [["1", "2026-04-25", filial], ["2", null, filial], ["3", "2026-04-30", filial]]);
  await assert.rejects(parse(await makeProtheusScFile({ rows: [{ sc: "4", necessity: "amanhã" }] })), /necessidade/i);
});

test("a file with SCs of more than one Filial is refused, and a file without the Filial column still reads", async () => {
  await assert.rejects(parse(await makeProtheusScFile({ rows: [
    { sc: "1" }, { sc: "2", filial: "010102-ELETRA - CURITIBA" },
  ] })), /mais de uma Filial/);
  const without = await parse(await makeProtheusScFile({ columnHeaders: protheusScHeaders.filter(header => header !== "Filial" && header !== "Necessidade") }));
  assert.deepEqual(without.map(item => [item.filial, item.necessityDate]), [["", null]]);
});

test("the create body carries the necessity date only when the SC has one", () => {
  const input = { importer: "ELETRA MATRIZ", requester: "PCM - RUDINIK", supplier: "EX000219", reason: "Registro realizado pelo usuário no portal." };
  assert.equal(purchaseRequestCreateBody({ ...input, request }).necessityDate, "2026-04-25");
  assert.equal("necessityDate" in purchaseRequestCreateBody({ ...input, request: { ...request, necessityDate: null } }), false);
});

test("remembered choices are read by Filial or login, only while the value is still offered", () => {
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value); } };
  assert.equal(rememberedChoice(storage, "importer", filial, ["ELETRA MATRIZ"]), "");
  rememberChoice(storage, "importer", filial, "ELETRA MATRIZ");
  assert.equal(rememberedChoice(storage, "importer", ` ${filial.toLowerCase()} `, ["ELETRA MATRIZ", "ELETRA FILIAL"]), "ELETRA MATRIZ");
  assert.equal(rememberedChoice(storage, "importer", filial, ["ELETRA FILIAL"]), "");
  assert.equal(rememberedChoice(storage, "requester", filial, ["ELETRA MATRIZ"]), "");
  rememberChoice(storage, "requester", "rudnick.pinheiro", "PCM - RUDINIK");
  assert.equal(rememberedChoice(storage, "requester", "Rudnick.Pinheiro", ["PCM - RUDINIK"]), "PCM - RUDINIK");
  const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  assert.equal(rememberedChoice(broken, "importer", filial, ["ELETRA MATRIZ"]), "");
  assert.doesNotThrow(() => rememberChoice(broken, "importer", filial, "ELETRA MATRIZ"));
  assert.equal(rememberedChoice(null, "importer", filial, ["ELETRA MATRIZ"]), "");
});

test("the create body carries the plan-received date only when the MRP load had one", () => {
  const request = { scNumber: "014213", scDate: "2026-02-05", necessityDate: null, filial: "", requester: "x", poNumbers: [], itemCount: 1 };
  const input = { importer: "ELETRA MATRIZ", request, requester: "PCM - X", supplier: "EX000219", reason: "r" };
  assert.equal(purchaseRequestCreateBody(input).commercialPlanReceivedDate, null);
  assert.equal(purchaseRequestCreateBody({ ...input, commercialPlanReceivedDate: "2025-07-05" }).commercialPlanReceivedDate, "2025-07-05");
  assert.equal(purchaseRequestCreateBody({ ...input, commercialPlanReceivedDate: "" }).commercialPlanReceivedDate, null);
});
