import type { Messages } from "./i18n/pt-BR";

export type TotvsPurchaseRequestChoice = {
  id: string;
  importer: string;
  scNumber: string;
  supplierText: string | null;
  commercialPlanReceivedDate?: string | null;
};

export type TotvsPurchaseRequestClassification =
  | { kind: "none" }
  | { kind: "missing"; scNumber: string }
  | { kind: "match"; request: TotvsPurchaseRequestChoice }
  | { kind: "supplier-mismatch"; request: TotvsPurchaseRequestChoice };

function normalize(value: string | null | undefined): string {
  return (value ?? "").trim().toLocaleUpperCase("en-US");
}

export function classifyTotvsPurchaseRequest(options: {
  importer: string;
  scNumber: string;
  supplierCode: string;
  purchaseRequests: readonly TotvsPurchaseRequestChoice[];
}): TotvsPurchaseRequestClassification {
  const scNumber = options.scNumber.trim();
  const normalizedScNumber = normalize(scNumber);
  if (!normalizedScNumber) return { kind: "none" };

  const request = options.purchaseRequests.find(choice => choice.importer === options.importer
    && normalize(choice.scNumber) === normalizedScNumber);
  if (!request) return { kind: "missing", scNumber };

  return normalize(request.supplierText) === normalize(options.supplierCode)
    ? { kind: "match", request }
    : { kind: "supplier-mismatch", request };
}

export type PurchaseRequestPayloadChoice =
  | { purchaseRequestId: string }
  | { newPurchaseRequest: { scNumber: string; requester: string; scDate: string | null; approvalDate: string | null;
    commercialPlanReceivedDate: string | null } };

export function totvsPurchaseRequestPayload(options: {
  classification: TotvsPurchaseRequestClassification;
  selectedPurchaseRequestId: string;
  newRequest: { requester: string; scDate: string; approvalDate: string; commercialPlanReceivedDate: string };
}, m: Messages): { choice: PurchaseRequestPayloadChoice | null; blocker: string | null } {
  const { classification, selectedPurchaseRequestId, newRequest } = options;
  if (selectedPurchaseRequestId) return { choice: { purchaseRequestId: selectedPurchaseRequestId }, blocker: null };
  // Fornecedor diferente do arquivo não bloqueia: a tela avisa e a pessoa escolhe o fornecedor (scSupplierDiverges).
  if (classification.kind !== "missing") return { choice: null, blocker: null };
  const requester = newRequest.requester.trim();
  if (!requester) {
    return { choice: null, blocker: m.scRequest.requesterRequired(classification.scNumber) };
  }
  return { choice: { newPurchaseRequest: { scNumber: classification.scNumber, requester,
    scDate: newRequest.scDate || null, approvalDate: newRequest.approvalDate || null,
    commercialPlanReceivedDate: newRequest.commercialPlanReceivedDate || null } }, blocker: null };
}

export type ScSupplierChoice = "sc" | "file";

type ScSupplierLike = { supplierText: string | null };

// O fornecedor da SC difere do fornecedor do arquivo da PO.
export function scSupplierDiverges(sc: ScSupplierLike | undefined, fileSupplierCode: string): boolean {
  return Boolean(sc) && normalize(sc!.supplierText) !== normalize(fileSupplierCode);
}

// Fornecedor da PO conforme o lado escolhido: o da SC (padrão) ou o do arquivo.
export function poSupplierFor(choice: ScSupplierChoice, sc: ScSupplierLike | undefined, fileSupplierCode: string): string {
  return choice === "sc" && sc?.supplierText ? sc.supplierText : fileSupplierCode;
}

export type ScForUpdate = TotvsPurchaseRequestChoice & {
  scDate?: string | null; necessityDate?: string | null; commercialPlanReceivedDate?: string | null;
  requester?: string; approvalDate?: string | null;
};

// Corpo do PATCH da SC que adota o fornecedor do arquivo: leva todos os campos da SC e muda só o fornecedor.
export function scSupplierUpdateBody(sc: ScForUpdate, supplierText: string, reason: string) {
  return {
    importer: sc.importer, scNumber: sc.scNumber, supplierText, scDate: sc.scDate ?? null,
    necessityDate: sc.necessityDate ?? null, commercialPlanReceivedDate: sc.commercialPlanReceivedDate ?? null,
    requester: sc.requester ?? "", approvalDate: sc.approvalDate ?? null, reason,
  };
}
