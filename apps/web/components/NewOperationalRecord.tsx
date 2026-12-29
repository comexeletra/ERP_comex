"use client";

import Link from "next/link";
import { ChangeEvent, FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, isMissingApiRoute, readApiJson } from "../lib/api";
import { automaticAuditReason, emptyShippedChange, shippedChangeReady } from "../lib/audit";
import ShippedChangeConfirmation from "./ShippedChangeConfirmation";
import { deletedIpInvoiceBlockMessage } from "../lib/ip-lifecycle";
import { SearchableSelect } from "./SearchableSelect";
import {
  blankPurchaseOrderItemFields, OperationalFieldDraft, OperationalFieldsEditor,
  purchaseOrderCommonFields, purchaseOrderSpecificFields, purchaseOrderItemFieldsPayload,
} from "./PurchaseOrderItemFields";
import {
  CatalogChoice, CatalogProductSelect, loadCatalogChoices, loadOperationalCatalog, OperationalOption,
  OperationalOptionSelect,
} from "./OperationalOptionSelect";
import PurchaseOrderCalculatedFields from "./PurchaseOrderCalculatedFields";
import { loadPurchaseRequests, purchaseRequestNecessityFields, purchaseRequestOperationalFields, PurchaseRequestChoice, PurchaseRequestSelect } from "./PurchaseRequestSelect";
import { parseTotvsPoXlsx, totvsImporterResolved as totvsImporterResolvedBySheet, totvsItemOperational, TotvsPoProductRow } from "../lib/totvs-po-xlsx";
import { formatNumber } from "../lib/format-number";
import { estimatedProductTotal, productPriceReferenceForCurrency } from "../lib/product-price-reference";
import { formatDate } from "../lib/date-format";
import { loadMrpPlanLookup, mrpPlanDateFor, type MrpPlanSuggestion } from "../lib/mrp-plan";
import { ChinaInvoiceDraft, parseChinaInvoiceXlsx } from "../lib/china-invoice-xlsx";
import { clearInvoiceCommandKey, invoiceCommandKey } from "../lib/invoice-command-key";
import { persistSessionDraft } from "../lib/po-draft-storage";
import { purchaseOrderNumberBlockMessage } from "../lib/po-lifecycle";
import DeletedPurchaseOrderActions, { PurchaseOrderReplacePayload } from "./DeletedPurchaseOrderActions";
import { classifyTotvsPurchaseRequest, poSupplierFor, scSupplierDiverges, scSupplierUpdateBody, ScSupplierChoice,
  totvsPurchaseRequestPayload } from "../lib/totvs-purchase-request";
import { getMessages, useI18n } from "./I18nProvider";
import { fieldLabel } from "../lib/i18n/labels";
import PageHeader from "./PageHeader";
import IpLogisticsStatusField from "./IpLogisticsStatusField";
import { invoiceAuditProductFills, invoiceAuditSavePayload, invoiceBeforeAfterRows, invoiceIpSearchText, invoicePoCodeSummary,
  invoiceProductFillCount, invoiceProductFillSelection, invoiceSaveIpNumber } from "../lib/china-invoice-mapping";
import { invoiceProcessPort } from "../lib/invoice-ports";
import InvoicePlatformAudit, { type InvoicePlatformAuditedFile } from "./InvoicePlatformAudit";
import DateField from "./DateField";

const poRoles = new Set(["Master", "Administrador", "Importação", "Compras"]);
const ipRoles = new Set(["Master", "Administrador", "Importação"]);
// Compras opens the IP screen only to audit the invoice and download it (user decision, 2026-11-12).
const ipAuditRoles = new Set([...ipRoles, "Compras"]);
const supplierEditorRoles = ["Master", "Administrador", "Compras"];

type PoItemDraft = {
  draftId: string;
  externalLineReference: string;
  productCode: string;
  description: string;
  orderedQuantity: string;
  unit: string;
  unitPrice: string;
  currency: string;
  operational: OperationalFieldDraft;
};

type PoDraft = {
  importer: string;
  number: string;
  supplier: string;
  notes: string;
  demandType?: string;
  analyst?: string;
  siNumber?: string;
  orderDate?: string;
  items: PoItemDraft[];
  commonItemFields: OperationalFieldDraft;
  purchaseRequestId: string;
  createdPoId: string;
};

const poDraftKey = "new-operational-record:po:v1";
const poCommandKey = "new-operational-record:po-command:v1";

type InvoiceDuplicate = { id: string; ipNumber: string; recordStatus: string; version: string;
  logisticsStatus: string | null; lifecycleStatus: string; shipped?: boolean };
type InvoiceExistingProcess = { id: string; ipNumber: string; importer: string; recordStatus: string; version: string;
  transportMode?: string | null; portLoading?: string | null; portDischarge?: string | null;
  purchaseOrders: Array<{ id: string; number: string }>;
  operationalAllocations: Array<{ id: string; poId: string; poNumber: string; productCode: string;
    quantity: string; unit: string }> };

type InvoiceImporterOption = { code: string; cnpj: string | null; shortName?: string | null };

function normalizeCnpj(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/gu, "");
}

function normalizeLookup(value: string | null | undefined): string {
  return (value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/gu, "")
    .toLocaleUpperCase("pt-BR").replace(/[^A-Z0-9]+/gu, " ").trim().replace(/\s+/gu, " ");
}

/**
 * The IP form is validated without the audit subsection: its reasons belong to the audited file, which the analyst has
 * already downloaded (docs/PLANO_INVOICE_IP_AUDITORIA_DISTRIBUICAO.md); the other fields keep the browser validation.
 */
function reportIpFormValidity(form: HTMLFormElement): boolean {
  for (const element of Array.from(form.elements)) {
    if (!(element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement)) continue;
    if (element.closest(".invoice-platform-audit") || element.checkValidity()) continue;
    element.reportValidity();
    return false;
  }
  return true;
}

function blankPoItem(): PoItemDraft {
  return { draftId: globalThis.crypto.randomUUID(), externalLineReference: "", productCode: "", description: "", orderedQuantity: "",
    unit: "", unitPrice: "", currency: "", operational: blankPurchaseOrderItemFields() };
}

function hasPoItemData(items: unknown): boolean {
  return Array.isArray(items) && items.some(item => typeof item === "object" && item !== null
    && Object.entries(item).some(([key, value]) => key !== "draftId" && hasDraftValue(value)));
}

function hasDraftValue(value: unknown): boolean {
  if (typeof value === "string") return Boolean(value.trim());
  if (Array.isArray(value)) return value.some(hasDraftValue);
  if (typeof value === "object" && value !== null) return Object.values(value).some(hasDraftValue);
  return value !== null && value !== undefined && value !== false;
}

function isLegacyImporterOnlyDraft(draft: Partial<PoDraft>): boolean {
  return Boolean(draft.importer?.trim())
    && !hasDraftValue(draft.number)
    && !hasDraftValue(draft.supplier)
    && !hasDraftValue(draft.notes)
    && !hasDraftValue(draft.demandType)
    && !hasDraftValue(draft.analyst)
    && !hasDraftValue(draft.siNumber)
    && !hasDraftValue(draft.purchaseRequestId)
    && !hasDraftValue(draft.createdPoId)
    && !hasDraftValue(draft.commonItemFields)
    && Array.isArray(draft.items)
    && !hasPoItemData(draft.items);
}

async function readResponse<T>(response: Response): Promise<T> {
  return readApiJson<T>(response);
}
/**
 * The IP the invoice saves into (phase B1, user decision 2026-11-12): the IP REF, or the same IP that the Follow Up load keeps
 * without the IPH prefix (IPH037D/2026 is 037D/2026), which is revised and keeps its number. The API applies the same rule.
 */
async function loadInvoiceProcess(importer: string, invoiceIp: string) {
  const query = new URLSearchParams({ ipNumber: invoiceIpSearchText(invoiceIp), importer, page: "1", pageSize: "200",
    recordStatus: "all" });
  const existing = await readResponse<{ items: InvoiceDuplicate[] }>(
    await apiFetch(`/api/v1/processes?${query}`, { cache: "no-store" }));
  const ipNumber = invoiceSaveIpNumber(invoiceIp, existing.items);
  const key = (value: string) => value.trim().toLocaleUpperCase("en-US");
  return { ipNumber, duplicate: existing.items.find(item => key(item.ipNumber) === key(ipNumber)) ?? null };
}
type InvoicePreflight = { ipNumbers: string[]; ipReferenceOtherImporter: boolean };
type PurchaseOrderPreflight = { importerAcceptsNewPurchaseOrders: boolean; sameImporterDuplicate: boolean;
  sameImporterDeleted?: boolean;
  sameImporterDeletedPurchaseOrder?: { id: string; version: string; replaceSupported: boolean } | null;
  otherImporterDuplicates: string[]; supplierFound: boolean; missingProducts: string[];
  missingUnits: string[]; missingCostCenters: string[] };
async function loadInvoicePreflight(importer: string, draft: ChinaInvoiceDraft, ipNumber: string): Promise<InvoicePreflight> {
  if (!importer || !draft.invoiceNumber.trim() || !draft.exporterText.trim()) {
    return { ipNumbers: [], ipReferenceOtherImporter: false };
  }
  const params = new URLSearchParams({ importer, ipNumber: ipNumber.trim(),
    invoiceNumber: draft.invoiceNumber.trim(), exporterText: draft.exporterText.trim(),
    fileSha256: draft.fileSha256 });
  return readResponse<InvoicePreflight>(await apiFetch(
    `/api/v1/processes/invoice-duplicates?${params}`, { cache: "no-store" }));
}

async function loadPurchaseOrderPreflight(body: { importer: string; number: string; supplierCode: string;
  productCodes: string[]; units: string[]; costCenters: string[] }): Promise<PurchaseOrderPreflight | null> {
  const route = "/api/v1/purchase-orders/preflight";
  const response = await apiFetch(route, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(body) });
  const error = response.status === 404 ? await response.clone().json().catch(() => null) as unknown : null;
  if (isMissingApiRoute(response.status, error, route)) return null;
  return readResponse<PurchaseOrderPreflight>(response);
}

export default function NewOperationalRecord({ kind, returnHref, reviewInvoiceId }: {
  kind: "po" | "ip"; returnHref?: string; reviewInvoiceId?: string }) {
  const router = useRouter();
  const { m } = useI18n();
  const t = m.newRecord;
  const [roles, setRoles] = useState<string[]>([]);
  const [importers, setImporters] = useState<string[]>([]);
  const [importerCnpjs, setImporterCnpjs] = useState<Record<string, string>>({});
  const [importerNames, setImporterNames] = useState<Record<string, string>>({});
  const [importer, setImporter] = useState("");
  const [purchaseRequestId, setPurchaseRequestId] = useState("");
  const [scSupplierChoice, setScSupplierChoice] = useState<ScSupplierChoice>("sc");
  const [purchaseRequests, setPurchaseRequests] = useState<PurchaseRequestChoice[]>([]);
  const [number, setNumber] = useState("");
  const [supplier, setSupplier] = useState("");
  const [status, setStatus] = useState("");
  // The IP from an invoice (phase B1): the IP of the system it saves into, its transport mode and its port codes.
  const [invoiceIpNumber, setInvoiceIpNumber] = useState("");
  const [transportMode, setTransportMode] = useState("");
  const [portLoading, setPortLoading] = useState("");
  const [portDischarge, setPortDischarge] = useState("");
  const [priority, setPriority] = useState("");
  const [notes, setNotes] = useState("");
  const [demandType, setDemandType] = useState("");
  const [analyst, setAnalyst] = useState("");
  const [siNumber, setSiNumber] = useState("");
  const [orderDate, setOrderDate] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [suppliers, setSuppliers] = useState<CatalogChoice[]>([]);
  const [products, setProducts] = useState<CatalogChoice[]>([]);
  const [options, setOptions] = useState<OperationalOption[]>([]);
  const [supportsGroup, setSupportsGroup] = useState(false);
  const [items, setItems] = useState<PoItemDraft[]>([blankPoItem()]);
  const [totvsFileName, setTotvsFileName] = useState("");
  const [totvsRows, setTotvsRows] = useState<TotvsPoProductRow[]>([]);
  const [totvsHeader, setTotvsHeader] = useState<{ number: string; importerCnpj: string; supplierCode: string;
    supplierName: string; scNumber: string } | null>(null);
  const [totvsSpreadsheetTotal, setTotvsSpreadsheetTotal] = useState("");
  const [totvsCalculatedTotal, setTotvsCalculatedTotal] = useState("");
  const [totvsCurrency, setTotvsCurrency] = useState("CNY");
  const [totvsImporterMatches, setTotvsImporterMatches] = useState<string[]>([]);
  const [totvsImportHash, setTotvsImportHash] = useState("");
  const [poPreflight, setPoPreflight] = useState<PurchaseOrderPreflight | null>(null);
  const [confirmDuplicateNumber, setConfirmDuplicateNumber] = useState(false);
  const [duplicateNumberJustification, setDuplicateNumberJustification] = useState("");
  const [totvsFileError, setTotvsFileError] = useState("");
  const [totvsParsing, setTotvsParsing] = useState(false);
  const [totvsApplied, setTotvsApplied] = useState(false);
  const [totvsItemEditing, setTotvsItemEditing] = useState<string | null>(null);
  const [newScRequester, setNewScRequester] = useState("");
  const [newScDate, setNewScDate] = useState("");
  const [newScApprovalDate, setNewScApprovalDate] = useState("");
  const [newScCommercialPlanReceivedDate, setNewScCommercialPlanReceivedDate] = useState("");
  const [mrpHint, setMrpHint] = useState("");
  const [draftStorageWarning, setDraftStorageWarning] = useState("");
  const [commonItemFields, setCommonItemFields] = useState<OperationalFieldDraft>(blankPurchaseOrderItemFields);
  const [createdPoId, setCreatedPoId] = useState("");
  const [invoiceDraft, setInvoiceDraft] = useState<ChinaInvoiceDraft | null>(null);
  const [invoiceBytes, setInvoiceBytes] = useState<ArrayBuffer | null>(null);
  const [userName, setUserName] = useState("");
  // Phase B2: the audited invoice of the last download, while it is the file of the current audit decisions.
  const [auditedInvoice, setAuditedInvoice] = useState<InvoicePlatformAuditedFile | null>(null);
  const [productFills, setProductFills] = useState<Record<string, boolean>>({});
  const [invoiceDuplicate, setInvoiceDuplicate] = useState<InvoiceDuplicate | null>(null);
  const [duplicateInvoiceIps, setDuplicateInvoiceIps] = useState<string[]>([]);
  const [ipReferenceOtherImporter, setIpReferenceOtherImporter] = useState(false);
  const [confirmDuplicateInvoice, setConfirmDuplicateInvoice] = useState(false);
  const [shippedChange, setShippedChange] = useState(emptyShippedChange);
  const [invoiceExistingProcess, setInvoiceExistingProcess] = useState<InvoiceExistingProcess | null>(null);
  const [reviewTarget, setReviewTarget] = useState<InvoiceExistingProcess | null>(null);
  const [orphanPoDecisions, setOrphanPoDecisions] = useState<Record<string, "KEEP" | "REMOVE">>({});
  const [invoiceError, setInvoiceError] = useState("");
  const [confirmImporterCnpjMismatch, setConfirmImporterCnpjMismatch] = useState(false);
  const [invoiceLoading, setInvoiceLoading] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const specificItemFields = purchaseOrderSpecificFields(supportsGroup);
  const sharedItemFields = purchaseOrderCommonFields(supportsGroup);

  useEffect(() => {
    if (kind !== "po") { setDraftReady(true); return; }
    try {
      const raw = sessionStorage.getItem(poDraftKey);
      if (raw) {
        const draft = JSON.parse(raw) as Partial<PoDraft>;
        if (Array.isArray(draft.items) && draft.items.length > 0) {
          // Older builds saved the first available importer as if the user had selected it.
          // Clear that stale value only when the rest of the PO draft is still empty.
          setImporter(isLegacyImporterOnlyDraft(draft) ? "" : typeof draft.importer === "string" ? draft.importer : "");
          setPurchaseRequestId(typeof draft.purchaseRequestId === "string" ? draft.purchaseRequestId : "");
          setNumber(typeof draft.number === "string" ? draft.number : "");
          setSupplier(typeof draft.supplier === "string" ? draft.supplier : "");
          setNotes(typeof draft.notes === "string" ? draft.notes : "");
          setDemandType(typeof draft.demandType === "string" ? draft.demandType : "");
          setAnalyst(typeof draft.analyst === "string" ? draft.analyst : "");
          setSiNumber(typeof draft.siNumber === "string" ? draft.siNumber : "");
          setOrderDate(typeof draft.orderDate === "string" ? draft.orderDate : "");
          setItems(draft.items.map((item, index) => ({ ...item,
            draftId: typeof item.draftId === "string" && item.draftId ? item.draftId : `restored:${index}` })));
          setCommonItemFields(draft.commonItemFields ?? blankPurchaseOrderItemFields);
          setCreatedPoId(typeof draft.createdPoId === "string" ? draft.createdPoId : "");
        }
      }
    } catch {
      sessionStorage.removeItem(poDraftKey);
    } finally {
      setDraftReady(true);
    }
  }, [kind]);

  useEffect(() => {
    if (kind !== "po" || !draftReady) return;
    const draft: PoDraft = { importer, number, supplier, notes, demandType, analyst, siNumber, orderDate, items, commonItemFields, purchaseRequestId, createdPoId };
    const compact = { ...draft, items: items.map(item => ({ ...item, operational: blankPurchaseOrderItemFields() })) };
    try {
      setDraftStorageWarning(persistSessionDraft(sessionStorage, poDraftKey, draft, compact, getMessages()));
    } catch {
      setDraftStorageWarning(getMessages().poDraft.failed);
    }
  }, [kind, draftReady, importer, number, supplier, notes, demandType, analyst, siNumber, orderDate, items, commonItemFields, purchaseRequestId, createdPoId]);

  useEffect(() => {
    Promise.all([apiFetch("/auth/me"), apiFetch("/api/v1/importers", { cache: "no-store" }), loadOperationalCatalog()])
      .then(async ([identity, list, operationalCatalog]) => {
        if (!identity.ok || !list.ok) throw new Error(getMessages().newRecord.permissionsFailed);
        const user = await identity.json() as { roles: string[]; user?: { displayName: string | null } };
        const data = await list.json() as { items: InvoiceImporterOption[] };
        const visibleImporters = data.items.filter(item => kind !== "po" || Boolean(item.cnpj));
        setRoles(user.roles);
        setUserName(user.user?.displayName ?? "");
        setOptions(operationalCatalog.items);
        setSupportsGroup(operationalCatalog.purchaseOrderGroup);
        setImporters(visibleImporters.map(item => item.code));
        setImporterCnpjs(Object.fromEntries(visibleImporters.filter(item => item.cnpj)
          .map(item => [item.code, normalizeCnpj(item.cnpj)])));
        setImporterNames(Object.fromEntries(visibleImporters.map(item => [item.code,
          item.shortName?.trim() || operationalCatalog.items.find(option => normalizeLookup(option.entity) === "IMPORTER"
            && option.value === item.code)?.shortName?.trim() || item.code])));
        if (kind === "po") setImporter(current => visibleImporters.some(item => item.code === current) ? current : "");
      })
      .catch(cause => setError(cause instanceof Error ? cause.message : getMessages().common.unexpectedError))
      .finally(() => setLoading(false));
  }, [kind]);

  useEffect(() => {
    if (!reviewInvoiceId) return;
    apiFetch(`/api/v1/processes/${reviewInvoiceId}`, { cache: "no-store" })
      .then(response => readResponse<InvoiceExistingProcess>(response))
      .then(process => { setReviewTarget(process); setImporter(process.importer); setNumber(process.ipNumber); })
      .catch(cause => setError(cause instanceof Error ? cause.message : getMessages().newRecord.reviewOpenFailed));
  }, [reviewInvoiceId]);

  useEffect(() => {
    if (!importer) { setSuppliers([]); setProducts([]); return; }
    let active = true;
    setCatalogLoading(true);
    Promise.all([loadCatalogChoices("suppliers", importer), kind === "po" ? loadCatalogChoices("products", importer) : Promise.resolve([])])
      .then(([supplierItems, productItems]) => {
        if (!active) return;
        setSuppliers(supplierItems);
        setProducts(productItems);
      })
      .catch(cause => {
        if (active) setError(cause instanceof Error ? cause.message : getMessages().newRecord.catalogFailed);
      })
      .finally(() => { if (active) setCatalogLoading(false); });
    return () => { active = false; };
  }, [importer, kind]);

  useEffect(() => {
    if (kind !== "po") { setPurchaseRequests([]); return; }
    const controller = new AbortController();
    loadPurchaseRequests("", controller.signal)
      .then(setPurchaseRequests)
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : getMessages().newRecord.scsFailed); });
    return () => controller.abort();
  }, [kind]);

  const allowed = roles.some(role => (kind === "po" ? poRoles : ipAuditRoles).has(role));
  const canSaveIp = roles.some(role => ipRoles.has(role));
  // The destinations of the audited invoice: the before × after, the POs left without allocation and the summary by PO.
  const invoiceAllocations = auditedInvoice?.model.rows.flatMap(row => row.allocations.map(allocation => ({ row, ...allocation }))) ?? [];
  const invoicePoSummary = invoicePoCodeSummary(auditedInvoice?.model.rows.map(row => ({ poNumber: row.part.poNumber,
    productCode: row.part.productCode, quantity: row.part.quantity, items: row.part.keyItems.map(item => ({ id: item.id,
      orderedQuantity: item.orderedQuantity ?? "0", remainingQuantity: item.remainingQuantity })) })) ?? []);
  const productFillOptions = auditedInvoice ? invoiceAuditProductFills(auditedInvoice) : [];
  const selectedPurchaseRequest = purchaseRequests.find(choice => choice.id === purchaseRequestId);
  const totvsScClassification = totvsHeader && importer
    ? classifyTotvsPurchaseRequest({ importer, scNumber: totvsHeader.scNumber,
      supplierCode: totvsHeader.supplierCode, purchaseRequests })
    : { kind: "none" as const };
  const totvsScPayload = totvsPurchaseRequestPayload({ classification: totvsScClassification,
    selectedPurchaseRequestId: purchaseRequestId, newRequest: { requester: newScRequester, scDate: newScDate,
      approvalDate: newScApprovalDate, commercialPlanReceivedDate: newScCommercialPlanReceivedDate } }, m);
  const totvsSupplierOption = suppliers.find(item => normalizeLookup(item.code) === normalizeLookup(totvsHeader?.supplierCode));
  const totvsSupplierNameDiverges = Boolean(totvsHeader && totvsSupplierOption
    && normalizeLookup(totvsSupplierOption.name) !== normalizeLookup(totvsHeader.supplierName));
  const totvsImporterResolved = totvsImporterResolvedBySheet(totvsHeader?.importerCnpj ?? "", totvsImporterMatches, importer);
  const totvsMissingProducts = !catalogLoading ? totvsRows.filter(row => !products.some(product =>
    normalizeLookup(product.code) === normalizeLookup(row.productCode) && product.status === "ACTIVE")) : [];
  const unitValues = new Set(options.filter(option => option.entity === "unit_of_measure").map(option => normalizeLookup(option.value)));
  const costCenterValues = new Set(options.filter(option => option.entity === "cost_center").map(option => normalizeLookup(option.value)));
  const totvsMissingUnits = options.length ? totvsRows.filter(row => !unitValues.has(normalizeLookup(row.unit))) : [];
  const totvsMissingCostCenters = options.length ? totvsRows.filter(row => !costCenterValues.has(normalizeLookup(row.costCenter))) : [];
  const totvsTotalIssues = totvsRows.filter(row => !row.totalWithinTolerance);
  const selectedScConflictsWithTotvs = Boolean(selectedPurchaseRequest && totvsHeader
    && selectedPurchaseRequest.importer !== importer);
  // O fornecedor da SC prevalece; se diferir do arquivo, a pessoa escolhe (padrão: o da SC).
  const scSupplierDivergence = Boolean(totvsHeader && selectedPurchaseRequest
    && scSupplierDiverges(selectedPurchaseRequest, totvsHeader.supplierCode));
  const supplierFromSc = scSupplierDivergence && scSupplierChoice === "sc";
  const divergentSc = scSupplierDivergence ? selectedPurchaseRequest
    : totvsScClassification.kind === "supplier-mismatch" ? totvsScClassification.request : undefined;
  const totvsImportReady = Boolean(totvsHeader && totvsImporterResolved
    && (supplierFromSc || (totvsSupplierOption && normalizeLookup(supplier) === normalizeLookup(totvsHeader.supplierCode))))
    && !catalogLoading && totvsTotalIssues.length === 0 && totvsMissingProducts.length === 0
    && totvsMissingUnits.length === 0 && totvsMissingCostCenters.length === 0 && !selectedScConflictsWithTotvs
    && (totvsScClassification.kind !== "supplier-mismatch" || Boolean(purchaseRequestId));
  const compactPoItems = totvsApplied || items.length > 50;
  const poPreflightHasCatalogIssues = Boolean(poPreflight && (!poPreflight.importerAcceptsNewPurchaseOrders
    || !poPreflight.supplierFound || poPreflight.missingProducts.length || poPreflight.missingUnits.length
    || poPreflight.missingCostCenters.length));
  const poDuplicateNeedsConfirmation = Boolean(poPreflight?.otherImporterDuplicates.length
    && (!confirmDuplicateNumber || duplicateNumberJustification.trim().length < 3));
  const poNumberBlockMessage = poPreflight ? purchaseOrderNumberBlockMessage(poPreflight, number, m) : null;
  const canManagePoLifecycle = roles.some(role => role === "Master" || role === "Administrador");
  const poReplacePayload: PurchaseOrderReplacePayload | null = totvsHeader && totvsRows.length && totvsImportHash ? {
    header: { number: totvsHeader.number, supplierCode: totvsHeader.supplierCode }, fileName: totvsFileName,
    fileSha256: totvsImportHash, currency: totvsCurrency,
    items: totvsRows.map(row => ({ externalLineReference: row.externalLineReference, productCode: row.productCode,
      description: row.description, orderedQuantity: row.orderedQuantity, unitPrice: row.unitPrice, unit: row.unit,
      costCenter: row.costCenter.trim() || null })),
  } : null;
  const poPreflightBlocksSave = Boolean(poNumberBlockMessage || poPreflightHasCatalogIssues || poDuplicateNeedsConfirmation);
  const allocatedPoIds = new Set(invoiceAllocations.map(allocation => allocation.item.purchaseOrderId));
  const orphanPos = invoiceExistingProcess?.purchaseOrders.filter(order => !allocatedPoIds.has(order.id)) ?? [];
  const canEditSuppliers = roles.some(role => supplierEditorRoles.includes(role));
  const importerCnpjMismatch = Boolean(invoiceDraft && importer
    && (normalizeCnpj(invoiceDraft.importerCnpj).length !== 14
      || normalizeCnpj(importerCnpjs[importer]) !== normalizeCnpj(invoiceDraft.importerCnpj)));
  // The IP conditions of the confirmation, beside the audited invoice of the current decisions (R4).
  const invoiceIpReady = Boolean(auditedInvoice) && Boolean(transportMode) && !ipReferenceOtherImporter
    && !(duplicateInvoiceIps.length > 0 && !confirmDuplicateInvoice)
    && shippedChangeReady(Boolean(invoiceDuplicate?.shipped), shippedChange)
    && !orphanPos.some(order => !orphanPoDecisions[order.id]) && !(importerCnpjMismatch && !confirmImporterCnpjMismatch);

  function updateItem(index: number, change: Partial<PoItemDraft>) {
    setPoPreflight(null);
    setItems(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, ...change } : item));
  }

  function updateProductCode(index: number, productCode: string) {
    const product = products.find(choice => normalizeLookup(choice.code) === normalizeLookup(productCode.trim()));
    const current = items[index];
    updateItem(index, { productCode, description: product
      ? product.latestTotvsDescription?.trim() || product.name : "",
    operational: { ...current.operational, ncm: product?.ncmCode ?? "" } });
  }

  // A carga da planilha MRP sugere a data de recebimento do plano pela SC e, depois, pela PO; falha da consulta não trava a tela.
  async function suggestPlanDate(scNumber: string, poNumber: string): Promise<MrpPlanSuggestion | null> {
    const lookup = await loadMrpPlanLookup(path => apiFetch(path, { cache: "no-store" }), [scNumber], [poNumber]);
    const suggestion = mrpPlanDateFor(lookup, scNumber, [poNumber]);
    if (suggestion) setMrpHint(getMessages().pcm.mrpPlanSuggested(suggestion.fileName, suggestion.source));
    return suggestion;
  }

  async function selectTotvsProductFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setTotvsFileName(file.name); setTotvsRows([]); setTotvsHeader(null); setTotvsSpreadsheetTotal(""); setOrderDate("");
    setTotvsCalculatedTotal(""); setTotvsImporterMatches([]); setTotvsImportHash("");
    setTotvsCurrency("CNY"); setTotvsFileError(""); setTotvsApplied(false); setTotvsParsing(true);
    setNewScRequester(""); setNewScDate(""); setNewScApprovalDate(""); setNewScCommercialPlanReceivedDate(""); setMrpHint("");
    setPoPreflight(null); setConfirmDuplicateNumber(false); setDuplicateNumberJustification("");
    try {
      const result = await parseTotvsPoXlsx(file, m);
      const loadedPurchaseRequests = await loadPurchaseRequests("");
      setPurchaseRequests(loadedPurchaseRequests);
      setTotvsRows(result.rows); setTotvsHeader(result.header);
      setTotvsSpreadsheetTotal(result.spreadsheetTotal); setTotvsCalculatedTotal(result.calculatedTotal);
      setNumber(result.header.number); setSupplier(result.header.supplierCode); setPurchaseRequestId("");
      setOrderDate(result.header.issueDate);
      const cnpjMatches = importers.filter(code => importerCnpjs[code] === result.header.importerCnpj);
      setTotvsImporterMatches(cnpjMatches);
      const resolvedImporter = cnpjMatches.length === 1 ? cnpjMatches[0] : "";
      setImporter(resolvedImporter);
      const classification = classifyTotvsPurchaseRequest({ importer: resolvedImporter,
        scNumber: result.header.scNumber, supplierCode: result.header.supplierCode,
        purchaseRequests: loadedPurchaseRequests });
      if (classification.kind === "match" || classification.kind === "supplier-mismatch") {
        setScSupplierChoice("sc");
        setPurchaseRequestId(classification.request.id);
        setSupplier(classification.request.supplierText ?? result.header.supplierCode);
        setCommonItemFields(current => ({ ...current, ...purchaseRequestOperationalFields(classification.request),
          ...purchaseRequestNecessityFields(classification.request) }));
      } else {
        setCommonItemFields(current => ({ ...current, scNumber: result.header.scNumber }));
      }
      const hasPlanDate = (classification.kind === "match" || classification.kind === "supplier-mismatch")
        && Boolean(classification.request.commercialPlanReceivedDate);
      if (!hasPlanDate) {
        const suggestion = await suggestPlanDate(result.header.scNumber, result.header.number);
        if (suggestion) {
          setNewScCommercialPlanReceivedDate(current => current || suggestion.receivedDate);
          setCommonItemFields(current => current.commercialPlanReceivedDate ? current : { ...current, commercialPlanReceivedDate: suggestion.receivedDate });
        }
      }
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      setTotvsImportHash(Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join(""));
    }
    catch (cause) { setTotvsFileError(cause instanceof Error ? cause.message : m.poPanel.readSheetFailed); }
    finally { setTotvsParsing(false); }
  }

  async function selectChinaInvoice(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = "";
    if (!file) return;
    clearInvoiceCommandKey(sessionStorage);
    setInvoiceError(""); setInvoiceDraft(null); setInvoiceBytes(null); setAuditedInvoice(null); setProductFills({}); setInvoiceDuplicate(null);
    setDuplicateInvoiceIps([]); setConfirmDuplicateInvoice(false); setIpReferenceOtherImporter(false);
    setInvoiceExistingProcess(null); setOrphanPoDecisions({}); setInvoiceLoading(true);
    setInvoiceIpNumber(""); setTransportMode(""); setPortLoading(""); setPortDischarge("");
    try {
      const draft = await parseChinaInvoiceXlsx(file, m);
      if (!draft.ipNumber.trim()) throw new Error(t.ipRefEmpty);
      // A review opened from an IP accepts the invoice whose IP REF is that IP, with or without the IPH prefix.
      if (reviewTarget && invoiceSaveIpNumber(draft.ipNumber, [reviewTarget]).toLocaleUpperCase("en-US")
        !== reviewTarget.ipNumber.trim().toLocaleUpperCase("en-US")) {
        throw new Error(t.ipRefMustBe(reviewTarget.ipNumber));
      }
      setInvoiceDraft(draft);
      setInvoiceBytes(await file.arrayBuffer());
      setNumber(draft.ipNumber.trim());
      setStatus("WAITING SHIPMENT");
      const cnpj = normalizeCnpj(draft.importerCnpj);
      const cnpjMatches = cnpj.length === 14 ? importers.filter(code => importerCnpjs[code] === cnpj) : [];
      const invoiceImporter = reviewTarget?.importer ?? (cnpjMatches.length === 1 ? cnpjMatches[0] : "");
      setImporter(invoiceImporter);
      setConfirmImporterCnpjMismatch(false);
      if (invoiceImporter) setSuppliers(await loadCatalogChoices("suppliers", invoiceImporter));
      const importerWarning = !cnpj || cnpj.length !== 14
        ? t.cnpjNotIdentified
        : cnpjMatches.length > 1 ? t.cnpjMultiple : cnpjMatches.length === 0 ? t.cnpjUnknown : "";
      // A PO cell the reader cannot split is a point of the audit (split by balance or kept without destination), not a block.
      const lineIssues = draft.lines.flatMap(line => line.issues.filter(issue => issue !== line.poCellIssue)
        .map(issue => t.lineIssue(line.sourceRow, issue)));
      if (lineIssues.length || draft.issues.length) { setInvoiceError([...draft.issues, ...lineIssues].join(" ")); return; }
      // Audit only: the IP is not saved, so the duplicate checks and the IP of the system are not loaded.
      if (!canSaveIp) { setInvoiceError(!invoiceImporter ? importerWarning : ""); return; }

      if (invoiceImporter) {
        const { ipNumber: systemIp, duplicate } = await loadInvoiceProcess(invoiceImporter, draft.ipNumber);
        setInvoiceIpNumber(systemIp);
        const preflight = await loadInvoicePreflight(invoiceImporter, draft, systemIp);
        setDuplicateInvoiceIps(preflight.ipNumbers);
        setIpReferenceOtherImporter(preflight.ipReferenceOtherImporter);
        if (reviewInvoiceId && duplicate?.id !== reviewInvoiceId) {
          throw new Error(t.reviewIpNotFound);
        }
        setInvoiceDuplicate(duplicate ?? null);
        const deletedMessage = deletedIpInvoiceBlockMessage(duplicate?.recordStatus, m);
        if (deletedMessage) {
          setInvoiceError(deletedMessage);
          return;
        }
        if (duplicate?.recordStatus === "CANCELLED" || duplicate?.lifecycleStatus === "CLOSED") {
          setInvoiceError(t.ipCancelledOrClosed);
          return;
        }
        const existingProcess = duplicate ? await readResponse<InvoiceExistingProcess>(
          await apiFetch(`/api/v1/processes/${duplicate.id}`, { cache: "no-store" })) : null;
        setInvoiceExistingProcess(existingProcess);
        fillInvoiceProcessFields(draft, existingProcess);
      }
      setInvoiceError(!invoiceImporter ? importerWarning : "");
    } catch (cause) { setInvoiceError(cause instanceof Error ? cause.message : t.invoiceFailed); }
    finally { setInvoiceLoading(false); }
  }

  /** Reads again the IP of the system, its duplicates and its process fields for the importer of the invoice. */
  async function reloadInvoiceProcess(targetImporter = importer): Promise<boolean> {
    if (!invoiceDraft) return false;
    if (!targetImporter) { setInvoiceError(t.selectImporterFirst); return false; }
    setInvoiceLoading(true); setInvoiceError("");
    try {
      const { ipNumber: systemIp, duplicate } = await loadInvoiceProcess(targetImporter, invoiceDraft.ipNumber);
      setInvoiceIpNumber(systemIp);
      if (reviewInvoiceId && duplicate?.id !== reviewInvoiceId) {
        throw new Error(t.reviewIpNotFound);
      }
      setInvoiceDuplicate(duplicate);
      const preflight = await loadInvoicePreflight(targetImporter, invoiceDraft, systemIp);
      setDuplicateInvoiceIps(preflight.ipNumbers);
      setIpReferenceOtherImporter(preflight.ipReferenceOtherImporter);
      setConfirmDuplicateInvoice(false);
      const deletedMessage = deletedIpInvoiceBlockMessage(duplicate?.recordStatus, m);
      if (deletedMessage) {
        setInvoiceError(deletedMessage);
        return false;
      }
      if (duplicate?.recordStatus === "CANCELLED" || duplicate?.lifecycleStatus === "CLOSED") {
        setInvoiceError(t.ipCancelledOrClosed);
        return false;
      }
      const existingProcess = duplicate ? await readResponse<InvoiceExistingProcess>(
        await apiFetch(`/api/v1/processes/${duplicate.id}`, { cache: "no-store" })) : null;
      setInvoiceExistingProcess(existingProcess);
      fillInvoiceProcessFields(invoiceDraft, existingProcess);
      return true;
    } catch (cause) {
      setInvoiceError(cause instanceof Error ? cause.message : t.revalidateFailed);
      return false;
    }
    finally { setInvoiceLoading(false); }
  }

  /**
   * Fills the empty mode and port fields: on a revision with those of the IP, else the ports from the invoice text (phase B1).
   * The analyst's choice is kept when the balances are read again.
   */
  function fillInvoiceProcessFields(draft: ChinaInvoiceDraft, existing: InvoiceExistingProcess | null) {
    const listed = (entity: string) => options.filter(option => option.entity === entity).map(option => option.value);
    // Only values of the lists: an IP saved before phase B1 keeps the invoice text of the ports, which the API refuses.
    const mode = existing?.transportMode && listed("transport_mode").includes(existing.transportMode) ? existing.transportMode : "";
    setTransportMode(current => current || mode);
    setPortLoading(current => current
      || invoiceProcessPort(existing?.portLoading, draft.originText, "loading", listed("port_loading")));
    setPortDischarge(current => current
      || invoiceProcessPort(existing?.portDischarge, draft.destinationText, "discharge", listed("port_discharge")));
  }

  /** A new importer changes which POs exist for the IP: the subsection audits again with them and the IP is read again. */
  function changeImporter(value: string) {
    setImporter(value); setConfirmImporterCnpjMismatch(false); setInvoiceDuplicate(null); setInvoiceError("");
    setAuditedInvoice(null); setProductFills({}); setOrphanPoDecisions({});
    setInvoiceIpNumber(""); setTransportMode(""); setPortLoading(""); setPortDischarge("");
    setDuplicateInvoiceIps([]); setConfirmDuplicateInvoice(false); setIpReferenceOtherImporter(false);
    // Audit only: the subsection reads the POs of the new importer; the IP that would be saved is not loaded.
    if (!canSaveIp) return;
    if (invoiceDraft && value) void reloadInvoiceProcess(value);
  }

  function applyTotvsProducts(mode: "replace" | "append") {
    const imported = totvsRows.map(row => ({
      draftId: globalThis.crypto.randomUUID(),
      externalLineReference: row.externalLineReference,
      productCode: row.productCode,
      description: row.description,
      orderedQuantity: row.orderedQuantity,
      unit: row.unit,
      unitPrice: row.unitPrice,
      currency: totvsCurrency,
      operational: totvsItemOperational(row, products.find(choice => normalizeLookup(choice.code) === normalizeLookup(row.productCode)),
        blankPurchaseOrderItemFields()),
    }));
    const onlyBlankStarter = items.length === 1 && !items[0].externalLineReference && !items[0].productCode
      && !items[0].description && !items[0].orderedQuantity && !items[0].unit && !items[0].unitPrice
      && !items[0].currency && Object.values(items[0].operational).every(value => !value);
    const existing = mode === "append" && !onlyBlankStarter ? items : [];
    if (existing.length + imported.length > 500) {
      setTotvsFileError(t.maxProducts);
      return;
    }
    setItems(mode === "replace" ? imported : [...existing, ...imported]);
    setTotvsApplied(true);
    setTotvsItemEditing(null);
    setPoPreflight(null);
  }

  function selectPurchaseRequest(id: string) {
    setPoPreflight(null);
    setPurchaseRequestId(id);
    setScSupplierChoice("sc");
    const selected = purchaseRequests.find(choice => choice.id === id);
    if (selected?.supplierText) setSupplier(selected.supplierText);
    if (selected) setImporter(selected.importer);
    setCommonItemFields(current => ({ ...current, ...purchaseRequestOperationalFields(selected), ...purchaseRequestNecessityFields(selected),
      ...(!selected && totvsHeader ? { scNumber: totvsHeader.scNumber } : {}) }));
    if (selected && !selected.commercialPlanReceivedDate) {
      void suggestPlanDate(selected.scNumber, number).then(suggestion => {
        if (suggestion) setCommonItemFields(current => current.commercialPlanReceivedDate ? current : { ...current, commercialPlanReceivedDate: suggestion.receivedDate });
      });
    }
  }

  async function createPurchaseOrder(preflight: PurchaseOrderPreflight | null) {
    if (items.length === 0) throw new Error(t.addOneItem);
    if (totvsScPayload.blocker) throw new Error(totvsScPayload.blocker);
    const newPurchaseRequest = totvsScPayload.choice && "newPurchaseRequest" in totvsScPayload.choice
      ? totvsScPayload.choice.newPurchaseRequest : undefined;
    const requestFields = selectedPurchaseRequest ?? newPurchaseRequest;
    const effectiveCommonItemFields = requestFields
      ? { ...commonItemFields, ...purchaseRequestOperationalFields(requestFields) }
      : commonItemFields;
    if (preflight) {
      if (!preflight.importerAcceptsNewPurchaseOrders) {
        throw new Error(t.importerNeedsCnpj);
      }
      const numberBlockMessage = purchaseOrderNumberBlockMessage(preflight, number, m);
      if (numberBlockMessage) throw new Error(numberBlockMessage);
      if (!preflight.supplierFound) throw new Error(t.selectActiveSupplier);
      if (preflight.missingProducts.length) throw new Error(t.productsOutside(preflight.missingProducts.slice(0, 8).join(", ")));
      if (preflight.missingUnits.length) throw new Error(t.unitsOutside(preflight.missingUnits.slice(0, 8).join(", ")));
      if (preflight.missingCostCenters.length) throw new Error(t.costCentersOutside(preflight.missingCostCenters.slice(0, 8).join(", ")));
      if (preflight.otherImporterDuplicates.length && (!confirmDuplicateNumber || duplicateNumberJustification.trim().length < 3)) {
        throw new Error(t.confirmDuplicateNumber);
      }
    }
    if (totvsApplied) {
      if (!totvsHeader || !totvsImporterResolved) {
        throw new Error(t.resolveCnpj);
      }
      if (!supplierFromSc && (!totvsSupplierOption || normalizeLookup(supplier) !== normalizeLookup(totvsHeader.supplierCode))) {
        throw new Error(t.selectSheetSupplier);
      }
      if (totvsTotalIssues.length) throw new Error(t.fixTotals);
      if (totvsMissingProducts.length) throw new Error(t.fixProducts);
      if (totvsMissingUnits.length) throw new Error(t.fixUnits);
      if (totvsMissingCostCenters.length) throw new Error(t.fixCostCenters);
      if (selectedScConflictsWithTotvs) throw new Error(t.scConflict);
    }
    for (const [index, item] of items.entries()) {
      if (!item.productCode) throw new Error(t.selectItemProduct(index + 1));
      if (Boolean(item.unitPrice.trim()) !== Boolean(item.currency)) {
        throw new Error(t.priceAndCurrency(index + 1));
      }
    }

    const completeItems = items.map(item => ({
      base: { externalLineReference: item.externalLineReference || null,
        productCode: item.productCode, description: item.description,
        orderedQuantity: item.orderedQuantity.replace(",", "."), unit: item.unit,
        unitPrice: item.unitPrice ? item.unitPrice.replace(",", ".") : null,
        currency: item.currency ? item.currency.toUpperCase() : null, reason: automaticAuditReason },
      fields: {
        ...purchaseOrderItemFieldsPayload(item.operational, false, specificItemFields),
        ...purchaseOrderItemFieldsPayload(effectiveCommonItemFields, false, sharedItemFields),
      },
    }));
    const completePayload = JSON.stringify({ header: { importer, number,
      purchaseRequestId: purchaseRequestId || null, ...(newPurchaseRequest ? { newPurchaseRequest } : {}),
      supplierText: supplier || null,
      ...(preflight ? { sourceFile: totvsApplied && totvsFileName && totvsImportHash
        ? { fileName: totvsFileName, fileSha256: totvsImportHash } : null } : {}),
      ...(preflight ? { confirmDuplicateNumber, duplicateNumberJustification: duplicateNumberJustification.trim() || undefined } : {}),
      orderDate: orderDate || null, notes, demandType: demandType || null, analyst: analyst || null, siNumber: siNumber || null,
      reason: automaticAuditReason }, items: completeItems });
    if (totvsApplied && scSupplierChoice === "file" && scSupplierDivergence && selectedPurchaseRequest && totvsHeader) {
      // A PO herda o fornecedor da SC: para usar o do arquivo, a SC é atualizada antes (com histórico e motivo).
      const response = await apiFetch(`/api/v1/purchase-requests/${selectedPurchaseRequest.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "X-Record-Version": selectedPurchaseRequest.version },
        body: JSON.stringify(scSupplierUpdateBody(selectedPurchaseRequest, totvsHeader.supplierCode, t.scSupplierUpdateReason)),
      });
      const updated = await readApiJson<PurchaseRequestChoice>(response);
      setPurchaseRequests(current => current.map(choice => choice.id === updated.id ? { ...choice, ...updated } : choice));
    }
    let previousCommand: { payload: string; key: string } | null = null;
    try { previousCommand = JSON.parse(sessionStorage.getItem(poCommandKey) ?? "null"); } catch { /* Recria a chave. */ }
    const commandKey = previousCommand?.payload === completePayload && previousCommand.key
      ? previousCommand.key : crypto.randomUUID();
    sessionStorage.setItem(poCommandKey, JSON.stringify({ payload: completePayload, key: commandKey }));
    const complete = await apiFetch("/api/v1/purchase-orders/complete", {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": commandKey },
      body: completePayload,
    });
    const completeError = complete.status === 404
      ? await complete.clone().json().catch(() => null) as unknown : null;
    const routeMissing = isMissingApiRoute(complete.status, completeError);
    if (!routeMissing) {
      const created = await readResponse<{ id: string; itemIds: string[]; purchaseRequestId: string | null }>(complete);
      setCreatedPoId(created.id);
      const followup = await readResponse<{ number: string; importer: string;
        items: ({ id: string } & Record<string, unknown>)[] }>(
        await apiFetch(`/api/v1/purchase-orders/${created.id}/followup`, { cache: "no-store" }));
      const savedHeader = await readResponse<{ supplierText: string | null; orderDate: string | null; notes: string;
        demandType: string | null; analyst: string | null; siNumber: string | null; purchaseRequestId: string | null }>(
        await apiFetch(`/api/v1/purchase-orders/${created.id}/operational`, { cache: "no-store" }));
      if (!Array.isArray(created.itemIds) || created.itemIds.length !== completeItems.length ||
          !Array.isArray(followup.items) || followup.number !== number.trim() ||
          followup.importer !== importer.trim() || savedHeader.supplierText !== (supplier.trim() || null) ||
          !savedHeader.orderDate || (orderDate && savedHeader.orderDate !== orderDate) || savedHeader.notes !== notes.trim() ||
          savedHeader.demandType !== (demandType || null) ||
          savedHeader.analyst !== (analyst || null) || savedHeader.siNumber !== (siNumber.trim() || null) ||
          savedHeader.purchaseRequestId !== (created.purchaseRequestId ?? null) ||
          completeItems.some((item, index) => {
            const saved = followup.items.find(row => row.id === created.itemIds[index]);
            return !saved || saved.lineNumber !== index + 1 ||
              saved.productCode !== item.base.productCode.trim() ||
              saved.description !== item.base.description.trim() || saved.unit !== item.base.unit.trim() ||
              (saved.externalLineReference ?? null) !== (item.base.externalLineReference?.trim() || null) ||
              Number(saved.orderedQuantity) !== Number(item.base.orderedQuantity) ||
              (saved.unitPrice === null ? null : Number(saved.unitPrice)) !==
                (item.base.unitPrice === null ? null : Number(item.base.unitPrice)) ||
              (saved.currencyCode ?? null) !== item.base.currency ||
              Object.entries(item.fields).some(([key, value]) => String(saved[key] ?? "") !== String(value ?? ""));
          })) {
        throw new Error(t.createdNotConfirmed);
      }
      setDraftReady(false);
      sessionStorage.removeItem(poDraftKey);
      sessionStorage.removeItem(poCommandKey);
      router.push(`/purchase-orders/${created.id}`);
      return;
    }

    if (newPurchaseRequest) {
      throw new Error(t.noScWithPo);
    }

    const header = await readResponse<{ id: string }>(await apiFetch("/api/v1/purchase-orders", {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ importer, number, supplierText: supplier || null,
        orderDate: orderDate || null, notes, demandType: demandType || null, analyst: analyst || null, siNumber: siNumber || null,
        purchaseRequestId: purchaseRequestId || null,
        ...(preflight ? { confirmDuplicateNumber, duplicateNumberJustification: duplicateNumberJustification.trim() || undefined } : {}),
        reason: automaticAuditReason }),
    }));
    setCreatedPoId(header.id);

    let saveStep = t.stepItems;
    let itemNumber = 0;
    const expectedItems = new Map<string, Record<string, string | number | null>>();
    try {
      for (const [index, item] of items.entries()) {
        itemNumber = index + 1;
        saveStep = t.stepItem(itemNumber);
        const createdItem = await readResponse<{ id: string }>(await apiFetch(`/api/v1/purchase-orders/${header.id}/items`, {
          method: "POST",
          headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
          body: JSON.stringify({ externalLineReference: item.externalLineReference || null,
            productCode: item.productCode, description: item.description,
            orderedQuantity: item.orderedQuantity.replace(",", "."), unit: item.unit,
            unitPrice: item.unitPrice ? item.unitPrice.replace(",", ".") : null,
            currency: item.currency ? item.currency.toUpperCase() : null, reason: automaticAuditReason }),
        }));

        const fields = {
          ...purchaseOrderItemFieldsPayload(item.operational, false, specificItemFields),
          ...purchaseOrderItemFieldsPayload(effectiveCommonItemFields, false, sharedItemFields),
        };
        expectedItems.set(createdItem.id, fields);
        if (Object.keys(fields).length > 0) {
          saveStep = t.stepItemFields(itemNumber);
          const operationalPo = await readResponse<{ version: string }>(
            await apiFetch(`/api/v1/purchase-orders/${header.id}/operational`, { cache: "no-store" }));
          await readResponse(await apiFetch(`/api/v1/purchase-orders/${header.id}/items/${createdItem.id}/followup`, {
            method: "PATCH",
            headers: { "content-type": "application/json", "X-Record-Version": operationalPo.version },
            body: JSON.stringify({ fields, reason: automaticAuditReason }),
          }));
        }
      }
      saveStep = t.stepCheck;
      const followup = await readResponse<{ items: ({ id: string } & Record<string, unknown>)[] }>(
        await apiFetch(`/api/v1/purchase-orders/${header.id}/followup`, { cache: "no-store" }));
      if (!Array.isArray(followup.items)) throw new Error(t.noItemsForCheck);
      const savedItems = new Map(followup.items.map(item => [item.id, item]));
      if ([...expectedItems].some(([id, fields]) => {
        const saved = savedItems.get(id);
        return !saved || Object.entries(fields).some(([key, value]) =>
          String(saved[key] ?? "") !== String(value ?? ""));
      })) throw new Error(t.itemsNotReread);
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : m.common.unexpectedError;
      setError(t.partialFailure(saveStep, detail));
      return;
    }
    setDraftReady(false);
    sessionStorage.removeItem(poDraftKey);
    sessionStorage.removeItem(poCommandKey);
    router.push(`/purchase-orders/${header.id}`);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (kind === "ip" && (!canSaveIp || !reportIpFormValidity(event.currentTarget))) return;
    setSaving(true);
    setError("");
    try {
      if (kind === "po") {
        const preflight = await loadPurchaseOrderPreflight({ importer, number: number.trim(), supplierCode: supplier.trim(),
          productCodes: [...new Set(items.map(item => item.productCode.trim()).filter(Boolean))],
          units: [...new Set(items.map(item => item.unit.trim()).filter(Boolean))],
          costCenters: [...new Set(items.map(item => item.operational.costCenter?.trim() ?? "").filter(Boolean))] });
        setPoPreflight(preflight);
        await createPurchaseOrder(preflight);
        return;
      }
      if (invoiceDraft) {
        const preflight = await loadInvoicePreflight(importer, invoiceDraft, invoiceIpNumber);
        const currentDuplicateIps = preflight.ipNumbers;
        setIpReferenceOtherImporter(preflight.ipReferenceOtherImporter);
        if (preflight.ipReferenceOtherImporter) {
          throw new Error(t.ipRefOtherImporter);
        }
        if (JSON.stringify([...currentDuplicateIps].sort()) !== JSON.stringify([...duplicateInvoiceIps].sort())) {
          setDuplicateInvoiceIps(currentDuplicateIps);
          setConfirmDuplicateInvoice(false);
          throw new Error(t.duplicateListChanged);
        }
        if (currentDuplicateIps.length && !confirmDuplicateInvoice) {
          throw new Error(t.confirmDuplicateInvoiceFirst);
        }
        const invoiceIpShipped = Boolean(invoiceDuplicate?.shipped);
        if (!shippedChangeReady(invoiceIpShipped, shippedChange)) {
          throw new Error(t.ipShippedConfirm);
        }
        if (!auditedInvoice) throw new Error(t.auditBeforeConfirm);
        if (orphanPos.some(order => !orphanPoDecisions[order.id]) || (importerCnpjMismatch && !confirmImporterCnpjMismatch)) {
          throw new Error(t.ipChecksPending);
        }
        // Phase B2: the lines, totals and destinations of the audited invoice the analyst downloaded, with the audit.
        const saved = invoiceAuditSavePayload({ lines: invoiceDraft.lines, countryOfOrigin: invoiceDraft.countryOfOrigin,
          invoiceLabel: invoiceDraft.invoiceNumber || invoiceDraft.fileName, audited: auditedInvoice,
          fills: productFillOptions.filter(fill => productFills[fill.productCode]) });
        const payload = {
          confirmDuplicateInvoice: currentDuplicateIps.length > 0 && confirmDuplicateInvoice,
          ...(invoiceIpShipped ? { confirmShippedChange: true, shippedChangeReason: shippedChange.reason.trim() } : {}),
          orphanPoDecisions: orphanPos.map(order => ({ purchaseOrderId: order.id, action: orphanPoDecisions[order.id] })),
          process: { importer, supplierText: invoiceDraft.exporterText,
            ipNumber: invoiceIpNumber || invoiceDraft.ipNumber.trim(), logisticsStatus: null,
            transportMode, portLoading: portLoading || null, portDischarge: portDischarge || null,
            priority: priority || null, notes, reason: automaticAuditReason },
          invoice: { fileName: invoiceDraft.fileName, number: invoiceDraft.invoiceNumber,
            issueDate: /^\d{4}-\d{2}-\d{2}$/u.test(invoiceDraft.invoiceDate) ? invoiceDraft.invoiceDate : null,
            amount: saved.amount, currency: "CNY", metadata: {
              fileSha256: invoiceDraft.fileSha256,
              invoiceDateText: invoiceDraft.invoiceDate, ipNumberFromInvoice: invoiceDraft.ipNumber,
              importerCnpj: invoiceDraft.importerCnpj,
              confirmImporterCnpjMismatch,
              importerText: invoiceDraft.importerText, exporterText: invoiceDraft.exporterText,
              headerPoNumber: invoiceDraft.headerPoNumber, originText: invoiceDraft.originText,
              destinationText: invoiceDraft.destinationText, incoterm: invoiceDraft.incoterm,
              countryOfOrigin: saved.countryOfOrigin, countryOfAcquisition: invoiceDraft.countryOfAcquisition,
              countryOfPrecedence: invoiceDraft.countryOfPrecedence, paymentTerms: invoiceDraft.paymentTerms,
              totalQuantity: saved.totalQuantity, totalNetWeightKg: saved.totalNetWeightKg,
              totalGrossWeightKg: saved.totalGrossWeightKg, lines: saved.lines, assignments: saved.assignments,
              lineDecisions: saved.lineDecisions, audit: saved.audit, catalogUpdates: saved.catalogUpdates,
            } },
          allocations: saved.allocations,
        };
        const result = await readResponse<{ id: string; revision?: boolean }>(await apiFetch("/api/v1/processes/import-invoice", {
          method: "POST", headers: { "content-type": "application/json", "Idempotency-Key": invoiceCommandKey(sessionStorage, payload),
            ...(invoiceDuplicate ? { "X-Record-Version": invoiceDuplicate.version } : {}) },
          body: JSON.stringify(payload),
        }));
        clearInvoiceCommandKey(sessionStorage);
        router.push(`/processes/${result.id}`);
        return;
      }
      const response = await apiFetch("/api/v1/processes", {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ importer, supplierText: supplier || null, ipNumber: number, logisticsStatus: status || null,
          priority: priority || null, notes, reason: automaticAuditReason }),
      });
      const result = await readResponse<{ id: string }>(response);
      router.push(`/processes/${result.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : m.common.unexpectedError);
    } finally {
      setSaving(false);
    }
  }

  return <main className="shell">
    <PageHeader back={{ href: returnHref ?? (kind === "po" ? "/" : "/processes"), label: t.back }} eyebrow={t.eyebrow}
      title={kind === "po" ? t.titlePo : t.titleIp}>
      <p>{kind === "po" ? t.introPo : t.introIp}</p>
    </PageHeader>
    {loading && <p role="status">{t.loading}</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {!loading && !allowed && <p className="notice warning">{kind === "po" ? t.notAllowedPo : t.notAllowedIp}</p>}
    {!loading && allowed && <form className="stack-form" onSubmit={submit}>
      {kind === "po" ? <>
        <section className="card po-entry-section">
          <h2>{t.orderData}</h2>
          <p className="muted">{t.orderHelp}</p>
          <div className="operational-fields po-header-fields">
            <PurchaseRequestSelect importer={importer} value={purchaseRequestId} choices={purchaseRequests} onChange={selectPurchaseRequest} />
            <label>{m.poPanel.importer}<SearchableSelect ariaLabel={m.poPanel.importer} required disabled={Boolean(purchaseRequestId || invoiceDraft)}
              value={importer} onChange={value => {
              setPoPreflight(null); setConfirmDuplicateNumber(false); setDuplicateNumberJustification("");
              setImporter(value); selectPurchaseRequest("");
              if (totvsHeader && !totvsHeader.importerCnpj) {
                const classification = classifyTotvsPurchaseRequest({ importer: value, scNumber: totvsHeader.scNumber,
                  supplierCode: totvsHeader.supplierCode, purchaseRequests });
                if (classification.kind === "match" || classification.kind === "supplier-mismatch") selectPurchaseRequest(classification.request.id);
              }
            }} options={(totvsHeader && totvsImporterMatches.length > 1 ? totvsImporterMatches : importers)
              .map(value => ({ value, label: t.importerOption(importerNames[value] ?? value, importerCnpjs[value] ?? "") }))} />
              {purchaseRequestId ? <small className="po-field-hint">{t.importerFromSc}</small> : null}</label>
            <label>{m.poPanel.totvsNumber}<input required maxLength={80} value={number} onChange={event => {
              setPoPreflight(null); setConfirmDuplicateNumber(false); setDuplicateNumberJustification(""); setNumber(event.target.value);
            }} /></label>
            <label>{m.poPanel.supplier}<SearchableSelect ariaLabel={m.poPanel.supplier} required disabled={Boolean(purchaseRequestId)} value={supplier}
              onChange={value => { setPoPreflight(null); setSupplier(value); }} options={suppliers.map(item => ({ value: item.code, label: `${item.code} · ${item.name}` }))} />
              {purchaseRequestId ? <small className="po-field-hint">{m.poPanel.fromSc}</small> : null}</label>
            <label>{m.poPanel.poDate}<DateField value={orderDate} onChange={iso => setOrderDate(iso)} />
              <small className="po-field-hint">{t.poDateHint}</small></label>
          </div>
          <label>{fieldLabel(m, { key: "demandType" })}<OperationalOptionSelect entity="demand_type" value={demandType} values={options}
            onChange={setDemandType} /><small className="po-field-hint">{m.poPanel.demandTypeHint}</small></label>
          <label>{fieldLabel(m, { key: "analyst" })}<OperationalOptionSelect entity="analyst" value={analyst} values={options}
            onChange={setAnalyst} /></label>
          <label>{fieldLabel(m, { key: "siNumber" })}<input maxLength={120} value={siNumber}
            onChange={event => setSiNumber(event.target.value)} /></label>
          <label>{t.orderNotes}<textarea maxLength={4000} value={notes} onChange={event => setNotes(event.target.value)} /></label>
          <h3>{t.sharedAll}</h3>
          <OperationalFieldsEditor fields={sharedItemFields} values={commonItemFields}
            options={options} setValues={setCommonItemFields} />
        </section>

        <section className="card po-entry-section">
          <div className="po-entry-heading">
            <div><h2>{t.productsTitle}</h2><p className="muted">{t.productsHelp}</p></div>
            <button className="button secondary" type="button" onClick={() => setItems(current => [...current, blankPoItem()])}>{t.addProduct}</button>
          </div>
          <div className="totvs-po-import">
            <div><h3>{t.importTitle}</h3>
              <p className="muted">{t.importHelp}</p>
            </div>
            <label>{m.poPanel.excelFile}<input className="file-upload-input" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={totvsParsing || saving || Boolean(createdPoId)} onChange={event => void selectTotvsProductFile(event)} /></label>
            {totvsParsing && <p role="status">{t.readingSheet}</p>}
            {totvsFileError && <p className="notice error" role="alert">{totvsFileError}</p>}
            {draftStorageWarning && <p className="notice warning" role="status">{draftStorageWarning}</p>}
            {totvsRows.length > 0 && !totvsFileError && <>
              <div className="notice" role="status">
                <p>{t.validProducts(totvsFileName, totvsRows.length)}</p>
                <p>{t.sheetSummary(totvsHeader?.number || "—", totvsHeader?.importerCnpj || "—", importer || t.selectMatch)}</p>
                {totvsImporterMatches.length === 0 && <p role="alert">{totvsHeader?.importerCnpj ? t.cnpjNoImporter : t.cnpjAbsent}</p>}
                {totvsImporterMatches.length > 1 && <p role="alert">{t.cnpjMultipleAbove}</p>}
                {totvsHeader && <p>{t.sheetSupplier(totvsHeader.supplierCode, totvsHeader.supplierName)}
                  {totvsSupplierOption ? t.catalogSupplier(totvsSupplierOption.name) : importer ? t.supplierNotInCatalog : ""}</p>}
                {totvsHeader && supplier && !scSupplierDivergence && normalizeLookup(supplier) !== normalizeLookup(totvsHeader.supplierCode)
                  && <p role="alert">{t.selectSupplierCode(totvsHeader.supplierCode)}</p>}
                {totvsSupplierNameDiverges && <p>{t.checkCompanyName}</p>}
                {totvsHeader?.scNumber && <p>{t.scNumberLine(totvsHeader.scNumber)}
                  {totvsScClassification.kind === "match"
                    ? purchaseRequestId === totvsScClassification.request.id ? t.scLinkedAuto : t.scFoundUnlinked
                    : totvsScClassification.kind === "missing" ? t.scMissing : ""}</p>}
                {divergentSc && totvsHeader && <div className="notice warning" role="status">
                  <p>{t.scSupplierDiverges(divergentSc.scNumber, divergentSc.supplierText ?? m.scLink.supplierNotInformed, totvsHeader.supplierCode)}</p>
                  {scSupplierDivergence && <label>{t.scSupplierChoice}<SearchableSelect ariaLabel={t.scSupplierChoice} value={scSupplierChoice}
                    onChange={value => {
                      const choice: ScSupplierChoice = value === "file" ? "file" : "sc";
                      setPoPreflight(null); setScSupplierChoice(choice);
                      setSupplier(poSupplierFor(choice, selectedPurchaseRequest, totvsHeader.supplierCode));
                    }}
                    options={[{ value: "sc", label: t.scSupplierUseSc(divergentSc.supplierText ?? m.scLink.supplierNotInformed) },
                      { value: "file", label: t.scSupplierUseFile(totvsHeader.supplierCode) }]} /></label>}
                </div>}
                {totvsScClassification.kind === "missing" && !purchaseRequestId && totvsImporterResolved && <div className="notice totvs-sc-create">
                  <h3>{t.createScTitle(totvsScClassification.scNumber)}</h3>
                  <p>{t.createScHelp}</p>
                  <div className="operational-fields">
                    <label>{m.poPanel.importer}<input readOnly aria-readonly="true" value={importer} /></label>
                    <label>{m.fields.scNumber}<input readOnly aria-readonly="true" value={totvsScClassification.scNumber} /></label>
                    <label>{m.poPanel.supplier}<input readOnly aria-readonly="true" value={totvsHeader?.supplierCode ?? ""} /></label>
                    <label>{m.fields.requester}<OperationalOptionSelect required entity="requester" value={newScRequester} values={options}
                      onChange={setNewScRequester} /></label>
                    <label>{m.fields.scDate}<DateField value={newScDate} onChange={iso => setNewScDate(iso)} /></label>
                    <label>{t.approvalDate}<DateField value={newScApprovalDate}
                      onChange={iso => setNewScApprovalDate(iso)} /></label>
                    <label>{t.commercialPlan}<DateField value={newScCommercialPlanReceivedDate}
                      onChange={iso => setNewScCommercialPlanReceivedDate(iso)} /></label>
                  </div>
                </div>}
                {mrpHint && <p className="muted" role="status">{mrpHint}</p>}
                {selectedScConflictsWithTotvs && <p role="alert">{t.selectedScConflict}</p>}
                <p>{t.totals(totvsCurrency, formatNumber(totvsSpreadsheetTotal), formatNumber(totvsCalculatedTotal))}</p>
                <label>{t.poCurrency}<OperationalOptionSelect entity="currency" value={totvsCurrency} values={options}
                  onChange={setTotvsCurrency} required /></label>
              </div>
              <details className="totvs-import-details">
                <summary>{t.checkMapped(totvsRows.length)}</summary>
                <div className="totvs-import-table-wrap"><table className="totvs-import-table">
                  <thead><tr><th>{m.poPanel.item}</th><th>{m.poPanel.product}</th><th>{t.totvsDescription}</th><th>{t.quantity}</th><th>{t.unitShort}</th><th>{t.priceIn(totvsCurrency)}</th><th>{t.sheetTotal}</th><th>{t.reference}</th><th>{t.costCenterShort}</th><th>{t.pending}</th></tr></thead>
                  <tbody>{totvsRows.map(row => {
                    const product = products.find(choice => normalizeLookup(choice.code) === normalizeLookup(row.productCode));
                    const reference = productPriceReferenceForCurrency(product?.referencePrices, totvsCurrency);
                    const estimate = Number(row.unitPrice) === 0 ? estimatedProductTotal(row.orderedQuantity, reference) : null;
                    const catalogDescription = product?.latestTotvsDescription?.trim() || product?.name;
                    const pending = [
                      !row.totalWithinTolerance ? t.pendingTotal : "",
                      totvsMissingProducts.includes(row) ? t.pendingProduct : "",
                      totvsMissingUnits.includes(row) ? t.pendingUnit : "",
                      totvsMissingCostCenters.includes(row) ? t.pendingCostCenter : "",
                      catalogDescription && normalizeLookup(catalogDescription) !== normalizeLookup(row.description)
                        ? t.pendingDescription : "",
                      Number(row.unitPrice) === 0 && !reference ? m.poPanel.noRealPrice : "",
                    ].filter(Boolean).join(" ");
                    return <tr key={row.sourceRow}>
                    <td>{row.externalLineReference}</td><td>{row.productCode}</td><td>{row.description}</td>
                    <td>{formatNumber(row.orderedQuantity)}</td><td>{row.unit}</td><td>{formatNumber(row.unitPrice)} {totvsCurrency}</td>
                    <td>{formatNumber(row.spreadsheetLineTotal)} {totvsCurrency}</td>
                    <td>{Number(row.unitPrice) === 0 ? reference
                      ? <>{m.poPanel.referencePrice(formatNumber(reference.unitPrice), reference.currency, reference.purchaseOrderNumber, formatDate(reference.observedAt))}
                        {estimate !== null && m.poPanel.estimated(formatNumber(estimate), reference.currency)}</>
                      : t.noRealPriceShort : "—"}</td>
                    <td>{row.costCenter}</td><td>{pending || "—"}</td>
                    </tr>;
                  })}</tbody>
                </table></div>
              </details>
              <div className="totvs-import-actions">
                <button className="button" type="button" disabled={!totvsImportReady || totvsApplied || saving || Boolean(createdPoId)}
                  onClick={() => applyTotvsProducts("replace")}>{t.replaceItems}</button>
                <button className="button secondary" type="button" disabled={!totvsImportReady || totvsApplied || saving || Boolean(createdPoId)}
                  onClick={() => applyTotvsProducts("append")}>{t.appendItems}</button>
              </div>
              {totvsApplied && <p className="muted" role="status">{t.appliedNotice}</p>}
              {totvsApplied && !totvsImportReady && <p className="notice warning" role="status">{t.resolvePending}</p>}
            </>}
          </div>
          {catalogLoading && <p role="status">{t.loadingCatalog}</p>}
          {compactPoItems && <div className="totvs-import-table-wrap"><table className="totvs-import-table">
            <thead><tr><th>{m.poPanel.item}</th><th>{m.poPanel.product}</th><th>{m.poPanel.description}</th><th>{t.quantity}</th><th>{t.price}</th><th>{m.poPanel.totalValue}</th><th>{m.poPanel.action}</th></tr></thead>
            <tbody>{items.map((item, index) => <tr key={item.draftId}>
              <td>{item.externalLineReference || index + 1}</td><td>{item.productCode || "—"}</td><td>{item.description || "—"}</td>
              <td>{formatNumber(item.orderedQuantity)} {item.unit}</td><td>{formatNumber(item.unitPrice)} {item.currency}</td>
              <td>{formatNumber(String(Number(item.orderedQuantity.replace(",", ".")) * Number(item.unitPrice.replace(",", "."))))} {item.currency}</td>
              <td><button className="button secondary" type="button" onClick={() => setTotvsItemEditing(item.draftId)}>{m.poPanel.edit}</button></td>
            </tr>)}</tbody>
          </table></div>}
          {items.map((item, index) => {
            if (compactPoItems && item.draftId !== totvsItemEditing) return null;
            const product = products.find(choice => normalizeLookup(choice.code) === normalizeLookup(item.productCode));
            const reference = productPriceReferenceForCurrency(product?.referencePrices, item.currency);
            const estimate = estimatedProductTotal(item.orderedQuantity, reference);
            return <article className="po-entry-item" key={item.draftId}>
            <div className="po-entry-heading">
              <h3>{t.productNumber(index + 1)}</h3>
              {compactPoItems && <button className="button secondary" type="button" onClick={() => setTotvsItemEditing(null)}>{t.closeEdit}</button>}
              {items.length > 1 && <button className="button secondary" type="button"
                onClick={() => setItems(current => current.filter((_, itemIndex) => itemIndex !== index))}>{t.remove}</button>}
            </div>
            <div className="operational-fields">
              <label>{m.poPanel.totvsLine}<input maxLength={80} value={item.externalLineReference}
                onChange={event => updateItem(index, { externalLineReference: event.target.value })} /></label>
              <label>{m.poPanel.product}<CatalogProductSelect required value={item.productCode} fallbackName={item.description} products={products}
                onChange={product => updateProductCode(index, product?.code ?? "")} /></label>
              <label>{m.poPanel.productCode}<input value={item.productCode} onChange={event => updateProductCode(index, event.target.value)} /></label>
              <label>{m.poPanel.description}<input value={item.description} onChange={event => updateItem(index, { description: event.target.value })}
                placeholder={t.descriptionPlaceholder} /></label>
              <label>{m.poPanel.orderedQuantity}<input required inputMode="decimal" value={item.orderedQuantity}
                onChange={event => updateItem(index, { orderedQuantity: event.target.value })} placeholder={t.quantityPlaceholder} /></label>
              <label>{m.poPanel.unit}<OperationalOptionSelect required entity="unit_of_measure" value={item.unit} values={options}
                onChange={unit => updateItem(index, { unit })} /></label>
              <label>{m.poPanel.unitPrice}<input inputMode="decimal" value={item.unitPrice}
                onChange={event => updateItem(index, { unitPrice: event.target.value })} /></label>
              <label>{m.poPanel.priceCurrency}<OperationalOptionSelect entity="currency" value={item.currency} values={options}
                onChange={currency => updateItem(index, { currency })} /></label>
            </div>
            {reference && <p className="muted">{m.poPanel.referencePrice(formatNumber(reference.unitPrice), reference.currency,
              reference.purchaseOrderNumber, formatDate(reference.observedAt))}
              {estimate !== null && m.poPanel.estimated(formatNumber(estimate), reference.currency)}</p>}
            <h4>{t.productPlanning}</h4>
            <OperationalFieldsEditor fields={specificItemFields} values={item.operational} options={options}
              setValues={operational => updateItem(index, { operational })} />
            <PurchaseOrderCalculatedFields quantity={item.orderedQuantity} unitPrice={item.unitPrice} currency={item.currency} />
          </article>;
          })}
        </section>

        <section className="card po-entry-section">
          <h2>{t.confirmation}</h2>
          {createdPoId && <p className="notice error">{t.alreadyCreated}<Link className="text-link" href={`/purchase-orders/${createdPoId}`}>{t.openCreated}</Link>.</p>}
          {poNumberBlockMessage && <p className="notice error" role="alert">{poNumberBlockMessage}</p>}
          {poPreflight?.sameImporterDeletedPurchaseOrder && <DeletedPurchaseOrderActions
            purchaseOrder={poPreflight.sameImporterDeletedPurchaseOrder} canManageLifecycle={canManagePoLifecycle}
            replacePayload={poReplacePayload} purchaseRequest={totvsScPayload.choice}
            purchaseRequestBlocker={totvsScPayload.blocker} />}
          {poPreflight && (!poPreflight.importerAcceptsNewPurchaseOrders || !poPreflight.supplierFound
            || poPreflight.missingProducts.length > 0 || poPreflight.missingUnits.length > 0 || poPreflight.missingCostCenters.length > 0)
            && <p className="notice error" role="alert">{t.preflightIssues}</p>}
          {poPreflight && poPreflight.otherImporterDuplicates.length > 0 && <div className="notice warning">
            <p>{t.numberExists(number, poPreflight.otherImporterDuplicates.join(", "))}</p>
            <label><input type="checkbox" checked={confirmDuplicateNumber}
              onChange={event => setConfirmDuplicateNumber(event.target.checked)} />{t.confirmSameNumber}</label>
            <label>{t.justification}<input required minLength={3} maxLength={1000} value={duplicateNumberJustification}
              onChange={event => setDuplicateNumberJustification(event.target.value)} /></label>
          </div>}
          <button className="button" disabled={saving || !importer || Boolean(createdPoId)
            || (totvsApplied && !totvsImportReady) || poPreflightBlocksSave
            || totvsScPayload.blocker !== null}>
            {saving ? t.savingPo : t.savePo}
          </button>
        </section>
      </> : <section className="card ip-entry-section">
        <div className="totvs-po-import">
          <h2>{reviewInvoiceId ? t.reviewInvoice : t.importInvoice}</h2>
          <p className="muted">{t.invoiceHelp}</p>
          <label>{t.invoiceFile}<input className="file-upload-input" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={invoiceLoading || saving || Boolean(reviewInvoiceId && !reviewTarget)} onChange={event => void selectChinaInvoice(event)} /></label>
          {invoiceLoading && <p role="status">{t.readingInvoice}</p>}
          {invoiceDraft && <>
            <p className="notice invoice-summary" role="status">{t.invoiceSummary(invoiceDraft.fileName, invoiceDraft.lines.length,
              invoiceDraft.lines.reduce((total, line) => total + line.poAssignments.length, 0), formatNumber(invoiceDraft.totalQuantity), formatNumber(invoiceDraft.totalAmount))}</p>
              <p className="muted invoice-importer">{t.invoiceImporter(invoiceDraft.importerCnpj || t.notIdentified, importer || t.noMatch)}</p>
            {!canSaveIp && <p className="notice">{t.auditOnly}</p>}
            {!canSaveIp && importerCnpjMismatch && <p className="notice warning" role="alert">
              {t.cnpjMismatch(invoiceDraft.importerCnpj || t.notIdentified, importer, importerCnpjs[importer] || t.notRegistered)}</p>}
            {invoiceBytes && importer && <InvoicePlatformAudit key={`${invoiceDraft.fileSha256}|${importer}`} draft={invoiceDraft}
              bytes={invoiceBytes} importer={importer} user={userName} canConfirm={canSaveIp} canEditSuppliers={canEditSuppliers}
              onAudited={setAuditedInvoice}
              importerSwitch={reviewInvoiceId ? undefined : { names: importerNames, codes: importers, change: changeImporter }} />}
            {canSaveIp && <>
            {invoiceDuplicate && <p className="notice warning" role="alert">
               {invoiceDuplicate.recordStatus === "DRAFT"
                 ? t.draftExists(invoiceDraft.ipNumber) : t.ipExists(invoiceDraft.ipNumber)}
            </p>}
            {invoiceDuplicate?.shipped && <ShippedChangeConfirmation value={shippedChange} onChange={setShippedChange} />}
            {duplicateInvoiceIps.length > 0 && <div className="notice error" role="alert">
              <p>{t.invoiceInIps(duplicateInvoiceIps.join(", "))}</p>
              <label className="invoice-audit-confirm"><input type="checkbox" checked={confirmDuplicateInvoice}
                onChange={event => setConfirmDuplicateInvoice(event.target.checked)} />{t.confirmDuplicateInvoice}</label>
            </div>}
            {ipReferenceOtherImporter && <p className="notice error" role="alert">
              {t.ipRefOtherImporterCheck}
            </p>}
            {importerCnpjMismatch && <div className="notice error" role="alert">
              <p>{t.cnpjMismatch(invoiceDraft.importerCnpj || t.notIdentified, importer, importerCnpjs[importer] || t.notRegistered)}</p>
              <label className="invoice-audit-confirm"><input type="checkbox" checked={confirmImporterCnpjMismatch}
                onChange={event => setConfirmImporterCnpjMismatch(event.target.checked)} />{t.confirmImporter}</label>
            </div>}
            {/* The header of the invoice comes from the file: the IP never saves a value the downloaded file does not have. */}
            <div className="operational-fields invoice-header-fields">
              <label>{t.invoiceNumber}<input readOnly value={invoiceDraft.invoiceNumber} /></label>
              <label>{t.invoiceDate}<DateField readOnly
                value={/^\d{4}-\d{2}-\d{2}$/u.test(invoiceDraft.invoiceDate) ? invoiceDraft.invoiceDate : ""} /></label>
              <label>{t.invoiceTotal}<input readOnly value={auditedInvoice?.totals.amount ?? invoiceDraft.totalAmount} /></label>
            </div>
            {!auditedInvoice && <p className="notice warning" role="status">{t.auditBeforeConfirm}</p>}
            {invoicePoSummary.length > 0 && <div className="totvs-import-table-wrap">
              <table className="totvs-import-table invoice-po-summary">
                <caption>{t.poSummary}</caption>
                <thead><tr><th scope="col">{t.poSummaryColumn.po}</th><th scope="col">{t.poSummaryColumn.code}</th>
                  <th scope="col">{t.poSummaryColumn.ordered}</th><th scope="col">{t.poSummaryColumn.shipped}</th>
                  <th scope="col">{t.poSummaryColumn.thisInvoice}</th><th scope="col">{t.poSummaryColumn.balanceAfter}</th></tr></thead>
                <tbody>{invoicePoSummary.map(row => <tr key={`${row.poNumber}|${row.productCode}`}
                  className={row.overBalance ? "invoice-po-summary-over" : undefined}>
                  <td>{row.poNumber}</td><td>{row.productCode}</td><td>{formatNumber(row.ordered)}</td>
                  <td>{formatNumber(row.shipped)}</td><td>{formatNumber(row.thisInvoice)}</td><td>{formatNumber(row.balanceAfter)}</td>
                </tr>)}</tbody>
              </table></div>}
            {productFillOptions.length > 0 && <section className="notice invoice-catalog" aria-label={t.productFillTitle}>
              <h3>{t.productFillTitle}</h3>
              <p className="muted">{t.productFillHelp}</p>
              <div className="button-row">
                <button className="button secondary" type="button"
                  onClick={() => setProductFills(invoiceProductFillSelection(productFillOptions, true))}>{t.selectAllFills}</button>
                <button className="button secondary" type="button"
                  onClick={() => setProductFills(invoiceProductFillSelection(productFillOptions, false))}>{t.clearAllFills}</button>
                <span className="muted" role="status">
                  {t.productFillCount(invoiceProductFillCount(productFillOptions, productFills), productFillOptions.length)}</span>
              </div>
              <div className="totvs-import-table-wrap"><table className="totvs-import-table invoice-catalog-table">
                <thead><tr><th scope="col">{t.productFillColumn.product}</th><th scope="col">{t.productFillColumn.ncm}</th>
                  <th scope="col">{t.productFillColumn.manufacturer}</th><th scope="col">{t.productFillColumn.manufacturerAddress}</th>
                  <th scope="col">{t.productFillColumn.manufacturerCountry}</th></tr></thead>
                <tbody>{productFillOptions.map(fill => <tr key={fill.productCode}>
                  <td><label className="invoice-audit-confirm"><input type="checkbox" checked={Boolean(productFills[fill.productCode])}
                    onChange={event => { const checked = event.target.checked;
                      setProductFills(current => ({ ...current, [fill.productCode]: checked })); }} />{fill.productCode}</label></td>
                  <td>{fill.values.ncmCode ?? "—"}</td><td>{fill.values.manufacturer ?? "—"}</td>
                  <td>{fill.values.manufacturerAddress ?? "—"}</td><td>{fill.values.manufacturerCountry ?? "—"}</td>
                </tr>)}</tbody>
              </table></div>
            </section>}
            {invoiceExistingProcess && auditedInvoice && <section className="notice" aria-label={t.beforeAfterAria}>
              <h3>{t.beforeAfter}</h3>
              <p>{t.before(invoiceExistingProcess.operationalAllocations.length, invoiceExistingProcess.purchaseOrders.length)}
                {" "}{t.after(invoiceAllocations.length)}</p>
              <div className="totvs-import-table-wrap"><table className="totvs-import-table invoice-before-after">
                <thead><tr><th scope="col">{t.beforeAfterColumn.po}</th><th scope="col">{t.beforeAfterColumn.code}</th>
                  <th scope="col">{t.beforeAfterColumn.rows}</th><th scope="col">{t.beforeAfterColumn.before}</th>
                  <th scope="col">{t.beforeAfterColumn.after}</th><th scope="col">{t.beforeAfterColumn.difference}</th></tr></thead>
                <tbody>{invoiceBeforeAfterRows(invoiceExistingProcess.operationalAllocations,
                  invoiceAllocations.map(({ row, item, quantity }) => ({ sourceRow: row.part.sourceRow, poNumber: item.poNumber,
                    productCode: item.productCode, quantity }))).map(row => <tr key={`${row.poNumber}|${row.productCode}`}
                  className={row.changed ? "invoice-before-after-changed" : undefined}>
                  <td>{row.poNumber}</td><td>{row.productCode}</td><td>{row.invoiceRows.join(", ") || "—"}</td>
                  <td>{`${formatNumber(row.before)} ${row.unit}`.trim()}</td><td>{`${formatNumber(row.after)} ${row.unit}`.trim()}</td>
                  <td>{!row.changed ? "—" : row.difference.startsWith("-") ? `−${formatNumber(row.difference.slice(1))}`
                    : `+${formatNumber(row.difference)}`}</td>
                </tr>)}</tbody>
              </table></div>
              {orphanPos.map(order => <fieldset key={order.id}>
                <legend>{t.orphan(order.number)}</legend>
                <label><input type="radio" name={`orphan-${order.id}`} checked={orphanPoDecisions[order.id] === "KEEP"}
                  onChange={() => setOrphanPoDecisions(current => ({ ...current, [order.id]: "KEEP" }))} />{t.keepLink}</label>
                <label><input type="radio" name={`orphan-${order.id}`} checked={orphanPoDecisions[order.id] === "REMOVE"}
                  onChange={() => setOrphanPoDecisions(current => ({ ...current, [order.id]: "REMOVE" }))} />{t.removeLink}</label>
              </fieldset>)}
            </section>}
            <button className="button secondary" type="button" disabled={saving} onClick={() => {
              clearInvoiceCommandKey(sessionStorage);
              setInvoiceDraft(null); setInvoiceBytes(null); setAuditedInvoice(null); setProductFills({}); setInvoiceDuplicate(null);
              setDuplicateInvoiceIps([]); setConfirmDuplicateInvoice(false); setIpReferenceOtherImporter(false);
              setInvoiceExistingProcess(null); setOrphanPoDecisions({}); setInvoiceError("");
              setInvoiceIpNumber(""); setTransportMode(""); setPortLoading(""); setPortDischarge("");
            }}>{t.removeInvoice}</button>
            </>}
          </>}
          {invoiceError && <p className="notice error" role="alert">{invoiceError}</p>}
        </div>
        {canSaveIp && invoiceDraft && invoiceIpNumber
          && invoiceIpNumber.toLocaleUpperCase("en-US") !== invoiceDraft.ipNumber.trim().toLocaleUpperCase("en-US")
          && <p className="notice" role="status">{t.revisesSystemIp(invoiceIpNumber, invoiceDraft.ipNumber.trim())}</p>}
        <div className="ip-entry-grid invoice-ip-fields">
        {invoiceDraft ? <label>{t.exporterSupplier}<input readOnly value={invoiceDraft.exporterText} /></label> :
          <label>{m.poPanel.supplier}<SearchableSelect ariaLabel={m.poPanel.supplier} required value={supplier} onChange={setSupplier}
            options={suppliers.map(item => ({ value: item.code, label: `${item.code} · ${item.name}` }))} /></label>}
        <label>{m.poPanel.importer}<SearchableSelect ariaLabel={m.poPanel.importer} required disabled={Boolean(reviewInvoiceId)} value={importer} onChange={changeImporter} options={importers.map(value => ({ value, label: value }))} /></label>
        <label>{t.ipReference}<input required maxLength={80} readOnly={Boolean(invoiceDraft || reviewInvoiceId)}
          value={invoiceDraft?.ipNumber ?? number} onChange={event => setNumber(event.target.value)} /></label>
        {canSaveIp && <>
        {invoiceDraft ? <label>{t.logisticsStatus}<input readOnly value="WAITING SHIPMENT" /></label> :
          <label>{t.logisticsStatus}<IpLogisticsStatusField label={t.logisticsStatus} value={status} dates={{}} allowCancel={false}
            onChange={setStatus} /></label>}
        {invoiceDraft && <>
          <label>{t.transportMode}<OperationalOptionSelect required entity="transport_mode" value={transportMode} values={options}
            onChange={setTransportMode} /></label>
          <label>{t.portLoading}<OperationalOptionSelect entity="port_loading" value={portLoading} values={options}
            onChange={setPortLoading} />
            {invoiceDraft.originText && <small className="po-field-hint">{t.portFromInvoice(invoiceDraft.originText)}</small>}</label>
          <label>{t.portDischarge}<OperationalOptionSelect entity="port_discharge" value={portDischarge} values={options}
            onChange={setPortDischarge} />
            {invoiceDraft.destinationText && <small className="po-field-hint">{t.portFromInvoice(invoiceDraft.destinationText)}</small>}</label>
        </>}
        <label>{m.poPanel.priority}<OperationalOptionSelect entity="priority" value={priority} values={options}
          onChange={setPriority} /></label>
        <label>{m.poPanel.notes}<textarea maxLength={4000} value={notes} onChange={event => setNotes(event.target.value)} /></label>
        </>}
        </div>
        {/* R4: the distribution is confirmed only with the audited invoice of the current decisions and the IP checks done. */}
        {canSaveIp && <button className="button" disabled={saving || invoiceLoading || !importer
          || Boolean(invoiceDraft && (invoiceError || !invoiceIpReady))} formNoValidate>
          {saving ? t.saving : invoiceDraft ? t.confirmDistribution : t.saveIp}</button>}
      </section>}
    </form>}
  </main>;
}
