import assert from "node:assert/strict";
import test from "node:test";
import { en } from "../lib/i18n/en.ts";
import { ptBR } from "../lib/i18n/pt-BR.ts";
import { classifyTotvsPurchaseRequest, poSupplierFor, scSupplierDiverges, scSupplierUpdateBody, totvsPurchaseRequestPayload } from "../lib/totvs-purchase-request.ts";

const choices = [
  { id: "sc-1", importer: "ELETRA MATRIZ", scNumber: " sc-100 ", supplierText: "SUP-1" },
  { id: "sc-2", importer: "ELETRA FILIAL", scNumber: "SC-100", supplierText: "SUP-1" },
];

test("classifies a blank SC number as none", () => {
  assert.deepEqual(classifyTotvsPurchaseRequest({ importer: "ELETRA MATRIZ", scNumber: "  ",
    supplierCode: "SUP-1", purchaseRequests: choices }), { kind: "none" });
});

test("matches the same importer, normalized SC number and supplier", () => {
  assert.deepEqual(classifyTotvsPurchaseRequest({ importer: "ELETRA MATRIZ", scNumber: "SC-100",
    supplierCode: " sup-1 ", purchaseRequests: choices }), { kind: "match", request: choices[0] });
});

test("classifies a same-number SC with another supplier as a conflict", () => {
  assert.deepEqual(classifyTotvsPurchaseRequest({ importer: "ELETRA MATRIZ", scNumber: "SC-100",
    supplierCode: "SUP-2", purchaseRequests: choices }), { kind: "supplier-mismatch", request: choices[0] });
});

test("classifies an unknown SC number as missing without crossing importers", () => {
  assert.deepEqual(classifyTotvsPurchaseRequest({ importer: "ELETRA MATRIZ", scNumber: " SC-200 ",
    supplierCode: "SUP-1", purchaseRequests: choices }), { kind: "missing", scNumber: "SC-200" });
  assert.deepEqual(classifyTotvsPurchaseRequest({ importer: "ELETRA MATRIZ", scNumber: "SC-100",
    supplierCode: "SUP-1", purchaseRequests: choices.slice(1) }), { kind: "missing", scNumber: "SC-100" });
});

const blankRequest = { requester: " ", scDate: "", approvalDate: "", commercialPlanReceivedDate: "" };
const filledRequest = { requester: " Solicitante HML ", scDate: "2026-10-01", approvalDate: "",
  commercialPlanReceivedDate: "" };

test("a missing SC is created with the requester, used by new, restored and replaced POs alike", () => {
  assert.deepEqual(totvsPurchaseRequestPayload({ classification: { kind: "missing", scNumber: "020028" },
    selectedPurchaseRequestId: "", newRequest: filledRequest }, ptBR), {
    choice: { newPurchaseRequest: { scNumber: "020028", requester: "Solicitante HML", scDate: "2026-10-01",
      approvalDate: null, commercialPlanReceivedDate: null } }, blocker: null });
});

test("a missing SC without requester blocks saving and restoring", () => {
  const result = totvsPurchaseRequestPayload({ classification: { kind: "missing", scNumber: "020028" },
    selectedPurchaseRequestId: "", newRequest: blankRequest }, ptBR);
  assert.equal(result.choice, null);
  assert.match(result.blocker, /solicitante/u);
  assert.match(result.blocker, /020028/u);
});

test("a selected SC is linked by id, including the automatic link of a matching SC", () => {
  assert.deepEqual(totvsPurchaseRequestPayload({ classification: { kind: "match", request: choices[0] },
    selectedPurchaseRequestId: "sc-1", newRequest: blankRequest }, ptBR), { choice: { purchaseRequestId: "sc-1" }, blocker: null });
  assert.deepEqual(totvsPurchaseRequestPayload({ classification: { kind: "missing", scNumber: "SC-200" },
    selectedPurchaseRequestId: "sc-1", newRequest: blankRequest }, ptBR), { choice: { purchaseRequestId: "sc-1" }, blocker: null });
});

test("an SC with another supplier no longer blocks: the chosen SC is linked and a missing SC still asks for the requester", () => {
  const mismatch = { kind: "supplier-mismatch", request: choices[0] };
  assert.deepEqual(totvsPurchaseRequestPayload({ classification: mismatch, selectedPurchaseRequestId: "sc-1",
    newRequest: blankRequest }, ptBR), { choice: { purchaseRequestId: "sc-1" }, blocker: null });
  assert.deepEqual(totvsPurchaseRequestPayload({ classification: mismatch, selectedPurchaseRequestId: "sc-2",
    newRequest: filledRequest }, ptBR), { choice: { purchaseRequestId: "sc-2" }, blocker: null });
  assert.deepEqual(totvsPurchaseRequestPayload({ classification: mismatch, selectedPurchaseRequestId: "",
    newRequest: blankRequest }, ptBR), { choice: null, blocker: null });
  assert.match(totvsPurchaseRequestPayload({ classification: { kind: "missing", scNumber: "020028" },
    selectedPurchaseRequestId: "", newRequest: blankRequest }, en).blocker, /Enter the requester to create SC 020028/u);
});

test("the SC supplier diverges from the file supplier ignoring case and spaces, and the chosen side gives the PO supplier", () => {
  assert.equal(scSupplierDiverges({ supplierText: "EX000749" }, "EX000219"), true);
  assert.equal(scSupplierDiverges({ supplierText: " ex000219 " }, "EX000219"), false);
  assert.equal(scSupplierDiverges({ supplierText: null }, "EX000219"), true);
  assert.equal(scSupplierDiverges(undefined, "EX000219"), false);
  assert.equal(poSupplierFor("sc", { supplierText: "EX000749" }, "EX000219"), "EX000749");
  assert.equal(poSupplierFor("file", { supplierText: "EX000749" }, "EX000219"), "EX000219");
  assert.equal(poSupplierFor("sc", { supplierText: null }, "EX000219"), "EX000219");
});

test("the SC update that adopts the file supplier carries every SC field, keeps the necessity and changes only the supplier", () => {
  const sc = { id: "sc-1", importer: "Eletra Matriz", scNumber: "014213", supplierText: "EX000749", scDate: "2026-02-05",
    necessityDate: "2026-04-25", commercialPlanReceivedDate: null, requester: "PCM - RUDINICK", approvalDate: "2026-02-06", version: "1" };
  assert.deepEqual(scSupplierUpdateBody(sc, "EX000219", "Fornecedor igual ao do arquivo da PO."), {
    importer: "Eletra Matriz", scNumber: "014213", supplierText: "EX000219", scDate: "2026-02-05", necessityDate: "2026-04-25",
    commercialPlanReceivedDate: null, requester: "PCM - RUDINICK", approvalDate: "2026-02-06", reason: "Fornecedor igual ao do arquivo da PO." });
  assert.equal(scSupplierUpdateBody({ ...sc, necessityDate: undefined }, "EX000219", "motivo aceito").necessityDate, null);
});

test("without SC in the spreadsheet only a manually selected SC is sent", () => {
  assert.deepEqual(totvsPurchaseRequestPayload({ classification: { kind: "none" }, selectedPurchaseRequestId: "",
    newRequest: filledRequest }, ptBR), { choice: null, blocker: null });
  assert.deepEqual(totvsPurchaseRequestPayload({ classification: { kind: "none" }, selectedPurchaseRequestId: "sc-2",
    newRequest: blankRequest }, ptBR), { choice: { purchaseRequestId: "sc-2" }, blocker: null });
  assert.deepEqual(totvsPurchaseRequestPayload({ classification: { kind: "match", request: choices[0] },
    selectedPurchaseRequestId: "", newRequest: blankRequest }, ptBR), { choice: null, blocker: null });
});
