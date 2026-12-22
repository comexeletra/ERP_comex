import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { permissionConfig } from "./authorization.js";
import { unitsDiffer } from "./unit-equivalence.js";
import { exporterMatchesAlias } from "./exporter-alias.js";
import { parseInvoicePoCell } from "./invoice-po-cell.js";
import { invoicePriceDifference } from "./invoice-price.js";
import { invoiceIpWithoutPrefix, invoiceSaveIpNumber } from "./invoice-ip-number.js";
import { checkInvoiceAudit, invoiceAuditCitedByPo, invoiceAuditSchema } from "./invoice-audit-check.js";

const quantity = z.string().trim().regex(/^(?:0|[1-9]\d{0,15})(?:[.,]\d{1,8})?$/u)
  .refine(value => !/^0(?:[.,]0+)?$/u.test(value)).transform(value => value.replace(",", "."));
const nonnegative = z.string().trim().regex(/^(?:0|[1-9]\d{0,15})(?:[.,]\d{1,8})?$/u)
  .transform(value => value.replace(",", "."));
const invoiceUnitPrice = z.string().trim().regex(/^(?:0|[1-9]\d{0,15})(?:[.,]\d{1,18})?$/u)
  .transform(value => value.replace(",", "."));
function decimalUnits(value: string): bigint {
  const [whole, fraction = ""] = value.replace(",", ".").split(".");
  return BigInt(whole) * 100_000_000n + BigInt(fraction.padEnd(8, "0") || "0");
}
function priceUnits(value: string): bigint {
  const [whole, fraction = ""] = value.replace(",", ".").split(".");
  return BigInt(whole) * 1_000_000_000_000_000_000n + BigInt(fraction.padEnd(18, "0") || "0");
}
function absoluteUnits(value: bigint): bigint { return value < 0n ? -value : value; }
/** The invoice line fields as the INV sheet names them, for the message of an invalid line. */
const invoiceLineFieldLabels: Record<string, string> = {
  sourceRow: "número da linha inválido", productCode: "Material Code inválido", quantity: "quantidade (QTY) inválida",
  poCell: "PO inválida", amount: "valor (Total CNY) inválido", unitPrice: "preço unitário (Price CNY) inválido",
  ncm: "NCM inválido", unit: "unidade (QTY Unit) inválida", description: "descrição inválida",
};
function invalidInvoiceLinesMessage(lines: unknown, issues: readonly { path: readonly PropertyKey[] }[]): string {
  const [index, field] = issues[0]?.path ?? [];
  if (typeof index !== "number" || !Array.isArray(lines)) return "Informe as linhas da invoice (de 1 a 2.000).";
  const sourceRow = (lines[index] as { sourceRow?: unknown } | null)?.sourceRow;
  const row = typeof sourceRow === "number" ? `Linha ${sourceRow} da invoice` : `Linha ${index + 1} enviada da invoice`;
  const reason = typeof field === "string" ? invoiceLineFieldLabels[field] ?? `campo ${field} inválido` : "linha inválida";
  return `${row}: ${reason}.`;
}
/** The price difference the API computed for an allocation audit, when the PO item in CNY has another price. */
function priceAudit(invoicePrice: string | undefined, item: { unit_price: string | null; currency_code: string | null }) {
  const difference = invoicePrice && item.unit_price && item.currency_code === "CNY"
    ? invoicePriceDifference(invoicePrice, item.unit_price) : null;
  return difference ? { priceDifferencePercent: difference.percent, priceWithinTolerance: difference.withinTolerance } : {};
}
const nullableText = (limit: number) => z.string().trim().max(limit).nullable();
const poFields = z.object({
  number: z.string().trim().min(1).max(80),
  purchaseRequestId: z.uuid().nullable().optional(),
  supplierText: nullableText(240), orderDate: z.iso.date().nullable(), notes: z.string().trim().max(4000),
  // MTS / Não MTS: kept only on the PO and inherited by every product. Absent keeps the saved value.
  demandType: nullableText(40).optional(),
  analyst: nullableText(160).optional(), siNumber: nullableText(120).optional(),
  confirmDuplicateNumber: z.boolean().optional(),
  duplicateNumberJustification: z.string().trim().min(3).max(1000).optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();
export const patchPoFields = poFields.extend({ importer: z.string().trim().min(1).max(120).optional() });
const purchaseOrderReimportFields = z.object({
  header: z.object({ number: z.string().trim().min(1).max(80) }).strict(),
  fileName: z.string().trim().min(1).max(255),
  fileSha256: z.string().regex(/^[a-f0-9]{64}$/u),
  currency: z.string().regex(/^[A-Z]{3}$/u),
  items: z.array(z.object({ externalLineReference: z.string().trim().min(1).max(80),
    productCode: z.string().trim().min(1).max(120), description: z.string().trim().min(1).max(1000),
    orderedQuantity: quantity, unitPrice: nonnegative }).strict()).min(1).max(500),
}).strict();
function validateUniqueReimportRows(value: { items: Array<{ externalLineReference: string }> },
  context: z.RefinementCtx) {
  const references = value.items.map(item => item.externalLineReference);
  if (new Set(references).size !== references.length) {
    context.addIssue({ code: "custom", path: ["items"], message: "A planilha contém linhas Item repetidas." });
  }
}
const purchaseOrderReimportBody = purchaseOrderReimportFields.extend({
  reason: z.string().trim().min(3).max(1000),
}).strict().superRefine(validateUniqueReimportRows);
const purchaseOrderReimportPreviewBody = purchaseOrderReimportFields.superRefine(validateUniqueReimportRows);
const newPurchaseRequestFields = z.object({
  scNumber: z.string().trim().min(1).max(80), requester: z.string().trim().min(1).max(160),
  scDate: z.iso.date().nullable(), approvalDate: z.iso.date().nullable(),
  commercialPlanReceivedDate: z.iso.date().nullable(),
}).strict();
const purchaseRequestChoice = z.union([
  z.object({ purchaseRequestId: z.uuid() }).strict(),
  z.object({ newPurchaseRequest: newPurchaseRequestFields }).strict(),
]);
type PurchaseRequestChoice = z.infer<typeof purchaseRequestChoice>;
const purchaseOrderReplaceFields = z.object({
  header: z.object({ number: z.string().trim().min(1).max(80),
    supplierCode: z.string().trim().min(1).max(240) }).strict(),
  fileName: z.string().trim().min(1).max(255),
  fileSha256: z.string().regex(/^[a-f0-9]{64}$/u),
  currency: z.string().regex(/^[A-Z]{3}$/u),
  items: z.array(z.object({ externalLineReference: z.string().trim().min(1).max(80),
    productCode: z.string().trim().min(1).max(120), description: z.string().trim().min(1).max(1000),
    orderedQuantity: quantity, unitPrice: nonnegative, unit: z.string().trim().min(1).max(32),
    costCenter: z.string().trim().max(80).nullable() }).strict()).min(1).max(500),
}).strict();
const purchaseOrderReplacePreviewBody = purchaseOrderReplaceFields.superRefine(validateUniqueReimportRows);
const purchaseOrderReplaceBody = purchaseOrderReplaceFields.extend({
  reason: z.string().trim().min(3).max(1000),
  purchaseRequest: purchaseRequestChoice.optional(),
}).strict().superRefine(validateUniqueReimportRows);
type PurchaseOrderReplaceBody = z.infer<typeof purchaseOrderReplaceFields>;
export const createPo = poFields.extend({
  importer: z.string().trim().min(1).max(120),
  supplierText: z.string().trim().min(1).max(240),
});
const processFields = z.object({
  ipNumber: z.string().trim().min(1).max(80),
  supplierText: nullableText(240).optional(),
  logisticsStatus: nullableText(40), priority: nullableText(20),
  notes: z.string().trim().max(4000), reason: z.string().trim().min(3).max(1000),
}).strict();
const createProcess = processFields.extend({
  importer: z.string().trim().min(1).max(120),
  supplierText: z.string().trim().min(1).max(240),
});
// Phase B1 (user decisions, 2026-11-12): the IP saved from an invoice has the transport mode and ports the analyst chose from
// the operational lists, never the port text of the invoice, which stays in the document. The logistics status is not
// chosen: the status shown comes from the IP dates (af2f77b), so the invoice keeps sending it empty.
const invoiceProcess = createProcess.extend({
  transportMode: z.string().trim().min(1).max(40),
  portLoading: nullableText(160).transform(value => value || null),
  portDischarge: nullableText(160).transform(value => value || null),
});
const invoiceImport = z.object({
  confirmDuplicateInvoice: z.boolean().optional(),
  confirmShippedChange: z.boolean().optional(),
  shippedChangeReason: z.string().trim().min(3).max(1000).optional(),
  orphanPoDecisions: z.array(z.object({ purchaseOrderId: z.uuid(),
    action: z.enum(["KEEP", "REMOVE"]) }).strict()).max(200).optional(),
  process: invoiceProcess,
  invoice: z.object({
    fileName: z.string().trim().min(1).max(255), number: z.string().trim().min(1).max(120),
    issueDate: z.iso.date().nullable(), amount: nonnegative, currency: z.string().regex(/^[A-Z]{3}$/u),
    metadata: z.record(z.string(), z.unknown()),
  }).strict(),
  allocations: z.array(z.object({ itemId: z.uuid(), quantity, notes: z.string().trim().max(2000).default("") }).strict())
    .min(1).max(1000),
}).strict();
const invoiceDuplicateQuery = z.object({ importer: z.string().trim().min(1).max(120),
  ipNumber: z.string().trim().min(1).max(80), invoiceNumber: z.string().trim().min(1).max(120),
  exporterText: z.string().trim().min(1).max(240), fileSha256: z.string().regex(/^[a-f0-9]{64}$/u).optional() });
const updateProcessFields = processFields.extend({
  importer: z.string().trim().min(1).max(120).optional(),
});
export const itemFields = z.object({
  externalLineReference: nullableText(80), productCode: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(1000), orderedQuantity: quantity,
  unit: z.string().trim().min(1).max(32), unitPrice: nonnegative.nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/u).nullable(),
  reason: z.string().trim().min(3).max(1000),
}).strict().refine(value => (value.unitPrice === null) === (value.currency === null));
const commonItemColumns: Record<string, string> = {
  scNumber: "sc_number", scDate: "sc_date", scApprovalDate: "sc_approval_date",
  requester: "requester", commercialPlanReceivedDate: "commercial_plan_received_date",
};
const allocationFields = z.object({
  quantity, notes: z.string().trim().max(2000), reason: z.string().trim().min(3).max(1000),
}).strict();
const createAllocation = allocationFields.extend({
  itemId: z.uuid(), processId: z.uuid(), factoryShipDate: z.iso.date().nullable().optional(),
  confirmShippedChange: z.boolean().optional(),
});
const updateAllocation = z.object({
  quantity: quantity.optional(), notes: z.string().trim().max(2000).optional(),
  factoryShipDate: z.iso.date().nullable().optional(), reason: z.string().trim().min(3).max(1000),
  confirmShippedChange: z.boolean().optional(),
}).strict().refine(value => value.quantity !== undefined || value.notes !== undefined
  || value.factoryShipDate !== undefined);
const cancelAllocation = z.object({ reason: z.string().trim().min(3).max(1000),
  confirmShippedChange: z.boolean().optional() }).strict();
/** Reason the portal sends when the user typed none (apps/web/lib/audit.ts). */
export const portalAutomaticReason = "Registro realizado pelo usuário no portal.";
/**
 * An IP with BL date or Departure has shipped: the quantity on board is fixed, so
 * changing it needs an explicit confirmation and a reason typed by the user.
 */
function assertShippedChangeConfirmed(process: Record<string, unknown> | undefined,
  body: { confirmShippedChange?: boolean; reason: string }) {
  if (!process || (process.bl_date == null && process.actual_port_departure_date == null)) return;
  if (body.confirmShippedChange === true && body.reason.trim() !== portalAutomaticReason) return;
  throw new BusinessError(409, "IP_ALREADY_SHIPPED_UNCONFIRMED",
    "Este IP já embarcou (BL date ou Departure preenchidos). Confirme a alteração da quantidade e informe a justificativa.");
}
function decimalKey(value: unknown): string {
  return String(value ?? "").replace(/(\.\d*?)0+$/u, "$1").replace(/\.$/u, "");
}
const closeProcess = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const purchaseOrderLifecycleReason = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const processLifecycleReason = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const purchaseOrderPurchaseRequestBody = newPurchaseRequestFields.extend({
  reason: z.string().trim().min(3).max(1000),
}).strict();
const purchaseOrderRestoreBody = purchaseOrderLifecycleReason.extend({
  purchaseRequest: purchaseRequestChoice.optional(),
}).strict();
const cancelProcess = z.object({
  reason: z.string().trim().min(3).max(1000),
  purchaseOrders: z.array(z.discriminatedUnion("destinationType", [
    z.object({ purchaseOrderId: z.uuid(), destinationType: z.literal("IDLE") }).strict(),
    z.object({ purchaseOrderId: z.uuid(), destinationType: z.literal("EXISTING"), processId: z.uuid() }).strict(),
    z.object({ purchaseOrderId: z.uuid(), destinationType: z.literal("NEW"), ipNumber: z.string().trim().min(1).max(80) }).strict(),
  ])).max(200),
}).strict();
const invoiceCandidateQuery = z.object({
  importer: z.string().trim().min(1).max(120),
  productCode: z.string().trim().min(1).max(120),
  sourcePoNumber: z.string().trim().min(1).max(80),
  revisingIpNumber: z.string().trim().max(80).optional(),
}).strict();
const invoiceCandidateBatch = z.object({
  importer: z.string().trim().min(1).max(120),
  revisingIpNumber: z.string().trim().max(80).optional(),
  poNumbers: z.array(z.string().trim().min(1).max(80)).min(1).max(200),
}).strict();
const invoiceCandidateByProduct = z.object({
  importer: z.string().trim().min(1).max(120),
  revisingIpNumber: z.string().trim().max(80).optional(),
  // A NUL character is refused here: PostgreSQL refuses it in text and the route would answer 500.
  products: z.array(z.object({ productCode: z.string().trim().min(1).max(80).regex(/^[^\u0000]*$/u), quantity }).strict())
    .min(1).max(500),
}).strict();
const invoiceCatalogUpdates = z.object({
  products: z.array(z.object({ productCode: z.string().trim().min(1).max(120),
    ncmCode: z.string().regex(/^\d{8}$/u).nullable(),
    manufacturer: nullableText(240), manufacturerAddress: nullableText(500), manufacturerCountry: nullableText(120) }).strict()).max(1000),
  // The PO comes from Protheus and the invoice is checked against it, so PO item updates are refused.
  poItems: z.array(z.unknown()).max(1000).optional(),
}).strict();
const uuid = z.uuid();

export class BusinessError extends Error {
  constructor(readonly status: number, readonly code: string, message: string,
    readonly ipNumbers?: string[]) { super(message); }
}
/** Today's date (YYYY-MM-DD) in São Paulo, the calendar the PO date follows. */
export function saoPauloToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit",
    day: "2-digit" }).format(now);
}
/** The PO date is the issue date of the PO: it cannot be after today. Empty means "not informed". */
export function assertOrderDateNotFuture(orderDate: string | null | undefined, now: Date = new Date()): void {
  if (orderDate && orderDate > saoPauloToday(now)) {
    throw new BusinessError(400, "ORDER_DATE_IN_FUTURE", "A data da PO não pode ser futura.");
  }
}
/**
 * Editing: the screen sends back the saved date on every save, so only a date that differs from the stored one is
 * checked (the pg driver returns a `date` column as a Date at local midnight).
 */
export function assertOrderDateChangeNotFuture(next: string | null | undefined, stored: unknown, now: Date = new Date()): void {
  const pad = (value: number) => String(value).padStart(2, "0");
  const current = stored instanceof Date
    ? `${stored.getFullYear()}-${pad(stored.getMonth() + 1)}-${pad(stored.getDate())}` : String(stored ?? "").slice(0, 10);
  if (next !== current) assertOrderDateNotFuture(next, now);
}
export function problem(reply: FastifyReply, status: number, code: string, detail: string, ipNumbers?: string[]) {
  return reply.code(status).send({ type: "about:blank", title: detail, status, detail,
    instance: reply.request.url.split("?", 1)[0], traceId: reply.request.id, code,
    ...(ipNumbers ? { ipNumbers } : {}) });
}
function normalizePoNumber(value: string): string {
  return value.toLocaleUpperCase("en-US").replace(/[^A-Z0-9]/gu, "").replace(/^PO/u, "");
}
/** Active Exporter aliases of the PO supplier (M074), read with the PO row aliased as po. */
const exporterAliasesSql = `coalesce((SELECT array_agg(alias.alias ORDER BY alias.alias)
  FROM catalog.supplier_exporter_alias alias
  WHERE alias.supplier_entry_id = po.supplier_entry_id AND alias.status = 'ACTIVE'), '{}'::varchar[])`;
function normalizeSupplier(value: string | null | undefined): string {
  return (value ?? "").toLocaleUpperCase("en-US").replace(/[^A-Z0-9]/gu, "");
}
async function findDuplicateInvoiceIpNumbers(queryable: Pool | PoolClient, invoiceNumber: string,
  exporterText: string, fileSha256: string | undefined, ipNumber: string): Promise<string[]> {
  const potentialDuplicates = await queryable.query<{ number: string; notes: string; ip_number: string;
    supplier_text: string | null }>(
    `SELECT document.number, document.notes, process.ip_number, process.supplier_text
     FROM imports.process_document document
     JOIN imports.import_process process ON process.id = document.process_id
     WHERE document.kind = 'INVOICE' AND document.status = 'ACTIVE'
       AND process.record_status = 'ACTIVE'
       AND process.normalized_ip_number <> upper(btrim($3))
       AND (regexp_replace(upper(document.number), '[^A-Z0-9]', '', 'g') = $1
         OR ($2::text IS NOT NULL AND document.notes LIKE '%' || $2 || '%'))`,
    [normalizeSupplier(invoiceNumber), fileSha256 ?? null, ipNumber]);
  return [...new Set(potentialDuplicates.rows.filter(candidate => {
    // The audited file sent later as the original is the same invoice (phase B2).
    let savedHashes: unknown[] = [];
    try {
      const notes = JSON.parse(candidate.notes) as { fileSha256?: unknown; audit?: { auditedFileSha256?: unknown } };
      savedHashes = [notes.fileSha256, notes.audit?.auditedFileSha256];
    } catch { savedHashes = []; }
    return Boolean(fileSha256 && savedHashes.includes(fileSha256))
      || (normalizeSupplier(candidate.number) === normalizeSupplier(invoiceNumber)
        && normalizeSupplier(candidate.supplier_text) === normalizeSupplier(exporterText));
  }).map(candidate => candidate.ip_number))];
}
export function keyFrom(request: FastifyRequest): string {
  const key = request.headers["idempotency-key"];
  if (typeof key !== "string" || !/^[\x21-\x7e]{1,128}$/u.test(key)) {
    throw new BusinessError(400, "INVALID_IDEMPOTENCY_KEY", "Informe Idempotency-Key válido.");
  }
  return key;
}
export function versionFrom(request: FastifyRequest): string {
  const value = request.headers["x-record-version"] ?? request.headers["if-match"];
  if (value === undefined) throw new BusinessError(428, "PRECONDITION_REQUIRED", "Informe X-Record-Version com a versão atual.");
  if (typeof value !== "string" || !/^"[0-9]+"$/u.test(value)) {
    if (typeof value === "string" && /^[0-9]+$/u.test(value)) return `"${value}"`;
    throw new BusinessError(400, "INVALID_VERSION", "X-Record-Version inválido.");
  }
  return value;
}
export function actorAndScopes(request: FastifyRequest) {
  const actor = request.authContext;
  const auth = request.authorizationContext;
  if (!actor || !auth) throw new BusinessError(401, "AUTHENTICATION_REQUIRED", "Sessão ausente.");
  return { actor, scopes: auth.importerScopes };
}
function inScope(importer: string, scopes: readonly string[]) {
  if (!scopes.includes(importer)) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "Importadora fora do seu escopo.");
}
export async function transaction<T>(pool: Pool, reply: FastifyReply, fn: (client: PoolClient) => Promise<T>, status = 200) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return reply.code(status).send(result);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message, error.ipNumbers);
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
    if (code === "23505") return problem(reply, 409, "DUPLICATE_RECORD", "Já existe um registro com essa identidade ou vínculo.");
    if (code === "23514") return problem(reply, 409, "BUSINESS_CONSTRAINT", "A quantidade ou o vínculo viola uma regra do pedido.");
    throw error;
  } finally { client.release(); }
}
export async function receipt(client: PoolClient, actorId: string, key: string, type: string, payload: unknown) {
  const hash = createHash("sha256").update(JSON.stringify({ type, payload })).digest("hex");
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`operational:${actorId}:${key}`]);
  const previous = await client.query<{ payload_sha256: string; resource_type: string; resource_id: string }>(
    `SELECT payload_sha256, resource_type, resource_id FROM procurement.operational_command_receipt
     WHERE actor_user_id = $1 AND idempotency_key = $2`, [actorId, key]);
  if (previous.rows[0]) {
    if (previous.rows[0].payload_sha256.trim() !== hash || previous.rows[0].resource_type !== type) {
      throw new BusinessError(409, "IDEMPOTENCY_KEY_REUSED", "Chave já usada com outro conteúdo.");
    }
    return { hash, existingId: previous.rows[0].resource_id };
  }
  return { hash, existingId: null };
}
export async function saveReceipt(client: PoolClient, actorId: string, key: string, hash: string, type: string, id: string) {
  await client.query(
    `INSERT INTO procurement.operational_command_receipt
     (actor_user_id,idempotency_key,payload_sha256,resource_type,resource_id)
     VALUES ($1,$2,$3,$4,$5)`, [actorId, key, hash, type, id]);
}
export async function setPurchaseOrderObservationActor(client: PoolClient,
  actor: { issuer: string; subject: string }) {
  await client.query("SELECT set_config('app.actor_id',$1,true)", [`${actor.issuer}#${actor.subject}`]);
}
export async function record(client: PoolClient, aggregateType: string, aggregateId: string,
  entityType: string, entityId: string, operation: string, before: unknown, after: unknown,
  actor: { issuer: string; subject: string }, reason: string) {
  const eventId = randomUUID();
  await client.query(
    `INSERT INTO audit.audit_log
     (id,aggregate_type,aggregate_id,entity_type,entity_id,operation,field_name,old_value,new_value,
      actor_id,occurred_at,reason,correlation_id)
     VALUES ($1,$2,$3,$4,$5,$6,NULL,$7::jsonb,$8::jsonb,$9,now(),$10,$11)`,
    [randomUUID(), aggregateType, aggregateId, entityType, entityId, operation,
      before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after),
      `${actor.issuer}#${actor.subject}`, reason, eventId]);
  await client.query(
    `INSERT INTO audit.outbox_message
     (event_id,event_type,aggregate_type,aggregate_id,payload,occurred_at)
     VALUES ($1,$2,$3,$4,$5::jsonb,now())`,
    [eventId, `comex.${entityType.toLowerCase()}.${operation.toLowerCase()}`,
      aggregateType, aggregateId, JSON.stringify({ aggregateId, entityId, operation })]);
}
async function knownImporter(client: PoolClient, importer: string) {
  const result = await client.query(
    `SELECT importer FROM procurement.purchase_order WHERE importer = $1
     UNION SELECT importer FROM imports.import_process WHERE importer = $1
     UNION SELECT value AS importer FROM catalog.operational_value WHERE entity_key = 'IMPORTER' AND value = $1
     LIMIT 1`, [importer]);
  if (!result.rowCount) throw new BusinessError(404, "UNKNOWN_IMPORTER", "Importadora ainda não cadastrada.");
}

type NewPurchaseOrderHeader = {
  importer: string;
  number: string;
  supplierText: string | null;
  purchaseRequestId?: string | null;
  confirmDuplicateNumber?: boolean;
  duplicateNumberJustification?: string;
};

function normalizedCode(value: unknown): string {
  return typeof value === "string" ? value.trim().toLocaleUpperCase("en-US") : "";
}

export async function validateNewPurchaseOrder(client: PoolClient, header: NewPurchaseOrderHeader,
  scopes: string[]) {
  if (header.confirmDuplicateNumber && !header.duplicateNumberJustification?.trim()) {
    throw new BusinessError(400, "DUPLICATE_PO_JUSTIFICATION_REQUIRED", "Informe a justificativa da duplicidade do número da PO.");
  }
  const importer = await client.query<{ cnpj: string | null }>(
    `SELECT cnpj FROM catalog.operational_value WHERE entity_key='IMPORTER' AND value=$1`, [header.importer]);
  if (!/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/u.test(importer.rows[0]?.cnpj ?? "")) {
    throw new BusinessError(400, "IMPORTER_CNPJ_REQUIRED", "A nova PO exige uma importadora cadastrada com CNPJ.");
  }

  const duplicates = await client.query<{ importer: string; lifecycle_status: string }>(
    `SELECT importer,lifecycle_status FROM procurement.purchase_order
     WHERE normalized_number=upper(btrim($1::text)) AND importer=ANY($2::text[])
     ORDER BY importer`, [header.number, scopes]);
  const duplicateImporters = [...new Set(duplicates.rows
    .filter(row => row.lifecycle_status !== "DELETED").map(row => row.importer))];
  if (duplicateImporters.includes(header.importer)) {
    throw new BusinessError(409, "PO_NUMBER_EXISTS_IN_IMPORTER", "Já existe uma PO com este número nesta importadora.");
  }
  if (duplicates.rows.some(row => row.importer === header.importer)) {
    throw new BusinessError(409, "PO_NUMBER_DELETED_IN_IMPORTER",
      "Existe uma PO excluída com este número nesta importadora. Restaure-a pela carteira em vez de criar outra.");
  }
  const otherImporterDuplicates = duplicateImporters.filter(value => value !== header.importer);
  if (otherImporterDuplicates.length && (!header.confirmDuplicateNumber || !header.duplicateNumberJustification?.trim())) {
    throw new BusinessError(409, "PO_NUMBER_OTHER_IMPORTER_CONFIRMATION_REQUIRED",
      "Este número de PO existe em outra importadora do seu escopo. Confirme e informe uma justificativa.");
  }

  const supplier = await client.query<{ id: string; code: string; name: string }>(
    `SELECT id,code,name FROM catalog.entry WHERE kind='SUPPLIER' AND importer IS NULL AND status='ACTIVE'
     AND normalized_code=upper(btrim($1::text)) LIMIT 2`, [header.supplierText]);
  if (supplier.rows.length !== 1) {
    throw new BusinessError(400, "UNKNOWN_SUPPLIER", "Selecione o código de um fornecedor ativo do catálogo global.");
  }

  const purchaseRequest = await validatePurchaseRequest(client, header.purchaseRequestId,
    header.importer, header.supplierText);
  return { supplier: supplier.rows[0], otherImporterDuplicates, purchaseRequest };
}

export async function validatePurchaseOrderImporterChange(client: PoolClient, options: {
  id: string; currentImporter: string; destinationImporter: string; number: string;
  scopes: string[]; roles: string[];
}) {
  if (options.destinationImporter === options.currentImporter) return;
  if (!options.roles.some(role => role === "Master" || role === "Administrador")) {
    throw new BusinessError(403, "IMPORTER_CHANGE_FORBIDDEN", "Somente Master ou Administrador pode trocar a importadora da PO.");
  }
  inScope(options.destinationImporter, options.scopes);
  const importer = await client.query<{ cnpj: string | null }>(
    `SELECT cnpj FROM catalog.operational_value WHERE entity_key='IMPORTER' AND value=$1`,
    [options.destinationImporter]);
  if (!/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/u.test(importer.rows[0]?.cnpj ?? "")) {
    throw new BusinessError(409, "IMPORTER_CNPJ_REQUIRED", "A importadora de destino precisa estar ativa e cadastrada com CNPJ.");
  }
  const allocations = await client.query<{ has_active_allocations: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM procurement.po_item_allocation allocation
      JOIN procurement.purchase_order_item item ON item.id=allocation.purchase_order_item_id
      WHERE item.purchase_order_id=$1 AND allocation.status='ACTIVE') AS has_active_allocations`, [options.id]);
  if (allocations.rows[0]?.has_active_allocations) {
    throw new BusinessError(409, "PO_HAS_ACTIVE_ALLOCATIONS", "Resolva as alocações ativas antes de trocar a importadora da PO.");
  }
  const duplicate = await client.query<{ id: string }>(
    `SELECT id FROM procurement.purchase_order WHERE importer=$1 AND normalized_number=upper(btrim($2::text))
      AND id<>$3 LIMIT 1`, [options.destinationImporter, options.number, options.id]);
  if (duplicate.rowCount) {
    throw new BusinessError(409, "PO_NUMBER_EXISTS_IN_DESTINATION", "Já existe uma PO com este número na importadora de destino.");
  }
}

export type PurchaseOrderItemValidationInput = { productCode: string; unit: string; costCenter?: string | null };

export async function validatePurchaseOrderItems(client: PoolClient, items: PurchaseOrderItemValidationInput[]) {
  const productCodes = [...new Set(items.map(item => normalizedCode(item.productCode)))];
  const products = await client.query<{ normalized_code: string; product_ncm_code: string | null }>(
    `SELECT normalized_code,product_ncm_code FROM catalog.entry
     WHERE kind='PRODUCT' AND importer IS NULL AND status='ACTIVE' AND normalized_code=ANY($1::text[])`, [productCodes]);
  const productByCode = new Map(products.rows.map(product => [product.normalized_code, product.product_ncm_code]));
  const missingProducts = productCodes.filter(code => !productByCode.has(code));
  if (missingProducts.length) {
    throw new BusinessError(400, "UNKNOWN_PRODUCT", `Produto fora do catálogo global ativo: ${missingProducts.slice(0, 5).join(", " )}.`);
  }

  const units = [...new Set(items.map(item => normalizedCode(item.unit)))];
  const foundUnits = await client.query<{ normalized_value: string }>(
    `SELECT normalized_value FROM catalog.operational_value WHERE entity_key='UNIT_OF_MEASURE'
     AND normalized_value=ANY($1::text[])`, [units]);
  const unitSet = new Set(foundUnits.rows.map(row => row.normalized_value));
  const missingUnits = units.filter(value => !unitSet.has(value));
  if (missingUnits.length) {
    throw new BusinessError(400, "UNKNOWN_UNIT_OF_MEASURE", `Unidade fora dos valores operacionais: ${missingUnits.slice(0, 5).join(", ")}.`);
  }

  const costCenters = [...new Set(items.map(item => normalizedCode(item.costCenter)).filter(Boolean))];
  if (costCenters.length) {
    const found = await client.query<{ normalized_value: string }>(
      `SELECT normalized_value FROM catalog.operational_value WHERE entity_key='COST_CENTER'
       AND normalized_value=ANY($1::text[])`, [costCenters]);
    const foundSet = new Set(found.rows.map(row => row.normalized_value));
    const missing = costCenters.filter(value => !foundSet.has(value));
    if (missing.length) {
      throw new BusinessError(400, "UNKNOWN_COST_CENTER", `Centro de custo fora dos valores operacionais: ${missing.slice(0, 5).join(", ")}.`);
    }
  }
  return productByCode;
}

export function purchaseRequestOperationalFields(request: Record<string, unknown> | null): Record<string, unknown> {
  if (!request) return {};
  return {
    scNumber: request.sc_number ?? null, scDate: request.sc_date ?? null,
    scApprovalDate: request.approval_date ?? null, requester: request.requester ?? null,
    commercialPlanReceivedDate: request.commercial_plan_received_date ?? null,
  };
}

export function purchaseOrderProductReferenceSql(itemAlias = "item") {
  if (!/^[a-z_][a-z0-9_]*$/iu.test(itemAlias)) throw new Error("Alias SQL inválido.");
  // The product comes first so the filter reaches the reference view, which has one row per product and currency.
  const productId = `(SELECT product.id FROM catalog.entry AS product
      WHERE product.kind='PRODUCT' AND product.importer IS NULL
        AND product.normalized_code=upper(btrim(${itemAlias}.product_code)))`;
  return `coalesce((SELECT jsonb_agg(jsonb_build_object('currency', reference.currency_code,
      'unitPrice', reference.unit_price::text, 'purchaseOrderNumber', reference.purchase_order_number,
      'observedAt', reference.observed_at) ORDER BY reference.currency_code)
    FROM catalog.product_price_reference AS reference
    WHERE reference.product_id=${productId}), '[]'::jsonb) AS "referencePrices",
  (SELECT jsonb_build_object('currency', reference.currency_code,
      'unitPrice', reference.unit_price::text, 'purchaseOrderNumber', reference.purchase_order_number,
      'observedAt', reference.observed_at)
    FROM catalog.product_price_reference AS reference
    WHERE reference.product_id=${productId}
      AND reference.currency_code=${itemAlias}.currency_code LIMIT 1) AS "priceReference",
  (SELECT description_reference.description
    FROM catalog.product_totvs_description_reference AS description_reference
    WHERE description_reference.product_id=${productId} LIMIT 1) AS "latestTotvsDescription",
  (SELECT description_reference.purchase_order_number
    FROM catalog.product_totvs_description_reference AS description_reference
    WHERE description_reference.product_id=${productId} LIMIT 1) AS "latestTotvsDescriptionPurchaseOrderNumber",
  (SELECT description_reference.observed_at
    FROM catalog.product_totvs_description_reference AS description_reference
    WHERE description_reference.product_id=${productId} LIMIT 1) AS "latestTotvsDescriptionObservedAt"`;
}

export async function lockedPo(client: PoolClient, id: string, scopes: string[]) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT * FROM procurement.purchase_order WHERE id = $1 AND importer = ANY($2::text[]) FOR UPDATE`,
    [id, scopes]);
  if (!result.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "PO não encontrada.");
  return result.rows[0];
}
export function assertPoActive(po: Record<string, unknown>) {
  if (po.lifecycle_status !== "ACTIVE") {
    throw new BusinessError(409, "PO_NOT_ACTIVE", "A PO cancelada, encerrada ou excluída não pode ser alterada ou receber novas alocações.");
  }
}
export async function validatePurchaseRequest(client: PoolClient, id: string | null | undefined, importer: string,
  supplierText?: string | null) {
  if (!id) return null;
  const result = await client.query<Record<string, unknown>>(
    `SELECT request.id,request.importer,request.supplier_text,request.sc_number,request.sc_date,
            request.approval_date,request.requester,request.commercial_plan_received_date,
            supplier.code AS supplier_code
     FROM procurement.purchase_request AS request
     LEFT JOIN catalog.entry AS supplier ON supplier.id=request.supplier_entry_id
     WHERE request.id = $1 AND request.importer = $2
     FOR KEY SHARE OF request`, [id, importer]);
  const request = result.rows[0];
  if (!request) throw new BusinessError(404, "PURCHASE_REQUEST_NOT_FOUND", "SC não encontrada para esta importadora.");
  if (supplierText && normalizedCode(request.supplier_code ?? request.supplier_text) !== normalizedCode(supplierText)) {
    throw new BusinessError(409, "PURCHASE_REQUEST_SUPPLIER_MISMATCH",
      "A SC vinculada tem fornecedor diferente do código informado na PO.");
  }
  return request;
}

export async function resolvePurchaseRequestForCompletePo(client: PoolClient, input: {
  importer: string;
  scNumber: string;
  requester: string;
  scDate: string | null;
  approvalDate: string | null;
  commercialPlanReceivedDate: string | null;
  supplierText: string;
  actor: { issuer: string; subject: string };
  reason: string;
}) {
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO procurement.purchase_request
       (id, importer, sc_number, normalized_sc_number, supplier_text, sc_date,
        commercial_plan_received_date, requester, approval_date, created_by)
     VALUES (gen_random_uuid(), $1, $2::varchar, upper(btrim($2::varchar)), $3, $4, $5, $6, $7, $8)
     ON CONFLICT (importer, normalized_sc_number) DO NOTHING
     RETURNING id`,
    [input.importer, input.scNumber, input.supplierText, input.scDate,
      input.commercialPlanReceivedDate, input.requester, input.approvalDate,
      `${input.actor.issuer}#${input.actor.subject}`]);
  let id = inserted.rows[0]?.id;
  if (id) {
    await record(client, "PURCHASE_REQUEST", id, "PURCHASE_REQUEST", id, "CREATE", null, {
      importer: input.importer, scNumber: input.scNumber, supplierText: input.supplierText,
      scDate: input.scDate, commercialPlanReceivedDate: input.commercialPlanReceivedDate,
      requester: input.requester, approvalDate: input.approvalDate,
    }, input.actor, input.reason);
  } else {
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM procurement.purchase_request
       WHERE importer = $1 AND normalized_sc_number = upper(btrim($2::varchar))`,
      [input.importer, input.scNumber]);
    id = existing.rows[0]?.id;
  }
  if (!id) throw new BusinessError(409, "PURCHASE_REQUEST_RESOLUTION_FAILED", "Não foi possível localizar a SC para esta PO.");
  const purchaseRequest = await validatePurchaseRequest(client, id, input.importer, input.supplierText);
  return { id, purchaseRequest, created: Boolean(inserted.rows[0]?.id) };
}

async function linkPurchaseRequestToPurchaseOrder(client: PoolClient, po: Record<string, unknown>,
  choice: PurchaseRequestChoice, actor: { issuer: string; subject: string }, reason: string) {
  const supplierText = typeof po.supplier_text === "string" ? po.supplier_text.trim() : "";
  if (!supplierText) {
    throw new BusinessError(409, "PO_SUPPLIER_REQUIRED", "Informe o fornecedor da PO antes de vincular a SC.");
  }
  const importer = String(po.importer);
  const resolved = "purchaseRequestId" in choice
    ? { id: choice.purchaseRequestId, created: false,
      purchaseRequest: await validatePurchaseRequest(client, choice.purchaseRequestId, importer, supplierText) }
    : await resolvePurchaseRequestForCompletePo(client, {
      importer, supplierText, actor, reason, ...choice.newPurchaseRequest });
  if (po.purchase_request_id) {
    if (String(po.purchase_request_id) !== resolved.id) {
      throw new BusinessError(409, "PO_ALREADY_HAS_PURCHASE_REQUEST", "Esta PO já tem uma SC vinculada.");
    }
    return { purchaseRequestId: resolved.id, purchaseRequest: resolved.purchaseRequest, created: false, version: null };
  }
  const poId = String(po.id);
  const updated = await client.query<{ version: string }>(
    `UPDATE procurement.purchase_order SET purchase_request_id=$2,version=version+1,updated_at=now()
     WHERE id=$1 RETURNING version::text`, [poId, resolved.id]);
  await record(client, "PURCHASE_ORDER", poId, "PURCHASE_ORDER", poId, "UPDATE",
    { purchaseRequestId: null }, { purchaseRequestId: resolved.id }, actor, reason);
  const scFields = purchaseRequestOperationalFields(resolved.purchaseRequest);
  const scEntries = Object.entries(scFields);
  const sql = scEntries.map(([field], index) => `${commonItemColumns[field]}=$${index + 2}`).join(",");
  const items = await client.query<{ id: string }>(
    `SELECT id FROM procurement.purchase_order_item WHERE purchase_order_id=$1 ORDER BY line_number FOR UPDATE`, [poId]);
  for (const item of items.rows) {
    await client.query(`UPDATE procurement.purchase_order_item SET ${sql},updated_at=now() WHERE id=$1`,
      [item.id, ...scEntries.map(([, value]) => value)]);
    await record(client, "PURCHASE_ORDER", poId, "PURCHASE_ORDER_ITEM", item.id,
      "FOLLOWUP_UPDATE", null, scFields, actor, reason);
  }
  return { purchaseRequestId: resolved.id, purchaseRequest: resolved.purchaseRequest, created: resolved.created,
    version: updated.rows[0]?.version ?? null };
}

type PurchaseRequestItemValues = { scNumber: unknown; scDate: unknown; requester: unknown; approvalDate: unknown;
  commercialPlanReceivedDate: unknown };

export async function syncPurchaseRequestItems(client: PoolClient, purchaseRequestId: string,
  before: PurchaseRequestItemValues, after: PurchaseRequestItemValues, excludedPurchaseOrderId: string | null = null) {
  const syncedItems = await client.query<{ purchase_order_id: string }>(
    `UPDATE procurement.purchase_order_item AS item
     SET sc_number = CASE WHEN item.sc_number IS NOT DISTINCT FROM $2::varchar THEN $7::varchar ELSE item.sc_number END,
         sc_date = CASE WHEN item.sc_date IS NOT DISTINCT FROM $3::date THEN $8::date ELSE item.sc_date END,
         requester = CASE WHEN item.requester IS NOT DISTINCT FROM $4::varchar THEN $9::varchar ELSE item.requester END,
         sc_approval_date = CASE WHEN item.sc_approval_date IS NOT DISTINCT FROM $5::date THEN $10::date ELSE item.sc_approval_date END,
         commercial_plan_received_date = CASE WHEN item.commercial_plan_received_date IS NOT DISTINCT FROM $6::date THEN $11::date ELSE item.commercial_plan_received_date END
     WHERE item.purchase_order_id IN
       (SELECT id FROM procurement.purchase_order WHERE purchase_request_id = $1
          AND ($12::uuid IS NULL OR id <> $12::uuid))
       AND (item.sc_number IS NOT DISTINCT FROM $2::varchar
         OR item.sc_date IS NOT DISTINCT FROM $3::date
         OR item.requester IS NOT DISTINCT FROM $4::varchar
         OR item.sc_approval_date IS NOT DISTINCT FROM $5::date
         OR item.commercial_plan_received_date IS NOT DISTINCT FROM $6::date)
     RETURNING item.purchase_order_id`,
    [purchaseRequestId, before.scNumber, before.scDate, before.requester, before.approvalDate,
      before.commercialPlanReceivedDate, after.scNumber, after.scDate, after.requester, after.approvalDate,
      after.commercialPlanReceivedDate, excludedPurchaseOrderId]);
  for (const poId of new Set(syncedItems.rows.map(item => item.purchase_order_id))) {
    await client.query(
      "UPDATE procurement.purchase_order SET version = version + 1, updated_at = now() WHERE id = $1", [poId]);
  }
}

const purchaseRequestSyncedFields = {
  scDate: ["sc_date", "scDate"], scApprovalDate: ["approval_date", "approvalDate"],
  requester: ["requester", "requester"], commercialPlanReceivedDate: ["commercial_plan_received_date", "commercialPlanReceivedDate"],
} as const;

async function lockedPurchaseRequestValues(client: PoolClient, id: string, importer: string) {
  const result = await client.query<Record<string, string | null>>(
    `SELECT sc_number, sc_date::text AS sc_date, approval_date::text AS approval_date, requester,
            commercial_plan_received_date::text AS commercial_plan_received_date
     FROM procurement.purchase_request WHERE id = $1 AND importer = $2 FOR UPDATE`, [id, importer]);
  if (!result.rows[0]) throw new BusinessError(404, "PURCHASE_REQUEST_NOT_FOUND", "SC não encontrada para esta importadora.");
  return result.rows[0];
}

function changedPurchaseRequestFields(request: Record<string, string | null>, fields: Record<string, unknown>) {
  return (Object.keys(purchaseRequestSyncedFields) as Array<keyof typeof purchaseRequestSyncedFields>)
    .filter(key => key in fields && (fields[key] ?? null) !== (request[purchaseRequestSyncedFields[key][0]] ?? null));
}

export async function assertItemFieldsMatchPurchaseRequest(client: PoolClient, po: Record<string, unknown>,
  fields: Record<string, unknown>) {
  if (!po.purchase_request_id) return;
  const request = await lockedPurchaseRequestValues(client, String(po.purchase_request_id), String(po.importer));
  const scNumberDiffers = "scNumber" in fields && normalizedCode(fields.scNumber) !== normalizedCode(request.sc_number);
  if (scNumberDiffers || changedPurchaseRequestFields(request, fields).length) {
    throw new BusinessError(409, "PURCHASE_REQUEST_FIELDS_SHARED",
      "Os dados da SC valem para todos os produtos da PO. Altere-os em \"Dados compartilhados pelos produtos\".");
  }
}

export async function syncPurchaseRequestFromPurchaseOrder(client: PoolClient, po: Record<string, unknown>,
  fields: Record<string, unknown>, actor: { issuer: string; subject: string }, reason: string) {
  if (!po.purchase_request_id) return false;
  const id = String(po.purchase_request_id);
  const request = await lockedPurchaseRequestValues(client, id, String(po.importer));
  if ("scNumber" in fields && normalizedCode(fields.scNumber) !== normalizedCode(request.sc_number)) {
    throw new BusinessError(409, "PURCHASE_REQUEST_NUMBER_LOCKED",
      "O número da SC vinculada só pode ser alterado no PCM.");
  }
  if ("requester" in fields && !fields.requester && request.requester) {
    throw new BusinessError(409, "PURCHASE_REQUEST_REQUESTER_REQUIRED", "A SC vinculada exige um solicitante.");
  }
  const changed = changedPurchaseRequestFields(request, fields);
  if (!changed.length) return false;
  const linkedOrders = await client.query<{ lifecycle_status: string }>(
    `SELECT id, lifecycle_status FROM procurement.purchase_order
     WHERE purchase_request_id = $1 ORDER BY id FOR UPDATE`, [id]);
  if (linkedOrders.rows.some(linked => linked.lifecycle_status !== "ACTIVE")) {
    throw new BusinessError(409, "PO_NOT_ACTIVE", "A SC não pode ser alterada enquanto estiver vinculada a uma PO cancelada, encerrada ou excluída.");
  }
  const sql = changed.map((key, index) => `${purchaseRequestSyncedFields[key][0]} = $${index + 2}`).join(", ");
  await client.query(`UPDATE procurement.purchase_request SET ${sql}, version = version + 1, updated_at = now()
    WHERE id = $1`, [id, ...changed.map(key => fields[key] ?? null)]);
  const before: PurchaseRequestItemValues = { scNumber: request.sc_number, scDate: request.sc_date,
    requester: request.requester, approvalDate: request.approval_date,
    commercialPlanReceivedDate: request.commercial_plan_received_date };
  const after = { ...before, ...Object.fromEntries(changed.map(key => [purchaseRequestSyncedFields[key][1], fields[key] ?? null])) };
  await record(client, "PURCHASE_REQUEST", id, "PURCHASE_REQUEST", id, "UPDATE", before, after, actor, reason);
  await syncPurchaseRequestItems(client, id, before, after, String(po.id));
  return true;
}
export function checkVersion(row: Record<string, unknown>, expected: string) {
  if (`"${row.version}"` !== expected) {
    throw new BusinessError(409, "VERSION_CONFLICT", "Registro alterado. Recarregue antes de salvar.");
  }
}

type PurchaseOrderReimportRow = {
  externalLineReference: string; productCode: string; description: string;
  orderedQuantity: string; unitPrice: string;
};
type PurchaseOrderReimportCurrentRow = Record<string, unknown> & {
  id: string; external_line_reference: string | null; product_code: string; description: string;
  ordered_quantity: string; unit_price: string | null; currency_code: string | null; source_status: string | null;
};

function reimportLineChanges(current: PurchaseOrderReimportCurrentRow, incoming: PurchaseOrderReimportRow,
  currency: string) {
  const changes: Record<string, { before: string | null; after: string }> = {};
  if (String(current.description) !== incoming.description) {
    changes.description = { before: String(current.description), after: incoming.description };
  }
  if (decimalUnits(String(current.ordered_quantity)) !== decimalUnits(incoming.orderedQuantity)) {
    changes.orderedQuantity = { before: String(current.ordered_quantity), after: incoming.orderedQuantity };
  }
  const samePrice = current.unit_price === null ? false
    : decimalUnits(String(current.unit_price)) === decimalUnits(incoming.unitPrice);
  if (!samePrice) changes.unitPrice = { before: current.unit_price === null ? null : String(current.unit_price), after: incoming.unitPrice };
  if (String(current.currency_code ?? "").trim().toUpperCase() !== currency) {
    changes.currency = { before: current.currency_code === null ? null : String(current.currency_code).trim(), after: currency };
  }
  return changes;
}

const isCancelledItem = (row: PurchaseOrderReimportCurrentRow) =>
  ["CANCELLED", "CANCELED"].includes(String(row.source_status ?? "").toUpperCase());

type PurchaseOrderReplaceRow = PurchaseOrderReimportRow & { unit: string; costCenter: string | null };

export function calculatePurchaseOrderReplacePlan(currentRows: PurchaseOrderReimportCurrentRow[],
  incomingRows: PurchaseOrderReplaceRow[], currency: string) {
  const currentByReference = new Map(currentRows.filter(row => row.external_line_reference)
    .map(row => [String(row.external_line_reference).trim(), row]));
  const incomingReferences = new Set(incomingRows.map(row => row.externalLineReference.trim()));
  const plan = {
    updated: [] as Array<{ itemId: string; externalLineReference: string; productCode: string;
      changes: Record<string, { before: string | null; after: string }> }>,
    added: [] as Array<{ externalLineReference: string; productCode: string }>,
    removed: [] as Array<{ itemId: string; externalLineReference: string; productCode: string }>,
    reactivated: [] as Array<{ itemId: string; externalLineReference: string; productCode: string }>,
    productChanged: [] as Array<{ itemId: string; externalLineReference: string; currentProductCode: string;
      productCode: string }>,
  };
  for (const incoming of incomingRows) {
    const externalLineReference = incoming.externalLineReference.trim();
    const current = currentByReference.get(externalLineReference);
    if (!current) {
      plan.added.push({ externalLineReference, productCode: incoming.productCode });
    } else if (isCancelledItem(current)) {
      plan.reactivated.push({ itemId: current.id, externalLineReference, productCode: incoming.productCode });
    } else if (normalizedCode(current.product_code) !== normalizedCode(incoming.productCode)) {
      plan.productChanged.push({ itemId: current.id, externalLineReference,
        currentProductCode: String(current.product_code), productCode: incoming.productCode });
    } else {
      const changes = reimportLineChanges(current, incoming, currency);
      if (Object.keys(changes).length) {
        plan.updated.push({ itemId: current.id, externalLineReference, productCode: String(current.product_code), changes });
      }
    }
  }
  for (const current of currentRows) {
    if (isCancelledItem(current)) continue;
    const reference = current.external_line_reference ? String(current.external_line_reference).trim() : "";
    if (reference && incomingReferences.has(reference)) continue;
    plan.removed.push({ itemId: current.id, productCode: String(current.product_code),
      externalLineReference: reference || (current.line_number ? `linha ${String(current.line_number)} sem Item` : "item sem Item") });
  }
  return plan;
}

export function calculatePurchaseOrderReimportDiff(currentRows: PurchaseOrderReimportCurrentRow[],
  incomingRows: PurchaseOrderReimportRow[], currency: string) {
  const currentByReference = new Map(currentRows.filter(row => row.external_line_reference)
    .map(row => [String(row.external_line_reference).trim(), row]));
  const incomingByReference = new Map(incomingRows.map(row => [row.externalLineReference.trim(), row]));
  const cancelledReferences = currentRows.filter(row => row.external_line_reference
    && ["CANCELLED", "CANCELED"].includes(String(row.source_status ?? "").toUpperCase())
    && incomingByReference.has(String(row.external_line_reference).trim()))
    .map(row => String(row.external_line_reference));
  const missingReferences = currentRows.filter(row =>
    !["CANCELLED", "CANCELED"].includes(String(row.source_status ?? "").toUpperCase())
    && (!row.external_line_reference || !incomingByReference.has(String(row.external_line_reference).trim())))
    .map(row => row.external_line_reference ? String(row.external_line_reference)
      : row.line_number ? `linha ${String(row.line_number)} sem Item` : "item sem Item");
  const unknownReferences = incomingRows.filter(row => !currentByReference.has(row.externalLineReference.trim()))
    .map(row => row.externalLineReference);
  const productCodeMismatches: Array<{ externalLineReference: string; current: string; incoming: string }> = [];
  const differences: Array<{ externalLineReference: string; productCode: string;
    changes: Record<string, { before: string | null; after: string }> }> = [];

  for (const incoming of incomingRows) {
    const current = currentByReference.get(incoming.externalLineReference.trim());
    if (!current || ["CANCELLED", "CANCELED"].includes(String(current.source_status ?? "").toUpperCase())) continue;
    if (normalizedCode(current.product_code) !== normalizedCode(incoming.productCode)) {
      productCodeMismatches.push({ externalLineReference: incoming.externalLineReference,
        current: String(current.product_code), incoming: incoming.productCode });
      continue;
    }
    const changes = reimportLineChanges(current, incoming, currency);
    if (Object.keys(changes).length) differences.push({ externalLineReference: incoming.externalLineReference,
      productCode: String(current.product_code), changes });
  }
  return { differences, missingReferences, unknownReferences, cancelledReferences, productCodeMismatches,
    canApply: !missingReferences.length && !unknownReferences.length && !cancelledReferences.length
      && !productCodeMismatches.length };
}

function assertPoDeleted(po: Record<string, unknown>) {
  if (po.lifecycle_status !== "DELETED") {
    throw new BusinessError(409, "PO_NOT_DELETED", "Somente uma PO excluída pode ser substituída pela planilha.");
  }
}

async function preparePurchaseOrderReplace(client: PoolClient, po: Record<string, unknown>, body: PurchaseOrderReplaceBody) {
  const currentItems = await client.query<PurchaseOrderReimportCurrentRow>(
    `SELECT * FROM procurement.purchase_order_item WHERE purchase_order_id=$1 ORDER BY line_number FOR UPDATE`, [po.id]);
  const plan = calculatePurchaseOrderReplacePlan(currentItems.rows, body.items, body.currency);
  const blockers: Array<{ code: string; message: string }> = [];
  if (normalizePoNumber(body.header.number) !== normalizePoNumber(String(po.external_number))) {
    blockers.push({ code: "PO_REPLACE_NUMBER_MISMATCH", message: "O número do pedido na planilha não corresponde a esta PO." });
  }
  if (po.source_kind !== "MANUAL_TOTVS_REFERENCE") {
    blockers.push({ code: "PO_REPLACE_UNSUPPORTED_SOURCE", message: "A substituição está disponível para POs cadastradas pelo export TOTVS." });
  }
  if (normalizedCode(po.supplier_text) !== normalizedCode(body.header.supplierCode)) {
    blockers.push({ code: "PO_REPLACE_SUPPLIER_MISMATCH", message: `O fornecedor da planilha (${body.header.supplierCode}) `
      + `é diferente do fornecedor da PO (${String(po.supplier_text ?? "sem fornecedor")}).` });
  }
  const touched = [...plan.removed, ...plan.productChanged];
  if (touched.length) {
    const allocated = await client.query<{ item_id: string }>(
      `SELECT DISTINCT allocation.purchase_order_item_id::text AS item_id FROM procurement.po_item_allocation AS allocation
       WHERE allocation.purchase_order_item_id = ANY($1::uuid[]) AND allocation.status='ACTIVE'`,
      [touched.map(line => line.itemId)]);
    const allocatedIds = new Set(allocated.rows.map(row => row.item_id));
    const references = touched.filter(line => allocatedIds.has(line.itemId)).map(line => line.externalLineReference);
    if (references.length) {
      blockers.push({ code: "PO_REPLACE_ITEM_HAS_ACTIVE_ALLOCATIONS",
        message: `Linhas com IP alocado não podem ser removidas nem trocar de produto: ${references.slice(0, 20).join(", ")}.` });
    }
  }
  const incomingByReference = new Map(body.items.map(item => [item.externalLineReference.trim(), item]));
  const entering = [...plan.added, ...plan.reactivated, ...plan.productChanged]
    .map(line => incomingByReference.get(line.externalLineReference)!);
  const withoutCostCenter = entering.filter(item => !item.costCenter?.trim()).map(item => item.externalLineReference);
  if (withoutCostCenter.length) {
    blockers.push({ code: "PO_REPLACE_COST_CENTER_REQUIRED",
      message: `Informe o centro de custo das linhas que entram na PO: ${withoutCostCenter.slice(0, 20).join(", ")}.` });
  }
  let productNcms = new Map<string, string | null>();
  if (entering.length) {
    try {
      productNcms = await validatePurchaseOrderItems(client, entering.map(item => ({
        productCode: item.productCode, unit: item.unit, costCenter: item.costCenter })));
    } catch (error) {
      if (!(error instanceof BusinessError)) throw error;
      blockers.push({ code: error.code, message: error.message });
    }
  }
  return { plan, blockers, currentItems: currentItems.rows, incomingByReference, productNcms };
}

type PurchaseOrderLifecycleAction = "CANCEL" | "CLOSE" | "REOPEN" | "DELETE" | "REACTIVATE" | "RESTORE";

async function changePurchaseOrderLifecycle(client: PoolClient, id: string, expected: string,
  auth: ReturnType<typeof actorAndScopes>, action: PurchaseOrderLifecycleAction, reason: string) {
  const before = await lockedPo(client, id, auth.scopes);
  checkVersion(before, expected);
  const current = String(before.lifecycle_status);
  let next: string;
  if (action === "REACTIVATE") {
    if (current !== "CANCELLED") throw new BusinessError(409, "PO_NOT_CANCELLED", "Somente uma PO cancelada pode ser reativada.");
    next = "ACTIVE";
  } else if (action === "RESTORE") {
    if (current !== "DELETED") throw new BusinessError(409, "PO_NOT_DELETED", "Somente uma PO excluída pode ser restaurada.");
    next = "ACTIVE";
  } else if (action === "CANCEL" || action === "CLOSE") {
    if (current !== "ACTIVE") throw new BusinessError(409, "PO_NOT_ACTIVE", "Somente uma PO ativa pode ser cancelada ou encerrada.");
    next = action === "CANCEL" ? "CANCELLED" : "CLOSED";
  } else if (action === "REOPEN") {
    if (current !== "CLOSED") throw new BusinessError(409, "PO_NOT_CLOSED", "Somente uma PO encerrada pode ser reaberta.");
    next = "ACTIVE";
  } else {
    if (current === "DELETED") throw new BusinessError(409, "PO_ALREADY_DELETED", "A PO já foi excluída da carteira ativa.");
    next = "DELETED";
  }

  if (action === "CANCEL" || action === "DELETE") {
    const allocations = await client.query<{ has_active_allocations: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM procurement.po_item_allocation allocation
         JOIN procurement.purchase_order_item item ON item.id = allocation.purchase_order_item_id
         WHERE item.purchase_order_id = $1 AND allocation.status = 'ACTIVE'
       ) AS has_active_allocations`, [id]);
    if (allocations.rows[0]?.has_active_allocations) {
      throw new BusinessError(409, "PO_HAS_ACTIVE_ALLOCATIONS",
        "A PO possui alocações ativas. Resolva os vínculos com os IPs antes de cancelar ou excluir a PO.");
    }
  }

  const actor = `${auth.actor.issuer}#${auth.actor.subject}`;
  const updated = await client.query<{ version: string; lifecycle_changed_at: string | null;
    lifecycle_changed_by: string | null; lifecycle_reason: string | null }>(
    `UPDATE procurement.purchase_order SET lifecycle_status = $2::varchar(16),
       lifecycle_changed_at = CASE WHEN $2::varchar(16) = 'ACTIVE' THEN NULL ELSE now() END,
       lifecycle_changed_by = CASE WHEN $2::varchar(16) = 'ACTIVE' THEN NULL ELSE $3 END,
       lifecycle_reason = CASE WHEN $2::varchar(16) = 'ACTIVE' THEN NULL ELSE $4 END,
       version = version + 1, updated_at = now()
     WHERE id = $1 RETURNING version::text, lifecycle_changed_at, lifecycle_changed_by, lifecycle_reason`,
    [id, next, actor, reason]);
  const auditAction = action === "DELETE" ? "SOFT_DELETE" : action;
  const after = { ...before, lifecycle_status: next, lifecycle_changed_at: updated.rows[0].lifecycle_changed_at,
    lifecycle_changed_by: updated.rows[0].lifecycle_changed_by, lifecycle_reason: updated.rows[0].lifecycle_reason,
    version: updated.rows[0].version };
  await record(client, "PURCHASE_ORDER", id, "PURCHASE_ORDER", id, auditAction,
    before, after, auth.actor, reason);
  return { id, lifecycleStatus: next, version: updated.rows[0].version };
}

function purchaseOrderLifecycleHandler(pool: Pool, action: PurchaseOrderLifecycleAction) {
  return async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const id = uuid.safeParse(request.params.id);
    const parsed = purchaseOrderLifecycleReason.safeParse(request.body);
    if (!id.success || !parsed.success) {
      return problem(reply, 400, "INVALID_PO_LIFECYCLE", "Informe um motivo válido para alterar o ciclo da PO.");
    }
    let expected: string; let auth: ReturnType<typeof actorAndScopes>;
    try { expected = versionFrom(request); auth = actorAndScopes(request); }
    catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
    return transaction(pool, reply, client => changePurchaseOrderLifecycle(
      client, id.data, expected, auth, action, parsed.data.reason));
  };
}

type ProcessLifecycleAction = "SOFT_DELETE" | "REACTIVATE" | "RESTORE";

async function processDependencies(client: PoolClient, id: string) {
  const result = await client.query<{ has_active_allocations: boolean; has_active_documents: boolean;
    has_linked_purchase_orders: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM procurement.po_item_allocation
             WHERE process_id = $1 AND status = 'ACTIVE') AS has_active_allocations,
       EXISTS (SELECT 1 FROM imports.process_document
             WHERE process_id = $1 AND status = 'ACTIVE') AS has_active_documents,
       EXISTS (SELECT 1 FROM procurement.process_purchase_order WHERE process_id = $1) AS has_linked_purchase_orders`,
    [id]);
  return result.rows[0] ?? { has_active_allocations: false, has_active_documents: false,
    has_linked_purchase_orders: false };
}

async function changeProcessLifecycle(client: PoolClient, id: string, expected: string,
  auth: ReturnType<typeof actorAndScopes>, action: ProcessLifecycleAction, reason: string) {
  const found = await client.query<Record<string, unknown>>(
    `SELECT * FROM imports.import_process
     WHERE id = $1 AND importer = ANY($2::text[]) FOR UPDATE`, [id, auth.scopes]);
  const process = found.rows[0];
  if (!process) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "IP não encontrado.");
  checkVersion(process, expected);

  const actor = `${auth.actor.issuer}#${auth.actor.subject}`;
  if (action === "SOFT_DELETE") {
    if (process.record_status === "DELETED") {
      throw new BusinessError(409, "PROCESS_ALREADY_DELETED", "Este IP já foi excluído da lista ativa.");
    }
    if (process.lifecycle_status !== "OPEN") {
      throw new BusinessError(409, "PROCESS_CLOSED", "Reabra o IP antes de excluí-lo.");
    }
    const dependencies = await processDependencies(client, id);
    if (dependencies.has_active_allocations || dependencies.has_active_documents
      || dependencies.has_linked_purchase_orders) {
      throw new BusinessError(409, "IP_HAS_DEPENDENCIES",
        "Este IP tem distribuições, documentos ou POs vinculadas. Cancele o IP e encaminhe as POs antes de excluí-lo.");
    }
    const deleted = await client.query<{ version: string; deleted_at: Date }>(
      `UPDATE imports.import_process SET record_status = 'DELETED', deleted_at = now(), deleted_by = $2,
         delete_reason = $3, record_status_before_delete = $4, version = version + 1, updated_at = now()
       WHERE id = $1 RETURNING version::text, deleted_at`,
      [id, actor, reason, process.record_status]);
    const after = { ...process, record_status: "DELETED", deleted_at: deleted.rows[0].deleted_at,
      deleted_by: actor, delete_reason: reason, record_status_before_delete: process.record_status,
      version: deleted.rows[0].version };
    await record(client, "IMPORT_PROCESS", id, "IMPORT_PROCESS", id, "SOFT_DELETE",
      process, after, auth.actor, reason);
    return { id, recordStatus: "DELETED", version: deleted.rows[0].version };
  }

  if (action === "REACTIVATE") {
    if (process.record_status !== "CANCELLED") {
      throw new BusinessError(409, "IP_NOT_CANCELLED", "Somente um IP cancelado pode ser reativado.");
    }
    const dependencies = await processDependencies(client, id);
    if (dependencies.has_active_allocations || dependencies.has_active_documents
      || dependencies.has_linked_purchase_orders) {
      throw new BusinessError(409, "IP_HAS_DEPENDENCIES",
        "Resolva as distribuições, documentos e POs vinculadas antes de reativar este IP.");
    }
    const reactivated = await client.query<{ version: string }>(
      `UPDATE imports.import_process SET record_status = 'ACTIVE', lifecycle_status = 'OPEN',
         logistics_status = NULL, closed_at = NULL, closed_by = NULL, close_reason = NULL,
         version = version + 1, updated_at = now()
       WHERE id = $1 RETURNING version::text`, [id]);
    const after = { ...process, record_status: "ACTIVE", lifecycle_status: "OPEN", logistics_status: null,
      closed_at: null, closed_by: null, close_reason: null, version: reactivated.rows[0].version };
    await record(client, "IMPORT_PROCESS", id, "IMPORT_PROCESS", id, "REACTIVATE",
      process, after, auth.actor, reason);
    return { id, recordStatus: "ACTIVE", version: reactivated.rows[0].version };
  }

  if (process.record_status !== "DELETED") {
    throw new BusinessError(409, "IP_NOT_DELETED", "Somente um IP excluído pode ser restaurado.");
  }
  const restoredStatus = String(process.record_status_before_delete);
  const restored = await client.query<{ version: string }>(
    `UPDATE imports.import_process SET record_status = $2, deleted_at = NULL, deleted_by = NULL,
       delete_reason = NULL, record_status_before_delete = NULL, version = version + 1, updated_at = now()
     WHERE id = $1 RETURNING version::text`, [id, restoredStatus]);
  const after = { ...process, record_status: restoredStatus, deleted_at: null, deleted_by: null,
    delete_reason: null, record_status_before_delete: null, version: restored.rows[0].version };
  await record(client, "IMPORT_PROCESS", id, "IMPORT_PROCESS", id, "RESTORE",
    process, after, auth.actor, reason);
  return { id, recordStatus: restoredStatus, version: restored.rows[0].version };
}

function processLifecycleHandler(pool: Pool, action: ProcessLifecycleAction) {
  return async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const id = uuid.safeParse(request.params.id);
    const parsed = processLifecycleReason.safeParse(request.body);
    if (!id.success || !parsed.success) {
      return problem(reply, 400, "INVALID_PROCESS_LIFECYCLE", "Informe um motivo válido para alterar o ciclo do IP.");
    }
    let expected: string; let auth: ReturnType<typeof actorAndScopes>;
    try { expected = versionFrom(request); auth = actorAndScopes(request); }
    catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
    return transaction(pool, reply, client => changeProcessLifecycle(
      client, id.data, expected, auth, action, parsed.data.reason));
  };
}

export async function registerOperationalRoutes(app: FastifyInstance, pool: Pool): Promise<void> {
  app.get("/api/v1/processes/invoice-duplicates", { config: permissionConfig("processes.write") },
    async (request, reply) => {
      const parsed = invoiceDuplicateQuery.safeParse(request.query);
      if (!parsed.success) return problem(reply, 400, "INVALID_INVOICE_DUPLICATE_QUERY", "Informe os dados da invoice.");
      try { inScope(parsed.data.importer, request.authorizationContext?.importerScopes ?? []); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      const [ipNumbers, existing] = await Promise.all([
        findDuplicateInvoiceIpNumbers(pool, parsed.data.invoiceNumber,
          parsed.data.exporterText, parsed.data.fileSha256, parsed.data.ipNumber),
        pool.query<{ importer: string }>(`SELECT importer FROM imports.import_process
          WHERE normalized_ip_number = upper(btrim($1)) LIMIT 1`, [parsed.data.ipNumber]),
      ]);
      return { ipNumbers, ipReferenceOtherImporter: Boolean(existing.rows[0]
        && existing.rows[0].importer !== parsed.data.importer) };
    });

  app.post("/api/v1/processes/import-invoice", { config: permissionConfig("processes.write") },
    async (request, reply) => {
      const parsed = invoiceImport.safeParse(request.body);
      if (!parsed.success) return problem(reply, 400, "INVALID_INVOICE_IMPORT", "Revise os dados da invoice e as associações de PO.");
      let key: string; let auth: ReturnType<typeof actorAndScopes>;
      try {
        key = keyFrom(request); auth = actorAndScopes(request); inScope(parsed.data.process.importer, auth.scopes);
      } catch (error) {
        if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message);
        throw error;
      }
      const body = parsed.data;
      return transaction(pool, reply, async client => {
        const command = await receipt(client, auth.actor.userId, key, "IP_INVOICE_IMPORT", body);
        if (command.existingId) return { id: command.existingId, replayed: true };
        await setPurchaseOrderObservationActor(client, auth.actor);
        await knownImporter(client, body.process.importer);
        const invoiceImporterCnpj = typeof body.invoice.metadata.importerCnpj === "string"
          ? body.invoice.metadata.importerCnpj.replace(/\D/gu, "") : "";
        const importerCnpj = invoiceImporterCnpj.length === 14 ? await client.query(
          `SELECT 1 FROM catalog.operational_value
           WHERE entity_key = 'IMPORTER' AND value = $1
             AND regexp_replace(coalesce(cnpj, ''), '[^0-9]', '', 'g') = $2`,
          [body.process.importer, invoiceImporterCnpj]) : { rowCount: 0 };
        const confirmImporterCnpjMismatch = body.invoice.metadata.confirmImporterCnpjMismatch === true;
        if (!importerCnpj.rowCount && !confirmImporterCnpjMismatch) {
          throw new BusinessError(409, "INVOICE_IMPORTER_CNPJ_MISMATCH",
            "Confirme a seleção manual quando o CNPJ do cabeçalho não corresponder à importadora selecionada.");
        }
        const invoiceIpReference = typeof body.invoice.metadata.ipNumberFromInvoice === "string"
          ? body.invoice.metadata.ipNumberFromInvoice.trim() : "";
        // The IP of the invoice (phase B1): the IP REF, or the same IP that the Follow Up load keeps without the IPH prefix,
        // which is revised and keeps its number. The screen chooses it with the same rule (invoiceSaveIpNumber).
        const storedIps = invoiceIpReference ? await client.query<{ ip_number: string; record_status: string }>(
          `SELECT ip_number, record_status FROM imports.import_process
           WHERE normalized_ip_number = ANY($1::text[]) AND importer = $2`,
          [[invoiceIpReference.toLocaleUpperCase("en-US"), invoiceIpWithoutPrefix(invoiceIpReference)].filter(Boolean),
            body.process.importer]) : { rows: [] };
        const invoiceIpNumber = invoiceIpReference ? invoiceSaveIpNumber(invoiceIpReference,
          storedIps.rows.map(row => ({ ipNumber: row.ip_number, recordStatus: row.record_status }))) : "";
        if (!invoiceIpNumber || invoiceIpNumber.toLocaleUpperCase("en-US") !== body.process.ipNumber.trim().toLocaleUpperCase("en-US")) {
          throw new BusinessError(400, "INVOICE_IP_REFERENCE_MISMATCH",
            "O IP do processo precisa ser o IP REF do cabeçalho da invoice ou o mesmo IP gravado sem o prefixo IPH.");
        }
        const fileSha256 = body.invoice.metadata.fileSha256;
        if (fileSha256 !== undefined && (typeof fileSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(fileSha256))) {
          throw new BusinessError(400, "INVALID_INVOICE_FILE_HASH", "O SHA-256 do arquivo da invoice é inválido.");
        }
        const invoiceAssignments = z.array(z.object({ itemId: z.uuid(), poNumber: z.string().trim().min(1).max(80),
          sourcePoNumber: z.string().trim().min(1).max(80), poProductCode: z.string().trim().min(1).max(120),
          confirmSupplierMismatch: z.boolean(),
          confirmUnitMismatch: z.boolean().optional(), confirmPriceMismatch: z.boolean().optional(), quantity,
          productCode: z.string().trim().min(1).max(120),
          sourceRow: z.number().int().positive() }).strict())
          .min(1).max(2000).safeParse(body.invoice.metadata.assignments);
        if (!invoiceAssignments.success) throw new BusinessError(400, "INVALID_INVOICE_ASSIGNMENTS", "Revise as associações das linhas da invoice com as POs.");
        const invoiceLines = z.array(z.object({ sourceRow: z.number().int().positive(),
          productCode: z.string().trim().min(1).max(120), quantity, poCell: z.string(),
          amount: nonnegative.optional(), unitPrice: invoiceUnitPrice.optional(),
          ncm: z.string().regex(/^\d{8}$/u).optional(),
          unit: z.string().trim().min(1).max(32).optional(),
          description: z.string().trim().min(1).max(1000).optional() }).passthrough())
          .min(1).max(2000).safeParse(body.invoice.metadata.lines);
        if (!invoiceLines.success) {
          throw new BusinessError(400, "INVALID_INVOICE_LINES",
            invalidInvoiceLinesMessage(body.invoice.metadata.lines, invoiceLines.error.issues));
        }
        if (body.invoice.currency !== "CNY") {
          throw new BusinessError(400, "INVALID_INVOICE_CURRENCY", "A carga de invoice aceita somente CNY.");
        }
        const lineByRow = new Map(invoiceLines.data.map(line => [line.sourceRow, line]));
        if (lineByRow.size !== invoiceLines.data.length) {
          throw new BusinessError(400, "INVALID_INVOICE_LINES", "A invoice contém linhas repetidas.");
        }
        const linesWithAmounts = invoiceLines.data.filter(line => line.amount !== undefined);
        if (linesWithAmounts.length) {
          const lineAmountTotal = linesWithAmounts.reduce((total, line) => total + decimalUnits(line.amount!), 0n);
          if (linesWithAmounts.length !== invoiceLines.data.length
            || absoluteUnits(lineAmountTotal - decimalUnits(body.invoice.amount)) > 1_000_000n) {
            throw new BusinessError(400, "INVOICE_TOTAL_MISMATCH", "O valor da invoice não confere com a soma das linhas.");
          }
        }
        for (const line of invoiceLines.data) {
          if (line.amount === undefined || line.unitPrice === undefined) continue;
          const calculated = (decimalUnits(line.quantity) * priceUnits(line.unitPrice)
            + 500_000_000_000_000_000n) / 1_000_000_000_000_000_000n;
          if (absoluteUnits(calculated - decimalUnits(line.amount)) > 1_100_000n) {
            throw new BusinessError(400, "INVOICE_LINE_AMOUNT_MISMATCH",
              `Linha ${line.sourceRow}: quantidade × preço unitário não confere com o valor.`);
          }
        }
        if (body.invoice.metadata.totalQuantity !== undefined) {
          const totalQuantity = nonnegative.safeParse(body.invoice.metadata.totalQuantity);
          if (!totalQuantity.success || absoluteUnits(invoiceLines.data.reduce((total, line) => total + decimalUnits(line.quantity), 0n)
            - decimalUnits(totalQuantity.data)) > 1n) {
            throw new BusinessError(400, "INVOICE_TOTAL_MISMATCH", "A quantidade total não confere com as linhas.");
          }
        }
        // Phase B2: the lines are those of the audited file; the original lines and the decisions come with them.
        const parsedAudit = invoiceAuditSchema.safeParse(body.invoice.metadata.audit);
        if (!parsedAudit.success) {
          throw new BusinessError(400, "INVALID_INVOICE_AUDIT",
            "Audite a invoice na tela do IP e baixe a invoice auditada antes de confirmar a distribuição.");
        }
        const audit = parsedAudit.data;
        const originalLineByRow = new Map(audit.originalLines.map(line => [line.sourceRow, line]));
        // What the analyst destined from each line; a line without a decision destines its whole quantity.
        const lineDecisions = z.array(z.object({ sourceRow: z.number().int().positive(),
          invoiceQuantity: nonnegative, destinedQuantity: nonnegative, confirmQuantityMismatch: z.boolean(),
          quantityMismatchReason: z.string().trim().max(1000) }).strict())
          .max(2000).optional().safeParse(body.invoice.metadata.lineDecisions);
        if (!lineDecisions.success) throw new BusinessError(400, "INVALID_INVOICE_LINE_DECISIONS", "Revise as quantidades destinadas da invoice.");
        const decisionByRow = new Map((lineDecisions.data ?? []).map(decision => [decision.sourceRow, decision]));
        if (decisionByRow.size !== (lineDecisions.data ?? []).length || [...decisionByRow.values()].some(decision =>
          !lineByRow.has(decision.sourceRow)
          || decimalUnits(decision.invoiceQuantity) !== decimalUnits(lineByRow.get(decision.sourceRow)!.quantity))) {
          throw new BusinessError(400, "INVALID_INVOICE_LINE_DECISIONS", "Revise as quantidades destinadas da invoice.");
        }
        const assignedByRow = new Map<number, bigint>();
        const assignedByRowPo = new Map<string, bigint>();
        for (const assignment of invoiceAssignments.data) {
          const sourceLine = lineByRow.get(assignment.sourceRow);
          const sourcePoNumbers = sourceLine
            ? parseInvoicePoCell(sourceLine.poCell).map(part => normalizePoNumber(part.poNumber)) : [];
          if (!sourceLine || sourceLine.productCode !== assignment.productCode
            || !sourcePoNumbers.includes(normalizePoNumber(assignment.sourcePoNumber))
            || normalizePoNumber(assignment.poNumber) !== normalizePoNumber(assignment.sourcePoNumber)) {
            throw new BusinessError(400, "INVOICE_LINE_MISMATCH",
              `Linha ${assignment.sourceRow} da invoice: a associação não corresponde à PO citada na linha.`);
          }
          // The destination key is the cited PO plus the line code: no item with another code.
          if (assignment.productCode.trim().toLocaleUpperCase("en-US")
            !== assignment.poProductCode.trim().toLocaleUpperCase("en-US")) {
            throw new BusinessError(400, "INVOICE_PRODUCT_CODE_MISMATCH",
              `Linha ${assignment.sourceRow} da invoice: o item da PO precisa ter o mesmo código da linha.`);
          }
          assignedByRow.set(assignment.sourceRow,
            (assignedByRow.get(assignment.sourceRow) ?? 0n) + decimalUnits(assignment.quantity));
          const rowPo = `${assignment.sourceRow}|${normalizePoNumber(assignment.sourcePoNumber)}`;
          assignedByRowPo.set(rowPo, (assignedByRowPo.get(rowPo) ?? 0n) + decimalUnits(assignment.quantity));
        }
        // A split cell cites a quantity for each PO; destining another quantity to a PO is a decision as well. The
        // quantities are those the supplier wrote (the original cell), with the PO changes the audit accepted.
        const rowsWithPartMismatch = new Set<number>();
        for (const line of invoiceLines.data) {
          const citedByPo = invoiceAuditCitedByPo(originalLineByRow.get(line.sourceRow)?.poCell ?? line.poCell,
            audit.decisions.poChanges.filter(change => change.sourceRow === line.sourceRow), decimalUnits);
          if (!citedByPo) continue;
          if ([...citedByPo].some(([po, cited]) => (assignedByRowPo.get(`${line.sourceRow}|${po}`) ?? 0n) !== cited)) {
            rowsWithPartMismatch.add(line.sourceRow);
          }
        }
        for (const line of invoiceLines.data) {
          const decision = decisionByRow.get(line.sourceRow);
          const destined = decimalUnits(decision?.destinedQuantity ?? line.quantity);
          if ((assignedByRow.get(line.sourceRow) ?? 0n) !== destined) {
            throw new BusinessError(400, "INVOICE_LINE_QUANTITY_MISMATCH",
              `Linha ${line.sourceRow} da invoice: as POs não somam a quantidade destinada da linha.`);
          }
          if ((destined !== decimalUnits(line.quantity) || rowsWithPartMismatch.has(line.sourceRow))
            && !(decision?.confirmQuantityMismatch && decision.quantityMismatchReason.length >= 3)) {
            throw new BusinessError(400, "INVOICE_QUANTITY_MISMATCH_UNCONFIRMED",
              `Linha ${line.sourceRow}: confirme e explique a quantidade destinada diferente da invoice.`);
          }
        }
        // For a line destined with 0 the API itself records whether its code exists in the cited PO.
        const zeroRows = invoiceLines.data.filter(line => decimalUnits(decisionByRow.get(line.sourceRow)?.destinedQuantity
          ?? line.quantity) === 0n);
        const citedPoNumbers = (line: { poCell: string }) =>
          parseInvoicePoCell(line.poCell).map(part => normalizePoNumber(part.poNumber));
        const codesInCitedPos = zeroRows.length ? await client.query<{ po: string; code: string }>(
          `SELECT DISTINCT regexp_replace(regexp_replace(upper(po.external_number), '[^A-Z0-9]', '', 'g'), '^PO', '') AS po,
                  upper(btrim(item.product_code)) AS code, true AS invoice_po_code
           FROM procurement.purchase_order po
           JOIN procurement.purchase_order_item item ON item.purchase_order_id = po.id
           WHERE po.importer = $1
             AND regexp_replace(regexp_replace(upper(po.external_number), '[^A-Z0-9]', '', 'g'), '^PO', '') = ANY($2::text[])
             AND upper(btrim(item.product_code)) = ANY($3::text[])`,
          [body.process.importer, [...new Set(zeroRows.flatMap(citedPoNumbers))],
            [...new Set(zeroRows.map(line => line.productCode.trim().toLocaleUpperCase("en-US")))]]) : { rows: [] };
        const savedLineDecisions = (lineDecisions.data ?? []).map(decision => {
          if (decimalUnits(decision.destinedQuantity) !== 0n) return decision;
          const line = lineByRow.get(decision.sourceRow)!;
          const code = line.productCode.trim().toLocaleUpperCase("en-US");
          return { ...decision, codeFoundInPo: citedPoNumbers(line).some(po =>
            codesInCitedPos.rows.some(row => row.po === po && row.code === code)) };
        });
        const auditedLineDecisions = savedLineDecisions
          .filter(decision => decimalUnits(decision.destinedQuantity) !== decimalUnits(decision.invoiceQuantity)
            || rowsWithPartMismatch.has(decision.sourceRow))
          .map(decision => ({ sourceRow: decision.sourceRow, productCode: lineByRow.get(decision.sourceRow)!.productCode,
            invoiceQuantity: decision.invoiceQuantity, destinedQuantity: decision.destinedQuantity,
            quantityMismatchReason: decision.quantityMismatchReason,
            ...("codeFoundInPo" in decision ? { codeFoundInPo: decision.codeFoundInPo } : {}) }));
        const parsedCatalogUpdates = invoiceCatalogUpdates.safeParse(body.invoice.metadata.catalogUpdates ?? { products: [], poItems: [] });
        if (!parsedCatalogUpdates.success) throw new BusinessError(400, "INVALID_INVOICE_CATALOG_UPDATES", "Revise as atualizações de cadastro de produto da invoice.");
        const catalogUpdates = parsedCatalogUpdates.data;
        if (catalogUpdates.poItems?.length) {
          throw new BusinessError(400, "INVOICE_PO_ITEM_UPDATE_NOT_ALLOWED",
            "A invoice não altera a PO. Corrija a PO no Protheus e atualize-a pela planilha TOTVS.");
        }
        const poProductCodes = new Set(invoiceAssignments.data.map(item => item.poProductCode.toLocaleUpperCase("en-US")));
        if (catalogUpdates.products.some(update => !poProductCodes.has(update.productCode.toLocaleUpperCase("en-US")))) {
          throw new BusinessError(400, "INVOICE_CATALOG_UPDATE_MISMATCH", "As atualizações de cadastro precisam ser de produtos destinados por esta invoice.");
        }
        // R7 (phase B2): the product is completed with the audited values of a destined line of it, never with an NCM
        // flagged as not found in the DATABASE.
        const flaggedRows = new Set(audit.decisions.catalogMissing.filter(decision => decision.action === "FLAG")
          .map(decision => decision.sourceRow));
        const destinedRows = new Set(invoiceAssignments.data.map(assignment => assignment.sourceRow));
        const lineText = (line: Record<string, unknown>, field: string) =>
          typeof line[field] === "string" ? String(line[field]).trim() : "";
        for (const update of catalogUpdates.products) {
          const code = update.productCode.trim().toLocaleUpperCase("en-US");
          const productLines = invoiceLines.data.filter(line => destinedRows.has(line.sourceRow)
            && line.productCode.trim().toLocaleUpperCase("en-US") === code);
          if (update.ncmCode !== null && productLines.some(line => flaggedRows.has(line.sourceRow))) {
            throw new BusinessError(400, "INVOICE_FLAGGED_NCM_TO_CATALOG",
              `O produto ${update.productCode} tem NCM sinalizada como não encontrada na DATABASE, e ela não vai para o cadastro.`);
          }
          if (!productLines.some(line => (update.ncmCode === null || lineText(line, "ncm") === update.ncmCode)
            && (update.manufacturer === null || lineText(line, "manufacturer") === update.manufacturer)
            && (update.manufacturerAddress === null || lineText(line, "manufacturerAddress") === update.manufacturerAddress)
            && (update.manufacturerCountry === null || lineText(line, "manufacturerCountry") === update.manufacturerCountry))) {
            throw new BusinessError(400, "INVOICE_CATALOG_UPDATE_MISMATCH",
              `O cadastro do produto ${update.productCode} só recebe os valores auditados de uma linha destinada da invoice.`);
          }
        }
        const aggregated = new Map<string, number>();
        for (const allocation of body.allocations) {
          aggregated.set(allocation.itemId, (aggregated.get(allocation.itemId) ?? 0) + Number(allocation.quantity));
        }
        const assignedTotals = new Map<string, number>();
        for (const assignment of invoiceAssignments.data) {
          assignedTotals.set(assignment.itemId, (assignedTotals.get(assignment.itemId) ?? 0) + Number(assignment.quantity));
        }
        if (assignedTotals.size !== aggregated.size || [...aggregated].some(([itemId, total]) =>
          Math.abs(total - (assignedTotals.get(itemId) ?? Number.NaN)) > 0.00000001)) {
          throw new BusinessError(400, "INVOICE_ALLOCATION_MISMATCH", "As quantidades distribuídas não conferem com as associações da invoice.");
        }
        const exporterText = typeof body.invoice.metadata.exporterText === "string"
          ? body.invoice.metadata.exporterText.trim() : "";
        if (!exporterText || body.process.supplierText?.trim() !== exporterText) {
          throw new BusinessError(400, "INVOICE_EXPORTER_REQUIRED", "O supplier do IP deve corresponder ao campo Exporter da invoice.");
        }
        const duplicateLocks = [
          `invoice-number:${normalizeSupplier(body.invoice.number)}:${normalizeSupplier(exporterText)}`,
          ...(fileSha256 ? [`invoice-file:${fileSha256}`] : []),
        ].sort();
        for (const lock of duplicateLocks) {
          await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [lock]);
        }
        const duplicateIpNumbers = await findDuplicateInvoiceIpNumbers(client, body.invoice.number,
          exporterText, fileSha256, body.process.ipNumber);
        if (duplicateIpNumbers.length && !body.confirmDuplicateInvoice) {
          throw new BusinessError(409, "INVOICE_DUPLICATE_UNCONFIRMED",
            "Esta invoice já está associada a outro IP ativo. Confirme a duplicidade para continuar.", duplicateIpNumbers);
        }
        const matchedItems = await client.query<{ id: string; purchase_order_id: string; number: string; importer: string; lifecycle_status: string; quantity: string; product_code: string; source_status: string | null; unit: string; unit_price: string | null; currency_code: string | null; supplier_entry_id: string | null; supplier_text: string | null; supplier_name: string | null; supplier_code: string | null; exporter_aliases: string[] }>(
          `SELECT item.id, item.purchase_order_id, po.external_number AS number, po.importer, po.lifecycle_status,
                  item.ordered_quantity::text AS quantity, item.product_code, item.source_status,
                  item.unit, item.unit_price::text, item.currency_code,
                  po.supplier_entry_id, po.supplier_text,
                  supplier.name AS supplier_name, supplier.code AS supplier_code,
                  ${exporterAliasesSql} AS exporter_aliases
           FROM procurement.purchase_order_item item JOIN procurement.purchase_order po ON po.id = item.purchase_order_id
           LEFT JOIN catalog.entry supplier ON supplier.id = po.supplier_entry_id
           WHERE item.id = ANY($1::uuid[]) ORDER BY item.id FOR UPDATE OF item, po`, [[...aggregated.keys()]],
        );
        if (matchedItems.rowCount !== aggregated.size || matchedItems.rows.some(item => item.importer !== body.process.importer)) {
          const offending = invoiceAssignments.data.find(assignment => !matchedItems.rows.some(item =>
            item.id === assignment.itemId && item.importer === body.process.importer));
          throw new BusinessError(409, "PO_ITEM_MISMATCH",
            `Linha ${offending?.sourceRow ?? "?"} da invoice: item de PO não encontrado na importadora do IP.`);
        }
        const nonActivePo = matchedItems.rows.find(item => item.lifecycle_status !== "ACTIVE");
        if (nonActivePo) {
          const offending = invoiceAssignments.data.find(assignment => assignment.itemId === nonActivePo.id);
          throw new BusinessError(409, "PO_NOT_ACTIVE",
            `Linha ${offending?.sourceRow ?? "?"} da invoice: PO ${nonActivePo.number} cancelada, encerrada ou excluída.`);
        }
        if (matchedItems.rows.some(item => ["CANCELLED", "CANCELED"].includes(item.source_status?.toUpperCase() ?? ""))) {
          const canceled = matchedItems.rows.find(item => ["CANCELLED", "CANCELED"].includes(item.source_status?.toUpperCase() ?? ""));
          const row = invoiceAssignments.data.find(assignment => assignment.itemId === canceled?.id)?.sourceRow;
          throw new BusinessError(409, "PO_ITEM_MISMATCH", `Linha ${row ?? "?"} da invoice: item cancelado na PO de origem.`);
        }
        const byItemId = new Map(matchedItems.rows.map(item => [item.id, item]));
        const supplierByItemId = new Map(matchedItems.rows.map(item => {
          const sameName = [item.supplier_text, item.supplier_name, item.supplier_code]
            .some(value => normalizeSupplier(value) === normalizeSupplier(exporterText));
          const matchedByAlias = !sameName && exporterMatchesAlias(exporterText, item.exporter_aliases ?? []);
          return [item.id, { supplierEntryId: item.supplier_entry_id, supplierText: item.supplier_text,
            supplierName: item.supplier_name, supplierCode: item.supplier_code,
            matchesExporter: sameName || matchedByAlias, matchedByAlias }];
        }));
        for (const assignment of invoiceAssignments.data) {
          const item = byItemId.get(assignment.itemId);
          if (!item || item.product_code !== assignment.poProductCode
            || normalizePoNumber(item.number) !== normalizePoNumber(assignment.poNumber)
            || normalizePoNumber(item.number) !== normalizePoNumber(assignment.sourcePoNumber)) {
            throw new BusinessError(409, "PO_ITEM_MISMATCH",
              `Linha ${assignment.sourceRow} da invoice: o item selecionado não corresponde à PO e ao produto indicados.`);
          }
          const supplier = supplierByItemId.get(assignment.itemId)!;
          if (!supplier.matchesExporter && !assignment.confirmSupplierMismatch) {
            throw new BusinessError(400, "INVOICE_SUPPLIER_MISMATCH_UNCONFIRMED",
              "Confirme a divergência entre o Exporter da invoice e o fornecedor da PO.");
          }
          const sourceLine = lineByRow.get(assignment.sourceRow);
          if (sourceLine?.unit && item.unit && unitsDiffer(sourceLine.unit, item.unit)
            && assignment.confirmUnitMismatch !== true) {
            throw new BusinessError(400, "INVOICE_UNIT_MISMATCH_UNCONFIRMED",
              `Linha ${assignment.sourceRow}: confirme a divergência de unidade com a PO.`);
          }
          // Every price difference waits for the analyst's acceptance, within the tolerance or above it.
          const priceDifference = sourceLine?.unitPrice && item.unit_price && item.currency_code === "CNY"
            ? invoicePriceDifference(sourceLine.unitPrice, item.unit_price) : null;
          if (priceDifference && assignment.confirmPriceMismatch !== true) {
            throw new BusinessError(400, "INVOICE_PRICE_MISMATCH_UNCONFIRMED",
              `Linha ${assignment.sourceRow}: confirme a divergência de preço com a PO (${priceDifference.percent === null
                ? "PO sem preço" : `${priceDifference.percent}%`}).`);
          }
        }
        // Phase B2: every value the audit changed has its decision and its source, in the latest reference loads.
        const latestLoads = await client.query<{ kind: string; id: string }>(
          `SELECT DISTINCT ON (kind) kind, id FROM catalog.reference_load ORDER BY kind, loaded_at DESC, id DESC`);
        const latestLoad = (kind: string) => latestLoads.rows.find(row => row.kind === kind)?.id ?? null;
        if (audit.references.productDatabaseLoadId !== latestLoad("PRODUCT_DATABASE")
          || audit.references.manufacturerListLoadId !== latestLoad("MANUFACTURER_LIST")) {
          throw new BusinessError(409, "INVOICE_AUDIT_REFERENCE_OUTDATED",
            "A DATABASE ou a lista de fabricantes foi carregada de novo depois da auditoria. Audite a invoice outra vez.");
        }
        const productRows = audit.references.productDatabaseLoadId
          ? await client.query<{ code: string; ncm: string; description: string }>(
            `SELECT upper(btrim(product_code)) AS code, ncm, description FROM catalog.reference_product_row
             WHERE load_id = $1 AND upper(btrim(product_code)) = ANY($2::text[])`,
            [audit.references.productDatabaseLoadId,
              [...new Set(invoiceLines.data.map(line => line.productCode.trim().toLocaleUpperCase("en-US")))]]) : null;
        const referenceRows = [...new Set(audit.decisions.manufacturers.flatMap(decision =>
          decision.referenceRow === null ? [] : [decision.referenceRow]))];
        const manufacturerRows = audit.references.manufacturerListLoadId
          ? await client.query<{ source_row: number; name: string; address: string; country: string }>(
            `SELECT source_row, name, address, country FROM catalog.reference_manufacturer_row
             WHERE load_id = $1 AND source_row = ANY($2::int[])`, [audit.references.manufacturerListLoadId, referenceRows]) : null;
        const itemsByRow = new Map<number, { unitPrice: string | null; currency: string | null }[]>();
        for (const assignment of invoiceAssignments.data) {
          const item = byItemId.get(assignment.itemId)!;
          itemsByRow.set(assignment.sourceRow, [...(itemsByRow.get(assignment.sourceRow) ?? []),
            { unitPrice: item.unit_price, currency: item.currency_code }]);
        }
        const auditCheck = checkInvoiceAudit({ lines: invoiceLines.data, audit,
          countryOfOrigin: typeof body.invoice.metadata.countryOfOrigin === "string" ? body.invoice.metadata.countryOfOrigin : "",
          lineDecisions: decisionByRow,
          products: productRows ? new Map(productRows.rows.map(row => [row.code, { ncm: row.ncm, description: row.description }])) : null,
          manufacturers: manufacturerRows ? new Map(manufacturerRows.rows.map(row => [Number(row.source_row),
            { name: row.name, address: row.address, country: row.country }])) : null,
          itemsByRow });
        if (auditCheck.problem) throw new BusinessError(auditCheck.problem.status, auditCheck.problem.code, auditCheck.problem.detail);
        const supplierIdsForProcess = new Set([...supplierByItemId.values()].map(item => item.supplierEntryId));
        const processSupplierEntryId = [...supplierByItemId.values()].every(item => item.matchesExporter && item.supplierEntryId)
          && supplierIdsForProcess.size === 1 ? [...supplierIdsForProcess][0] : null;
        const invoiceSupplierDivergence = processSupplierEntryId === null;
        const processFieldValues: Array<[string, string | null]> = [["TRANSPORT_MODE", body.process.transportMode],
          ["PORT_LOADING", body.process.portLoading], ["PORT_DISCHARGE", body.process.portDischarge]];
        for (const [entity, value] of processFieldValues) {
          if (value === null) continue;
          const listed = await client.query(
            `SELECT 1 FROM catalog.operational_value WHERE entity_key = $1 AND value = $2 LIMIT 1`, [entity, value]);
          if (!listed.rowCount) {
            throw new BusinessError(400, "INVALID_INVOICE_PROCESS_FIELDS", "Escolha o modal e os portos nas listas do cadastro.");
          }
        }
        const previousProcess = await client.query<Record<string, unknown>>(
          `SELECT * FROM imports.import_process
           WHERE normalized_ip_number = upper(btrim($1)) FOR UPDATE`,
          [body.process.ipNumber]);
        if (previousProcess.rows[0] && previousProcess.rows[0].importer !== body.process.importer) {
          throw new BusinessError(409, "IP_REFERENCE_OTHER_IMPORTER",
            "O IP REF da invoice já pertence a outra importadora.");
        }
        if (previousProcess.rows[0]?.record_status === "DELETED") {
          throw new BusinessError(409, "DELETED_IP_REFERENCE",
            "Este IP foi excluído. Restaure o IP antes de revisar a invoice.");
        }
        const linkedPos = previousProcess.rows[0] ? await client.query<{
          purchase_order_id: string; external_number: string; source_kind: string }>(
          `SELECT link.purchase_order_id, po.external_number, link.source_kind
           FROM procurement.process_purchase_order link
           JOIN procurement.purchase_order po ON po.id = link.purchase_order_id
           WHERE link.process_id = $1 FOR UPDATE OF link`, [previousProcess.rows[0].id]) : { rows: [] };
        const newPoIds = new Set(matchedItems.rows.map(item => item.purchase_order_id));
        const orphanLinks = linkedPos.rows.filter(link => !newPoIds.has(link.purchase_order_id));
        const orphanDecisions = new Map((body.orphanPoDecisions ?? []).map(decision => [decision.purchaseOrderId, decision.action]));
        if (orphanLinks.some(link => !orphanDecisions.has(link.purchase_order_id))) {
          throw new BusinessError(409, "INVOICE_ORPHAN_PO_DECISION_REQUIRED",
            "Escolha manter ou remover cada PO vinculada que ficará sem alocação.");
        }
        if (orphanDecisions.size !== orphanLinks.length) {
          throw new BusinessError(400, "INVALID_INVOICE_ORPHAN_PO_DECISIONS",
            "As decisões de PO não correspondem aos vínculos sem alocação.");
        }
        let processId: string;
        let isRevision = false;
        if (previousProcess.rows[0]) {
          const previous = previousProcess.rows[0];
          checkVersion(previous, versionFrom(request));
          if (previous.record_status === "CANCELLED") {
            throw new BusinessError(409, "CANCELLED_IP_REFERENCE", "Um IP cancelado não pode ser revisado.");
          }
          if (previous.lifecycle_status === "CLOSED") {
            throw new BusinessError(409, "CLOSED_IP_REVISION", "Reabra o IP antes de revisar a invoice.");
          }
          // A revision replaces the allocations, so a shipped IP needs the same confirmation as an allocation change.
          assertShippedChangeConfirmed(previous, { confirmShippedChange: body.confirmShippedChange,
            reason: body.shippedChangeReason ?? portalAutomaticReason });
          isRevision = previous.record_status !== "DRAFT";
          processId = String(previous.id);
          if (isRevision) {
            const dependentDocuments = await client.query(
              `SELECT 1 FROM imports.process_document WHERE process_id = $1 AND status = 'ACTIVE'
                AND kind <> 'INVOICE' AND purchase_order_item_id IS NOT NULL LIMIT 1`, [processId]);
            if (dependentDocuments.rowCount) {
              throw new BusinessError(409, "INVOICE_REVISION_HAS_LINKED_DOCUMENTS", "Revise o documento BL/NF vinculado antes de substituir esta invoice.");
            }
            const oldDocuments = await client.query<Record<string, unknown>>(
              `SELECT * FROM imports.process_document WHERE process_id = $1 AND kind = 'INVOICE' AND status = 'ACTIVE' FOR UPDATE`, [processId]);
            for (const document of oldDocuments.rows) {
              await client.query(`UPDATE imports.process_document SET status = 'CANCELLED', version = version + 1, updated_at = now() WHERE id = $1`, [document.id]);
              await record(client, "IMPORT_PROCESS", processId, "PROCESS_DOCUMENT", String(document.id), "REVISION_CANCEL",
                document, { ...document, status: "CANCELLED" }, auth.actor, "Substituida por nova revisao da invoice.");
            }
            const oldAllocations = await client.query<Record<string, unknown>>(
              `SELECT allocation.*, po.lifecycle_status
               FROM procurement.po_item_allocation allocation
               JOIN procurement.purchase_order_item item ON item.id = allocation.purchase_order_item_id
               JOIN procurement.purchase_order po ON po.id = item.purchase_order_id
               WHERE allocation.process_id = $1 AND allocation.status = 'ACTIVE'
               FOR UPDATE OF allocation, po`, [processId]);
            if (oldAllocations.rows.some(allocation => allocation.lifecycle_status !== "ACTIVE")) {
              throw new BusinessError(409, "PO_NOT_ACTIVE", "Reabra as POs encerradas antes de revisar as alocações da invoice.");
            }
            for (const allocation of oldAllocations.rows) {
              await client.query(`UPDATE procurement.po_item_allocation SET status = 'CANCELLED', version = version + 1, updated_at = now() WHERE id = $1`, [allocation.id]);
              await record(client, "IMPORT_PROCESS", processId, "PO_ITEM_ALLOCATION", String(allocation.id), "REVISION_CANCEL",
                allocation, { ...allocation, status: "CANCELLED" }, auth.actor, "Substituida por nova revisao da invoice.");
            }
          }
          await client.query(
            `UPDATE imports.import_process SET record_status = 'ACTIVE', source_kind = 'CHINA_INVOICE',
               priority = $2, notes = $3, supplier_text = $4,
               supplier_entry_id = $5, incoterm = $6, port_loading = $7, port_discharge = $8,
               invoice_supplier_divergence = $9, transport_mode = $10, version = version + 1, updated_at = now() WHERE id = $1`,
            [processId, body.process.priority, body.process.notes, exporterText, processSupplierEntryId,
              typeof body.invoice.metadata.incoterm === "string" ? body.invoice.metadata.incoterm : null,
              body.process.portLoading, body.process.portDischarge, invoiceSupplierDivergence, body.process.transportMode]);
          await record(client, "IMPORT_PROCESS", processId, "IMPORT_PROCESS", processId, "REVISION", previous,
            { ...body.process, logisticsStatus: previous.logistics_status ?? null, recordStatus: "ACTIVE",
              source: "CHINA_INVOICE", invoiceNumber: body.invoice.number,
              confirmedDuplicateInvoice: Boolean(duplicateIpNumbers.length && body.confirmDuplicateInvoice),
              invoiceImporterCnpj, confirmedImporterCnpjMismatch: confirmImporterCnpjMismatch,
              invoiceSupplierDivergence,
              ...(body.confirmShippedChange && body.shippedChangeReason
                ? { confirmedShippedChange: true, shippedChangeReason: body.shippedChangeReason } : {}) },
            auth.actor, body.process.reason);
        } else {
          processId = randomUUID();
          await client.query(
            `INSERT INTO imports.import_process
             (id,importer,ip_number,normalized_ip_number,priority,notes,source_kind,version,supplier_text,supplier_entry_id,
              incoterm,port_loading,port_discharge,record_status,invoice_supplier_divergence,transport_mode)
             VALUES ($1,$2,$3::text,upper(btrim($3::text)),$4,$5,'CHINA_INVOICE',1,$6,$7,$8,$9,$10,'ACTIVE',$11,$12)`,
            [processId, body.process.importer, body.process.ipNumber, body.process.priority, body.process.notes,
              exporterText, processSupplierEntryId,
              typeof body.invoice.metadata.incoterm === "string" ? body.invoice.metadata.incoterm : null,
              body.process.portLoading, body.process.portDischarge, invoiceSupplierDivergence, body.process.transportMode],
          );
          await record(client, "IMPORT_PROCESS", processId, "IMPORT_PROCESS", processId, "CREATE", null,
            { ...body.process, logisticsStatus: null, recordStatus: "ACTIVE",
              source: "CHINA_INVOICE", invoiceNumber: body.invoice.number,
              confirmedDuplicateInvoice: Boolean(duplicateIpNumbers.length && body.confirmDuplicateInvoice),
              invoiceImporterCnpj, confirmedImporterCnpjMismatch: confirmImporterCnpjMismatch,
              invoiceSupplierDivergence }, auth.actor, body.process.reason);
        }
        for (const link of orphanLinks) {
          const action = orphanDecisions.get(link.purchase_order_id)!;
          if (action === "REMOVE") {
            await client.query(`DELETE FROM procurement.process_purchase_order
              WHERE purchase_order_id = $1 AND process_id = $2`, [link.purchase_order_id, processId]);
          }
          await record(client, "IMPORT_PROCESS", processId, "PROCESS_PURCHASE_ORDER", link.purchase_order_id,
            action, link, { purchaseOrderId: link.purchase_order_id, action, linked: action === "KEEP" },
            auth.actor, body.process.reason);
        }
        const available = await client.query<{ id: string; ordered_quantity: string; allocated_quantity: string }>(
          `SELECT item.id, item.ordered_quantity::text,
             coalesce(sum(allocation.quantity) FILTER (WHERE allocation.status = 'ACTIVE'
               AND process.record_status = 'ACTIVE' AND process.id <> $2), 0)::text AS allocated_quantity
           FROM procurement.purchase_order_item item
           LEFT JOIN procurement.po_item_allocation allocation ON allocation.purchase_order_item_id = item.id
           LEFT JOIN imports.import_process process ON process.id = allocation.process_id
           WHERE item.id = ANY($1::uuid[]) GROUP BY item.id`,
          [[...aggregated.keys()], processId]);
        if (available.rowCount !== aggregated.size || available.rows.some(item =>
          aggregated.get(item.id)! > Number(item.ordered_quantity) - Number(item.allocated_quantity) + 0.00000001)) {
          const insufficient = available.rows.find(item => aggregated.get(item.id)! >
            Number(item.ordered_quantity) - Number(item.allocated_quantity) + 0.00000001);
          const missingId = [...aggregated.keys()].find(id => !available.rows.some(item => item.id === id));
          const row = invoiceAssignments.data.find(assignment => assignment.itemId === (insufficient?.id ?? missingId))?.sourceRow;
          throw new BusinessError(409, "PO_BALANCE_CHANGED",
            `Linha ${row ?? "?"} da invoice: saldo da PO alterado. Revalide POs e saldos e ajuste a distribuição.`);
        }
        for (const item of matchedItems.rows) {
          const allocationId = randomUUID();
          const allocationQuantity = aggregated.get(item.id)!;
          await client.query(
            `INSERT INTO procurement.process_purchase_order (purchase_order_id,process_id,source_kind)
             VALUES ($1,$2,'CHINA_INVOICE') ON CONFLICT DO NOTHING`, [item.purchase_order_id, processId],
          );
          await client.query(
            `INSERT INTO procurement.po_item_allocation (id,purchase_order_item_id,process_id,quantity,notes)
             VALUES ($1,$2,$3,$4,$5)`, [allocationId, item.id, processId, allocationQuantity,
              body.allocations.filter(allocation => allocation.itemId === item.id).map(allocation => allocation.notes).filter(Boolean).join("\n")],
          );
          await record(client, "IMPORT_PROCESS", processId, "PO_ITEM_ALLOCATION", allocationId, "CREATE", null,
            { itemId: item.id, poNumber: item.number, poProductCode: item.product_code, quantity: allocationQuantity,
              invoiceAssignments: invoiceAssignments.data.filter(assignment => assignment.itemId === item.id)
                .map(assignment => ({ sourceRow: assignment.sourceRow, invoiceProductCode: assignment.productCode,
                  exporterText,
                  poSupplierText: supplierByItemId.get(item.id)?.supplierText,
                  poSupplierName: supplierByItemId.get(item.id)?.supplierName,
                  poSupplierCode: supplierByItemId.get(item.id)?.supplierCode,
                  confirmedSupplierMismatch: assignment.confirmSupplierMismatch,
                  supplierMatchedByAlias: supplierByItemId.get(item.id)?.matchedByAlias === true,
                  confirmedUnitMismatch: assignment.confirmUnitMismatch === true,
                  confirmedPriceMismatch: assignment.confirmPriceMismatch === true,
                  ...priceAudit(lineByRow.get(assignment.sourceRow)?.unitPrice, item) })) }, auth.actor, body.process.reason);
        }
        const documentId = randomUUID();
        await client.query(
          `INSERT INTO imports.process_document
           (id,process_id,kind,number,issue_date,amount,currency_code,notes)
           VALUES ($1,$2,'INVOICE',$3,$4,$5,$6,$7)`,
          [documentId, processId, body.invoice.number, body.invoice.issueDate, body.invoice.amount,
            body.invoice.currency, JSON.stringify({ fileName: body.invoice.fileName, ...body.invoice.metadata,
              ...(lineDecisions.data ? { lineDecisions: savedLineDecisions } : {}) })],
        );
        await record(client, "IMPORT_PROCESS", processId, "PROCESS_DOCUMENT", documentId, "CREATE", null,
          { kind: "INVOICE", number: body.invoice.number, issueDate: body.invoice.issueDate,
            amount: body.invoice.amount, currency: body.invoice.currency, fileName: body.invoice.fileName,
            ...(auditedLineDecisions.length ? { lineDecisions: auditedLineDecisions } : {}),
            audit: { auditedFileSha256: audit.auditedFileSha256, auditedFileName: audit.auditedFileName,
              references: audit.references, changedFields: auditCheck.changedFields, decisions: audit.decisions } },
          auth.actor, body.process.reason);
        for (const update of catalogUpdates.products) {
          const found = await client.query<Record<string, unknown>>(
            `SELECT * FROM catalog.entry WHERE kind = 'PRODUCT' AND importer IS NULL
              AND normalized_code = upper(btrim($1)) FOR UPDATE`, [update.productCode]);
          const product = found.rows[0];
          if (!product) throw new BusinessError(409, "PRODUCT_CATALOG_NOT_FOUND", `O produto ${update.productCode} não está no cadastro global de produtos.`);
          // The invoice only completes fields still empty in the catalog; it never overwrites registered data.
          const empty = (column: string) => !String(product[column] ?? "").trim();
          if (![["product_ncm_code", update.ncmCode], ["manufacturer", update.manufacturer],
            ["manufacturer_address", update.manufacturerAddress], ["manufacturer_country", update.manufacturerCountry]]
            .some(([column, value]) => value && empty(String(column)))) continue;
          const updated = await client.query<Record<string, unknown>>(
            `UPDATE catalog.entry SET product_ncm_code = coalesce(nullif(btrim(product_ncm_code), ''), $2),
               manufacturer = coalesce(nullif(btrim(manufacturer), ''), $3),
               manufacturer_address = coalesce(nullif(btrim(manufacturer_address), ''), $4),
               manufacturer_country = coalesce(nullif(btrim(manufacturer_country), ''), $5), version = version + 1,
               updated_by = $6, updated_at = now() WHERE id = $1 RETURNING *`,
            [product.id, update.ncmCode, update.manufacturer, update.manufacturerAddress,
              update.manufacturerCountry, auth.actor.userId]);
          await record(client, "CATALOG_ENTRY", String(product.id), "CATALOG_ENTRY", String(product.id), "UPDATE",
            product, updated.rows[0], auth.actor, body.process.reason);
        }
        await saveReceipt(client, auth.actor.userId, key, command.hash, "IP_INVOICE_IMPORT", processId);
        return { id: processId, documentId, allocations: aggregated.size, ipNumber: body.process.ipNumber,
          revision: isRevision };
      }, 201);
    });

  app.post("/api/v1/purchase-orders/invoice-candidates/batch", { config: permissionConfig("purchase-orders.read") },
    async (request, reply) => {
      const parsed = invoiceCandidateBatch.safeParse(request.body);
      if (!parsed.success) {
        return problem(reply, 400, "INVALID_INVOICE_CANDIDATE_BATCH",
          "Informe a importadora e de uma a duzentas POs da invoice.");
      }
      try { inScope(parsed.data.importer, request.authorizationContext?.importerScopes ?? []); }
      catch (error) {
        if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message);
        throw error;
      }
      const poNumbers = [...new Set(parsed.data.poNumbers)];
      const parameters = [parsed.data.importer, poNumbers, parsed.data.revisingIpNumber || null,
        request.authorizationContext?.importerScopes ?? []];
      const items = await pool.query<Record<string, unknown>>(
        `WITH requested AS (
           SELECT input.source, input.ordinal,
             regexp_replace(regexp_replace(upper(input.source), '[^A-Z0-9]', '', 'g'), '^PO', '') AS normalized
           FROM unnest($2::text[]) WITH ORDINALITY AS input(source, ordinal)
         )
         SELECT requested.source AS "sourcePoNumber",
                item.id, item.line_number AS "lineNumber", item.product_code AS "productCode",
                item.description, item.ordered_quantity::text AS "orderedQuantity", item.unit,
                item.unit_price::text AS "unitPrice", item.currency_code AS currency, item.ncm AS "poNcmCode",
                po.id AS "purchaseOrderId", po.external_number AS "poNumber",
                po.lifecycle_status AS "poStatus",
                po.supplier_entry_id AS "supplierEntryId", po.supplier_text AS "supplierText",
                supplier.name AS "supplierName", supplier.code AS "supplierCode",
                ${exporterAliasesSql} AS "supplierExporterAliases",
                product.id AS "productId", product.name AS "productName",
                product.product_ncm_code AS "productNcmCode", product.manufacturer,
                product.manufacturer_address AS "manufacturerAddress",
                product.manufacturer_country AS "manufacturerCountry",
                (item.ordered_quantity - coalesce(sum(allocation.quantity) FILTER (WHERE allocation.status = 'ACTIVE'
                  AND process.record_status = 'ACTIVE'
                  AND ($3::text IS NULL OR process.normalized_ip_number <> upper(btrim($3)))), 0))::text AS "remainingQuantity"
         FROM requested
         JOIN procurement.purchase_order po
           ON regexp_replace(regexp_replace(upper(po.external_number), '[^A-Z0-9]', '', 'g'), '^PO', '')
             = requested.normalized
         JOIN procurement.purchase_order_item item ON item.purchase_order_id = po.id
         LEFT JOIN catalog.entry supplier ON supplier.id = po.supplier_entry_id
         LEFT JOIN catalog.entry product ON product.kind = 'PRODUCT' AND product.importer IS NULL
           AND product.normalized_code = upper(btrim(item.product_code))
         LEFT JOIN procurement.po_item_allocation allocation ON allocation.purchase_order_item_id = item.id
         LEFT JOIN imports.import_process process ON process.id = allocation.process_id
         WHERE po.importer = $1 AND po.importer = ANY($4::text[]) AND po.lifecycle_status = 'ACTIVE'
           AND upper(coalesce(item.source_status, '')) NOT IN ('CANCELLED','CANCELED')
         GROUP BY requested.source, requested.ordinal, item.id, po.id, supplier.id, product.id
         ORDER BY requested.ordinal, po.normalized_number, item.line_number`, parameters);
      const purchaseOrders = await pool.query<{ sourcePoNumber: string; purchaseOrderId: string | null;
        poStatus: string | null; otherImporters: string[] }>(
        `WITH requested AS (
           SELECT input.source, input.ordinal,
             regexp_replace(regexp_replace(upper(input.source), '[^A-Z0-9]', '', 'g'), '^PO', '') AS normalized
           FROM unnest($2::text[]) WITH ORDINALITY AS input(source, ordinal)
         ), request_context AS (SELECT $3::text AS revising_ip_number)
         SELECT requested.source AS "sourcePoNumber", matching.id AS "purchaseOrderId",
                matching.lifecycle_status AS "poStatus",
                CASE WHEN matching.id IS NULL THEN ARRAY(
                  SELECT DISTINCT other.importer FROM procurement.purchase_order other
                  WHERE other.importer <> $1 AND other.importer = ANY($4::text[])
                    AND other.lifecycle_status <> 'DELETED'
                    AND regexp_replace(regexp_replace(upper(other.external_number), '[^A-Z0-9]', '', 'g'), '^PO', '')
                      = requested.normalized
                  ORDER BY other.importer) ELSE ARRAY[]::text[] END AS "otherImporters"
         FROM requested
         CROSS JOIN request_context
         LEFT JOIN LATERAL (
           SELECT po.id, po.lifecycle_status
           FROM procurement.purchase_order po
           WHERE po.importer = $1 AND po.importer = ANY($4::text[])
             AND regexp_replace(regexp_replace(upper(po.external_number), '[^A-Z0-9]', '', 'g'), '^PO', '')
               = requested.normalized
           ORDER BY (po.lifecycle_status = 'ACTIVE') DESC, po.created_at DESC, po.id
           LIMIT 1
         ) matching ON true
         ORDER BY requested.ordinal`, parameters);
      const itemsByPo = new Map<string, Record<string, unknown>[]>();
      for (const row of items.rows) {
        const { sourcePoNumber, ...item } = row;
        const key = String(sourcePoNumber);
        itemsByPo.set(key, [...(itemsByPo.get(key) ?? []), item]);
      }
      const statusByPo = new Map(purchaseOrders.rows.map(row => [row.sourcePoNumber, row]));
      return { purchaseOrders: poNumbers.map(sourcePoNumber => {
        const status = statusByPo.get(sourcePoNumber);
        return { sourcePoNumber, poExists: Boolean(status?.purchaseOrderId),
          purchaseOrderId: status?.purchaseOrderId ?? null, poStatus: status?.poStatus ?? null,
          otherImporters: status?.otherImporters ?? [], items: itemsByPo.get(sourcePoNumber) ?? [] };
      }) };
    });

  /**
   * PO items of the importer with balance for each invoice product, used to suggest the PO when the cited one
   * cannot take the line. Parameters: $1 importer, $2 product codes, $3 quantities, $4 IP under revision
   * (or null), $5 importer scopes. The web discounts what other invoice parts already took.
   */
  app.post("/api/v1/purchase-orders/invoice-candidates/by-product", { config: permissionConfig("purchase-orders.read") },
    async (request, reply) => {
      const parsed = invoiceCandidateByProduct.safeParse(request.body);
      if (!parsed.success) {
        return problem(reply, 400, "INVALID_INVOICE_CANDIDATE_BY_PRODUCT",
          "Informe a importadora e de um a quinhentos produtos da invoice, com código e quantidade positiva.");
      }
      try { inScope(parsed.data.importer, request.authorizationContext?.importerScopes ?? []); }
      catch (error) {
        if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message);
        throw error;
      }
      const requestKeys = parsed.data.products.map(product => `${product.productCode}\u0000${product.quantity}`);
      const unique = [...new Map(parsed.data.products.map((product, index) => [requestKeys[index], product])).values()];
      const ordinalByKey = new Map(unique.map((product, index) =>
        [`${product.productCode}\u0000${product.quantity}`, index + 1]));
      const result = await pool.query<Record<string, unknown> & { requestOrdinal: unknown }>(
        `WITH requested AS (
           SELECT input.ordinal, input.quantity, upper(btrim(input.product_code)) AS normalized_code
           FROM unnest($2::text[], $3::numeric[]) WITH ORDINALITY AS input(product_code, quantity, ordinal)
         ), candidates AS (
           SELECT item.id, item.purchase_order_id, item.line_number, po.normalized_number,
                  upper(btrim(item.product_code)) AS normalized_code,
                  item.ordered_quantity - coalesce(sum(allocation.quantity) FILTER (WHERE allocation.status = 'ACTIVE'
                    AND process.record_status = 'ACTIVE'
                    AND ($4::text IS NULL OR process.normalized_ip_number <> upper(btrim($4::text)))), 0) AS remaining,
                  coalesce(bool_or(allocation.status = 'ACTIVE' AND process.record_status = 'ACTIVE'
                    AND $4::text IS NOT NULL
                    AND process.normalized_ip_number = upper(btrim($4::text))), false) AS linked
           FROM procurement.purchase_order po
           JOIN procurement.purchase_order_item item ON item.purchase_order_id = po.id
           LEFT JOIN procurement.po_item_allocation allocation ON allocation.purchase_order_item_id = item.id
           LEFT JOIN imports.import_process process ON process.id = allocation.process_id
           WHERE po.importer = $1 AND po.importer = ANY($5::text[]) AND po.lifecycle_status = 'ACTIVE'
             AND upper(coalesce(item.source_status, '')) NOT IN ('CANCELLED','CANCELED')
             AND upper(btrim(item.product_code)) IN (SELECT requested.normalized_code FROM requested)
           GROUP BY item.id, po.id
         ), ranked AS (
           SELECT requested.ordinal, requested.quantity AS requested_quantity, candidate.*,
                  bool_or(candidate.linked) OVER po_window AS po_linked,
                  sum(greatest(candidate.remaining, 0)) OVER po_window AS po_remaining
           FROM requested
           JOIN candidates candidate ON candidate.normalized_code = requested.normalized_code
           WINDOW po_window AS (PARTITION BY requested.ordinal, candidate.purchase_order_id)
         )
         SELECT ranked.ordinal::int AS "requestOrdinal",
                item.id, item.line_number AS "lineNumber", item.product_code AS "productCode",
                item.description, item.ordered_quantity::text AS "orderedQuantity", item.unit,
                item.unit_price::text AS "unitPrice", item.currency_code AS currency, item.ncm AS "poNcmCode",
                po.id AS "purchaseOrderId", po.external_number AS "poNumber",
                po.lifecycle_status AS "poStatus",
                po.supplier_entry_id AS "supplierEntryId", po.supplier_text AS "supplierText",
                supplier.name AS "supplierName", supplier.code AS "supplierCode",
                ${exporterAliasesSql} AS "supplierExporterAliases",
                product.id AS "productId", product.name AS "productName",
                product.product_ncm_code AS "productNcmCode", product.manufacturer,
                product.manufacturer_address AS "manufacturerAddress",
                product.manufacturer_country AS "manufacturerCountry",
                ranked.remaining::text AS "remainingQuantity", ranked.linked AS "linkedToRevisingIp"
         FROM ranked
         JOIN procurement.purchase_order_item item ON item.id = ranked.id
         JOIN procurement.purchase_order po ON po.id = item.purchase_order_id
         LEFT JOIN catalog.entry supplier ON supplier.id = po.supplier_entry_id
         LEFT JOIN catalog.entry product ON product.kind = 'PRODUCT' AND product.importer IS NULL
           AND product.normalized_code = upper(btrim(item.product_code))
         WHERE ranked.remaining > 0
         ORDER BY ranked.ordinal, ranked.po_linked DESC,
           (ranked.po_remaining = ranked.requested_quantity) DESC,
           ranked.normalized_number, ranked.line_number, ranked.id`,
        [parsed.data.importer, unique.map(product => product.productCode),
          unique.map(product => product.quantity), parsed.data.revisingIpNumber || null,
          request.authorizationContext?.importerScopes ?? []]);
      const itemsByOrdinal = new Map<number, Record<string, unknown>[]>();
      for (const { requestOrdinal, ...item } of result.rows) {
        const ordinal = Number(requestOrdinal);
        const items = itemsByOrdinal.get(ordinal) ?? [];
        items.push({ ...item, linkedToRevisingIp: item.linkedToRevisingIp === true });
        itemsByOrdinal.set(ordinal, items);
      }
      return { products: parsed.data.products.map((product, index) => ({
        productCode: product.productCode, quantity: product.quantity,
        items: itemsByOrdinal.get(ordinalByKey.get(requestKeys[index]) ?? 0) ?? [] })) };
    });

  app.get("/api/v1/purchase-orders/invoice-candidates", { config: permissionConfig("purchase-orders.read") },
    async (request, reply) => {
      const parsed = invoiceCandidateQuery.safeParse(request.query);
      if (!parsed.success) return problem(reply, 400, "INVALID_INVOICE_CANDIDATE_QUERY", "Informe importadora, produto e PO da invoice.");
      try { inScope(parsed.data.importer, request.authorizationContext?.importerScopes ?? []); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      const result = await pool.query<Record<string, unknown>>(
        `SELECT item.id, item.line_number AS "lineNumber", item.product_code AS "productCode",
                item.description, item.ordered_quantity::text AS "orderedQuantity", item.unit,
                item.unit_price::text AS "unitPrice", item.currency_code AS currency, item.ncm AS "poNcmCode",
                po.id AS "purchaseOrderId", po.external_number AS "poNumber",
                po.lifecycle_status AS "poStatus",
                po.supplier_entry_id AS "supplierEntryId", po.supplier_text AS "supplierText",
                supplier.name AS "supplierName", supplier.code AS "supplierCode",
                product.id AS "productId", product.name AS "productName",
                product.product_ncm_code AS "productNcmCode", product.manufacturer,
                product.manufacturer_address AS "manufacturerAddress",
                product.manufacturer_country AS "manufacturerCountry",
                (item.ordered_quantity - coalesce(sum(allocation.quantity) FILTER (WHERE allocation.status = 'ACTIVE'
                  AND process.record_status = 'ACTIVE'
                  AND ($4::text IS NULL OR process.normalized_ip_number <> upper(btrim($4)))), 0))::text AS "remainingQuantity"
         FROM procurement.purchase_order_item item
         JOIN procurement.purchase_order po ON po.id = item.purchase_order_id
         LEFT JOIN catalog.entry supplier ON supplier.id = po.supplier_entry_id
         LEFT JOIN catalog.entry product ON product.kind = 'PRODUCT' AND product.importer IS NULL
           AND product.normalized_code = upper(btrim(item.product_code))
         LEFT JOIN procurement.po_item_allocation allocation ON allocation.purchase_order_item_id = item.id
         LEFT JOIN imports.import_process process ON process.id = allocation.process_id
         WHERE po.importer = $1 AND po.importer = ANY($5::text[]) AND po.lifecycle_status = 'ACTIVE'
           AND regexp_replace(regexp_replace(upper(po.external_number), '[^A-Z0-9]', '', 'g'), '^PO', '')
             = regexp_replace(regexp_replace(upper($3), '[^A-Z0-9]', '', 'g'), '^PO', '')
           AND upper(coalesce(item.source_status, '')) NOT IN ('CANCELLED','CANCELED')
           GROUP BY item.id, po.id, supplier.id, product.id
         ORDER BY (upper(btrim(item.product_code)) = upper(btrim($2))) DESC,
           po.normalized_number, item.line_number`,
        [parsed.data.importer, parsed.data.productCode,
          parsed.data.sourcePoNumber, parsed.data.revisingIpNumber || null,
          request.authorizationContext?.importerScopes ?? []],
      );
      const matchingPo = result.rows[0] ? null : await pool.query<{ id: string; lifecycle_status: string }>(
        `SELECT id, lifecycle_status FROM procurement.purchase_order
         WHERE importer = $1 AND importer = ANY($3::text[])
           AND regexp_replace(regexp_replace(upper(external_number), '[^A-Z0-9]', '', 'g'), '^PO', '')
             = regexp_replace(regexp_replace(upper($2), '[^A-Z0-9]', '', 'g'), '^PO', '')
         LIMIT 1`, [parsed.data.importer, parsed.data.sourcePoNumber,
          request.authorizationContext?.importerScopes ?? []]);
      const purchaseOrderId = result.rows[0]?.purchaseOrderId ?? matchingPo?.rows[0]?.id ?? null;
      return { items: result.rows, poExists: purchaseOrderId !== null, purchaseOrderId,
        poStatus: result.rows[0]?.poStatus ?? matchingPo?.rows[0]?.lifecycle_status ?? null };
    });

  app.get<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/operational",
    { config: permissionConfig("purchase-orders.read") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id);
      if (!id.success) return problem(reply, 400, "INVALID_ID", "Identificador inválido.");
      const scopes = request.authorizationContext?.importerScopes ?? [];
      const po = await pool.query<Record<string, unknown>>(
        `SELECT po.id, po.importer, po.external_number AS number, po.lifecycle_status AS "lifecycleStatus",
                po.lifecycle_changed_at AS "lifecycleChangedAt", po.lifecycle_changed_by AS "lifecycleChangedBy",
                po.lifecycle_reason AS "lifecycleReason", po.supplier_entry_id AS "supplierEntryId",
                coalesce(supplier.code, po.supplier_text) AS "supplierText", supplier.name AS "supplierName",
                coalesce(po.order_date, CASE WHEN po.source_kind = 'MANUAL_TOTVS_REFERENCE'
                  THEN (po.created_at AT TIME ZONE 'America/Sao_Paulo')::date END)::text AS "orderDate",
                po.notes, po.demand_type AS "demandType", po.analyst, po.si_number AS "siNumber",
                po.source_kind AS "sourceKind", po.version::text,
                po.created_at AS "createdAt", last_restore.event AS "lastRestore",
                po.purchase_request_id AS "purchaseRequestId",
                CASE WHEN sc.id IS NULL THEN NULL ELSE jsonb_build_object(
                  'id', sc.id, 'scNumber', sc.sc_number, 'supplierEntryId', sc.supplier_entry_id,
                  'supplierText', coalesce(sc_supplier.code, sc.supplier_text), 'supplierName', sc_supplier.name,
                  'scDate', sc.sc_date::text,
                  'commercialPlanReceivedDate', sc.commercial_plan_received_date::text,
                  'requester', sc.requester, 'approvalDate', sc.approval_date::text,
                  'importer', sc.importer) END AS "purchaseRequest"
         FROM procurement.purchase_order po
         LEFT JOIN catalog.entry supplier ON supplier.id = po.supplier_entry_id
         LEFT JOIN procurement.purchase_request sc ON sc.id = po.purchase_request_id
         LEFT JOIN catalog.entry sc_supplier ON sc_supplier.id = sc.supplier_entry_id
         LEFT JOIN LATERAL (
           SELECT jsonb_build_object('at', event.occurred_at, 'by', event.actor_id, 'reason', event.reason) AS event
           FROM audit.purchase_order_operational_history event
           WHERE event.aggregate_id = po.id AND event.entity_type = 'PURCHASE_ORDER' AND event.operation = 'RESTORE'
           ORDER BY event.occurred_at DESC, event.id DESC LIMIT 1) last_restore ON true
         WHERE po.id = $1 AND po.importer = ANY($2::text[])`, [id.data, scopes]);
      if (!po.rows[0]) return problem(reply, 404, "RESOURCE_NOT_FOUND", "PO não encontrada.");
      const items = await pool.query<Record<string, unknown>>(
        `SELECT item.id, item.line_number AS "lineNumber",
                item.external_line_reference AS "externalLineReference",
                item.product_code AS "productCode", item.description,
                item.ordered_quantity::text AS "orderedQuantity", item.unit,
                item.unit_price::text AS "unitPrice", item.currency_code AS currency,
                ${purchaseOrderProductReferenceSql("item")},
                item.necessity_date::text AS "necessityDate", item.sc_date::text AS "scDate", item.priority, item.demand,
                item.requester, item.sc_number AS "scNumber", item.sc_approval_date::text AS "scApprovalDate",
                item.purpose, item.product_group AS "productGroup", to_jsonb(item)->>'item_group' AS "group", item.cost_center AS "costCenter",
                item.draft_po AS "draftPo", item.po_approval_date::text AS "poApprovalDate",
                item.po_sent_date::text AS "poSentDate", item.category, item.ncm, item.remarks,
                item.commercial_plan_received_date::text AS "commercialPlanReceivedDate",
                item.mrp_completed_date::text AS "mrpCompletedDate", item.target_mrp_days AS "targetMrpDays",
                item.target_order_days AS "targetOrderDays", item.target_shipment_days AS "targetShipmentDays",
                item.target_port_days AS "targetPortDays", item.target_transit_days AS "targetTransitDays",
                item.target_customs_days AS "targetCustomsDays",
                item.actual_factory_ship_date::text AS "actualFactoryShipDate",
                item.actual_port_departure_date::text AS "actualPortDepartureDate",
                item.source_kind AS "sourceKind", item.source_status AS "sourceStatus",
                coalesce(sum(a.quantity) FILTER (WHERE a.status = 'ACTIVE'), 0)::text AS "allocatedQuantity",
                CASE WHEN upper(coalesce(item.source_status, '')) IN ('CANCELLED', 'CANCELED') THEN '0'
                     ELSE (item.ordered_quantity - coalesce(sum(a.quantity) FILTER (WHERE a.status = 'ACTIVE'), 0))::text
                END AS "remainingQuantity"
         FROM procurement.purchase_order_item item
         LEFT JOIN procurement.po_item_allocation a ON a.purchase_order_item_id = item.id
         WHERE item.purchase_order_id = $1 GROUP BY item.id ORDER BY item.line_number`, [id.data]);
      const allocations = await pool.query<Record<string, unknown>>(
        `SELECT a.id, a.purchase_order_item_id AS "itemId", a.process_id AS "processId",
                process.ip_number AS "ipNumber", a.quantity::text, a.notes,
                a.factory_ship_date::text AS "factoryShipDate", a.version::text,
                (process.bl_date IS NOT NULL OR process.actual_port_departure_date IS NOT NULL) AS "processShipped"
         FROM procurement.po_item_allocation a
         JOIN procurement.purchase_order_item item ON item.id = a.purchase_order_item_id
         JOIN imports.import_process process ON process.id = a.process_id
         WHERE item.purchase_order_id = $1 AND a.status = 'ACTIVE'
           AND process.importer = ANY($2::text[])
         ORDER BY process.ip_number, a.id`, [id.data, scopes]);
      reply.header("ETag", `"${po.rows[0].version}"`);
      return { ...po.rows[0], items: items.rows, allocations: allocations.rows };
    });

  app.post("/api/v1/purchase-orders", { config: permissionConfig("purchase-orders.write") },
    async (request, reply) => {
      const parsed = createPo.safeParse(request.body);
      if (!parsed.success) return problem(reply, 400, "INVALID_PO", "Revise a PO e seus campos.");
      let key: string; let auth: ReturnType<typeof actorAndScopes>;
      try { key = keyFrom(request); auth = actorAndScopes(request); inScope(parsed.data.importer, auth.scopes); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      const body = parsed.data;
      return transaction(pool, reply, async client => {
        const claim = await receipt(client, auth.actor.userId, key, "PO", body);
        if (claim.existingId) return { id: claim.existingId, replayed: true };
        await knownImporter(client, body.importer);
        assertOrderDateNotFuture(body.orderDate);
        await validateNewPurchaseOrder(client, body, auth.scopes);
        const id = randomUUID();
        const result = await client.query<Record<string, unknown>>(
          `INSERT INTO procurement.purchase_order
           (id,importer,external_number,normalized_number,identity_status,source_kind,version,
            supplier_text,order_date,notes,purchase_request_id,demand_type,analyst,si_number)
           VALUES ($1,$2,$3::text,upper($3::text),'MANUAL_UNVERIFIED','MANUAL_TOTVS_REFERENCE',1,$4,
             COALESCE($10::date, (now() AT TIME ZONE 'America/Sao_Paulo')::date),$5,$6,$7,$8,$9)
           RETURNING id, importer, external_number AS number, order_date::text AS "orderDate", version::text`,
          [id, body.importer, body.number, body.supplierText, body.notes, body.purchaseRequestId ?? null,
            body.demandType || null, body.analyst || null, body.siNumber || null, body.orderDate ?? null]);
        await saveReceipt(client, auth.actor.userId, key, claim.hash, "PO", id);
        await record(client, "PURCHASE_ORDER", id, "PURCHASE_ORDER", id, "CREATE", null,
          { ...body, orderDate: result.rows[0].orderDate }, auth.actor, body.reason);
        return result.rows[0];
      }, 201);
    });

  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/reimport/preview",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id);
      const parsed = purchaseOrderReimportPreviewBody.safeParse(request.body);
      if (!id.success || !parsed.success) return problem(reply, 400, "INVALID_PO_REIMPORT", "Revise a planilha de reimportação.");
      let auth: ReturnType<typeof actorAndScopes>;
      try { auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      const po = await pool.query<Record<string, unknown>>(
        `SELECT * FROM procurement.purchase_order WHERE id=$1 AND importer=ANY($2::text[]) LIMIT 1`, [id.data, auth.scopes]);
      const currentPo = po.rows[0];
      if (!currentPo) return problem(reply, 404, "RESOURCE_NOT_FOUND", "PO não encontrada.");
      if (currentPo.lifecycle_status !== "ACTIVE") return problem(reply, 409, "PO_NOT_ACTIVE", "Somente uma PO ativa pode ser reimportada.");
      if (currentPo.source_kind !== "MANUAL_TOTVS_REFERENCE") {
        return problem(reply, 409, "PO_REIMPORT_UNSUPPORTED_SOURCE", "A reimportação está disponível para POs cadastradas pelo export TOTVS.");
      }
      if (normalizePoNumber(parsed.data.header.number) !== normalizePoNumber(String(currentPo.external_number))) {
        return problem(reply, 409, "PO_REIMPORT_NUMBER_MISMATCH", "O número do pedido na planilha não corresponde a esta PO.");
      }
      const currentItems = await pool.query<PurchaseOrderReimportCurrentRow>(
        `SELECT * FROM procurement.purchase_order_item WHERE purchase_order_id=$1 ORDER BY line_number`, [id.data]);
      return { version: String(currentPo.version), ...calculatePurchaseOrderReimportDiff(
        currentItems.rows, parsed.data.items, parsed.data.currency) };
    });

  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/reimport",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id);
      const parsed = purchaseOrderReimportBody.safeParse(request.body);
      if (!id.success || !parsed.success) return problem(reply, 400, "INVALID_PO_REIMPORT", "Revise a planilha de reimportação.");
      let auth: ReturnType<typeof actorAndScopes>; let expected: string;
      try { auth = actorAndScopes(request); expected = versionFrom(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const currentPo = await lockedPo(client, id.data, auth.scopes);
        assertPoActive(currentPo);
        checkVersion(currentPo, expected);
        if (currentPo.source_kind !== "MANUAL_TOTVS_REFERENCE") {
          throw new BusinessError(409, "PO_REIMPORT_UNSUPPORTED_SOURCE", "A reimportação está disponível para POs cadastradas pelo export TOTVS.");
        }
        if (normalizePoNumber(parsed.data.header.number) !== normalizePoNumber(String(currentPo.external_number))) {
          throw new BusinessError(409, "PO_REIMPORT_NUMBER_MISMATCH", "O número do pedido na planilha não corresponde a esta PO.");
        }
        const currentItems = await client.query<PurchaseOrderReimportCurrentRow>(
          `SELECT * FROM procurement.purchase_order_item WHERE purchase_order_id=$1 ORDER BY line_number FOR UPDATE`, [id.data]);
        const diff = calculatePurchaseOrderReimportDiff(currentItems.rows, parsed.data.items, parsed.data.currency);
        if (diff.cancelledReferences.length) {
          throw new BusinessError(409, "PO_REIMPORT_REMOVED_ITEMS", "A planilha contém itens já removidos desta PO.");
        }
        if (diff.missingReferences.length || diff.unknownReferences.length) {
          throw new BusinessError(409, "PO_REIMPORT_LINE_SET_MISMATCH", "As linhas Item da planilha não correspondem aos itens ativos desta PO.");
        }
        if (diff.productCodeMismatches.length) {
          throw new BusinessError(409, "PO_REIMPORT_PRODUCT_CODE_MISMATCH", "Há código de produto diferente para a mesma linha Item; confira o mapeamento antes de reimportar.");
        }
        if (!diff.differences.length) return { id: id.data, updatedCount: 0, version: String(currentPo.version), differences: [] };
        await setPurchaseOrderObservationActor(client, auth.actor);
        const incomingByReference = new Map(parsed.data.items.map(item => [item.externalLineReference, item]));
        const currentByReference = new Map(currentItems.rows.map(item => [String(item.external_line_reference ?? "").trim(), item]));
        for (const difference of diff.differences) {
          const current = currentByReference.get(difference.externalLineReference)!;
          const incoming = incomingByReference.get(difference.externalLineReference)!;
          const updated = await client.query<Record<string, unknown>>(
            `UPDATE procurement.purchase_order_item SET description=$2, ordered_quantity=$3,
              unit_price=$4, currency_code=$5, updated_at=now() WHERE id=$1 RETURNING *`,
            [current.id, incoming.description, incoming.orderedQuantity, incoming.unitPrice, parsed.data.currency]);
          const after = updated.rows[0] ?? { ...current, description: incoming.description,
            ordered_quantity: incoming.orderedQuantity, unit_price: incoming.unitPrice, currency_code: parsed.data.currency };
          await record(client, "PURCHASE_ORDER", id.data, "PURCHASE_ORDER_ITEM", String(current.id), "UPDATE",
            current, { ...after, sourceFile: { fileName: parsed.data.fileName, fileSha256: parsed.data.fileSha256 } },
            auth.actor, parsed.data.reason);
        }
        const changedPo = await client.query<{ version: string }>(
          `UPDATE procurement.purchase_order SET version=version+1,updated_at=now() WHERE id=$1 RETURNING version::text`, [id.data]);
        return { id: id.data, updatedCount: diff.differences.length,
          version: changedPo.rows[0]?.version ?? String(Number(currentPo.version) + 1), differences: diff.differences };
      });
    });

  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/replace/preview",
    { config: permissionConfig("purchase-orders.lifecycle.manage") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id);
      const parsed = purchaseOrderReplacePreviewBody.safeParse(request.body);
      if (!id.success || !parsed.success) return problem(reply, 400, "INVALID_PO_REPLACE", "Revise a planilha de substituição.");
      let auth: ReturnType<typeof actorAndScopes>;
      try { auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, id.data, auth.scopes);
        assertPoDeleted(po);
        const { plan, blockers } = await preparePurchaseOrderReplace(client, po, parsed.data);
        return { version: String(po.version), ...plan, blockers, canApply: blockers.length === 0 };
      });
    });

  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/replace",
    { config: permissionConfig("purchase-orders.lifecycle.manage") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id);
      const parsed = purchaseOrderReplaceBody.safeParse(request.body);
      if (!id.success || !parsed.success) return problem(reply, 400, "INVALID_PO_REPLACE", "Revise a planilha e o motivo da substituição.");
      let auth: ReturnType<typeof actorAndScopes>; let expected: string;
      try { auth = actorAndScopes(request); expected = versionFrom(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, id.data, auth.scopes);
        checkVersion(po, expected);
        assertPoDeleted(po);
        const body = parsed.data;
        const { plan, blockers, currentItems, incomingByReference, productNcms } =
          await preparePurchaseOrderReplace(client, po, body);
        if (blockers.length) {
          throw new BusinessError(409, "PO_REPLACE_BLOCKED",
            `A substituição foi bloqueada. ${blockers.map(blocker => blocker.message).join(" ")}`);
        }
        await changePurchaseOrderLifecycle(client, id.data, expected, auth, "RESTORE", body.reason);
        const linked = body.purchaseRequest
          ? await linkPurchaseRequestToPurchaseOrder(client, po, body.purchaseRequest, auth.actor, body.reason) : null;
        await setPurchaseOrderObservationActor(client, auth.actor);
        const sourceFile = { fileName: body.fileName, fileSha256: body.fileSha256 };
        const currentById = new Map(currentItems.map(item => [item.id, item]));
        const incomingFor = (reference: string) => incomingByReference.get(reference)!;

        for (const line of plan.updated) {
          const incoming = incomingFor(line.externalLineReference);
          const updated = await client.query<Record<string, unknown>>(
            `UPDATE procurement.purchase_order_item SET description=$2, ordered_quantity=$3,
              unit_price=$4, currency_code=$5, updated_at=now() WHERE id=$1 RETURNING *`,
            [line.itemId, incoming.description, incoming.orderedQuantity, incoming.unitPrice, body.currency]);
          await record(client, "PURCHASE_ORDER", id.data, "PURCHASE_ORDER_ITEM", line.itemId, "UPDATE",
            currentById.get(line.itemId), { ...updated.rows[0], sourceFile }, auth.actor, body.reason);
        }

        const purchaseRequest = linked ? linked.purchaseRequest : po.purchase_request_id ? await validatePurchaseRequest(client,
          String(po.purchase_request_id), String(po.importer), String(po.supplier_text ?? "")) : null;
        const scEntries = Object.entries(purchaseRequestOperationalFields(purchaseRequest));
        let nextLineNumber = Math.max(0, ...currentItems.map(item => Number(item.line_number) || 0)) + 1;
        for (const line of plan.added) {
          const incoming = incomingFor(line.externalLineReference);
          const itemId = randomUUID(); const lineNumber = nextLineNumber++;
          const ncm = productNcms.get(normalizedCode(incoming.productCode)) ?? null;
          await client.query(
            `INSERT INTO procurement.purchase_order_item
             (id,purchase_order_id,line_number,external_line_reference,product_code,description,
              ordered_quantity,unit,unit_price,currency_code,ncm,cost_center)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [itemId, id.data, lineNumber, line.externalLineReference, incoming.productCode, incoming.description,
              incoming.orderedQuantity, incoming.unit, incoming.unitPrice, body.currency, ncm, incoming.costCenter]);
          if (scEntries.length) {
            const sql = scEntries.map(([field], index) => `${commonItemColumns[field]}=$${index + 2}`).join(",");
            await client.query(`UPDATE procurement.purchase_order_item SET ${sql},updated_at=now() WHERE id=$1`,
              [itemId, ...scEntries.map(([, value]) => value)]);
          }
          await record(client, "PURCHASE_ORDER", id.data, "PURCHASE_ORDER_ITEM", itemId, "CREATE", null,
            { ...incoming, lineNumber, currency: body.currency, ncm, ...Object.fromEntries(scEntries), sourceFile },
            auth.actor, body.reason);
        }

        for (const line of plan.removed) {
          const updated = await client.query<Record<string, unknown>>(
            `UPDATE procurement.purchase_order_item SET source_status='CANCELLED',updated_at=now()
              WHERE id=$1 RETURNING *`, [line.itemId]);
          await record(client, "PURCHASE_ORDER", id.data, "PURCHASE_ORDER_ITEM", line.itemId, "REMOVE",
            currentById.get(line.itemId), { ...updated.rows[0], sourceFile }, auth.actor, body.reason);
        }

        for (const line of [...plan.reactivated, ...plan.productChanged]) {
          const incoming = incomingFor(line.externalLineReference);
          const ncm = productNcms.get(normalizedCode(incoming.productCode)) ?? null;
          const updated = await client.query<Record<string, unknown>>(
            `UPDATE procurement.purchase_order_item SET product_code=$2::text,description=$3,ordered_quantity=$4,unit=$5,
              unit_price=$6,currency_code=$7,
              ncm=coalesce($8::text, CASE WHEN upper(btrim(product_code))=upper(btrim($2::text)) THEN ncm END),
              cost_center=coalesce($9::text,cost_center),source_status=NULL,updated_at=now()
             WHERE id=$1 RETURNING *`,
            [line.itemId, incoming.productCode, incoming.description, incoming.orderedQuantity, incoming.unit,
              incoming.unitPrice, body.currency, ncm, incoming.costCenter]);
          await record(client, "PURCHASE_ORDER", id.data, "PURCHASE_ORDER_ITEM", line.itemId, "UPDATE",
            currentById.get(line.itemId), { ...updated.rows[0], sourceFile }, auth.actor, body.reason);
        }

        const changedPo = await client.query<{ version: string }>(
          `UPDATE procurement.purchase_order SET version=version+1,updated_at=now() WHERE id=$1 RETURNING version::text`, [id.data]);
        return { id: id.data, version: changedPo.rows[0]?.version,
          counts: { updated: plan.updated.length, added: plan.added.length, removed: plan.removed.length,
            reactivated: plan.reactivated.length, productChanged: plan.productChanged.length },
          ...(linked ? { purchaseRequestId: linked.purchaseRequestId, purchaseRequestCreated: linked.created } : {}) };
      });
    });

  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/purchase-request",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id);
      const parsed = purchaseOrderPurchaseRequestBody.safeParse(request.body);
      if (!id.success || !parsed.success) {
        return problem(reply, 400, "INVALID_PO_PURCHASE_REQUEST", "Informe o número da SC, o solicitante e o motivo.");
      }
      let auth: ReturnType<typeof actorAndScopes>; let expected: string;
      try { auth = actorAndScopes(request); expected = versionFrom(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, id.data, auth.scopes);
        assertPoActive(po);
        checkVersion(po, expected);
        if (po.purchase_request_id) {
          throw new BusinessError(409, "PO_ALREADY_HAS_PURCHASE_REQUEST", "Esta PO já tem uma SC vinculada.");
        }
        const { reason, ...newPurchaseRequest } = parsed.data;
        const linked = await linkPurchaseRequestToPurchaseOrder(client, po, { newPurchaseRequest }, auth.actor, reason);
        return { purchaseRequestId: linked.purchaseRequestId, created: linked.created, version: linked.version };
      });
    });

  app.patch<{ Params: { id: string } }>("/api/v1/purchase-orders/:id",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id); const parsed = patchPoFields.safeParse(request.body);
      if (!id.success || !parsed.success) return problem(reply, 400, "INVALID_PO", "Revise os campos da PO.");
      let expected: string; let auth: ReturnType<typeof actorAndScopes>;
      try { expected = versionFrom(request); auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const before = await lockedPo(client, id.data, auth.scopes);
        assertPoActive(before);
        checkVersion(before, expected);
        assertOrderDateChangeNotFuture(parsed.data.orderDate, before.order_date);
        const destinationImporter = parsed.data.importer ?? String(before.importer);
        const importerChanged = destinationImporter !== String(before.importer);
        if (importerChanged) {
          await validatePurchaseOrderImporterChange(client, { id: id.data, currentImporter: String(before.importer),
            destinationImporter, number: parsed.data.number, scopes: auth.scopes,
            roles: request.authorizationContext?.roles ?? [] });
        }
        if (before.source_kind !== "MANUAL_TOTVS_REFERENCE"
          && parsed.data.number !== before.external_number) {
          throw new BusinessError(409, "HISTORICAL_IDENTITY", "A identidade da PO histórica exige reconciliação da origem.");
        }
        const purchaseRequestId = parsed.data.purchaseRequestId === undefined
          ? (before.purchase_request_id ? String(before.purchase_request_id) : null) : parsed.data.purchaseRequestId;
        const purchaseRequest = purchaseRequestId ? await validatePurchaseRequest(client, purchaseRequestId,
          destinationImporter, parsed.data.supplierText ?? String(before.supplier_text ?? "")) : null;
        const result = await client.query<Record<string, unknown>>(
          `UPDATE procurement.purchase_order AS po SET supplier_text = $2::text,
            supplier_entry_id = CASE WHEN $2::text IS NULL THEN NULL
              WHEN $2::text IS DISTINCT FROM po.supplier_text THEN (
                SELECT CASE WHEN count(*)=1 THEN min(supplier.id::text)::uuid END
                FROM catalog.entry supplier WHERE supplier.kind='SUPPLIER' AND supplier.importer IS NULL
                  AND (supplier.normalized_code=upper(btrim($2::text))
                    OR upper(btrim(supplier.name))=upper(btrim($2::text))))
              ELSE po.supplier_entry_id END,
            notes = $3, external_number = $4::text, normalized_number = upper($4::text),
            purchase_request_id = CASE WHEN $5::boolean THEN $6::uuid ELSE purchase_request_id END,
            demand_type = CASE WHEN $7::boolean THEN $8::text ELSE demand_type END,
            analyst = CASE WHEN $9::boolean THEN $10::text ELSE analyst END,
            si_number = CASE WHEN $11::boolean THEN $12::text ELSE si_number END,
            order_date = COALESCE($13::date, order_date), importer = $14, version = version + 1, updated_at = now()
           WHERE id = $1 RETURNING id, version::text`,
          [id.data, parsed.data.supplierText, parsed.data.notes, parsed.data.number,
            parsed.data.purchaseRequestId !== undefined, parsed.data.purchaseRequestId ?? null,
            parsed.data.demandType !== undefined, parsed.data.demandType || null,
            parsed.data.analyst !== undefined, parsed.data.analyst || null,
            parsed.data.siNumber !== undefined, parsed.data.siNumber || null, parsed.data.orderDate ?? null,
            destinationImporter]);
        await record(client, "PURCHASE_ORDER", id.data, "PURCHASE_ORDER", id.data, "UPDATE",
          before, { ...parsed.data, orderDate: parsed.data.orderDate ?? before.order_date ?? null }, auth.actor, parsed.data.reason);
        const scFields = purchaseRequestOperationalFields(purchaseRequest);
        const scEntries = Object.entries(scFields);
        if (scEntries.length) {
          const sql = scEntries.map(([field], index) => `${commonItemColumns[field]}=$${index + 2}`).join(",");
          const items = await client.query<{ id: string }>(
            `SELECT id FROM procurement.purchase_order_item WHERE purchase_order_id=$1 ORDER BY line_number FOR UPDATE`, [id.data]);
          for (const item of items.rows) {
            await client.query(`UPDATE procurement.purchase_order_item SET ${sql},updated_at=now() WHERE id=$1`,
              [item.id, ...scEntries.map(([, value]) => value)]);
            await record(client, "PURCHASE_ORDER", id.data, "PURCHASE_ORDER_ITEM", item.id,
              "FOLLOWUP_UPDATE", null, scFields, auth.actor, parsed.data.reason);
          }
        }
        return result.rows[0];
      });
    });

  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/cancel",
    { config: permissionConfig("purchase-orders.write") }, purchaseOrderLifecycleHandler(pool, "CANCEL"));
  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/close",
    { config: permissionConfig("purchase-orders.write") }, purchaseOrderLifecycleHandler(pool, "CLOSE"));
  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/reopen",
    { config: permissionConfig("purchase-orders.write") }, purchaseOrderLifecycleHandler(pool, "REOPEN"));
  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/reactivate",
    { config: permissionConfig("purchase-orders.lifecycle.manage") }, purchaseOrderLifecycleHandler(pool, "REACTIVATE"));
  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/restore",
    { config: permissionConfig("purchase-orders.lifecycle.manage") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id);
      const parsed = purchaseOrderRestoreBody.safeParse(request.body);
      if (!id.success || !parsed.success) {
        return problem(reply, 400, "INVALID_PO_LIFECYCLE", "Informe um motivo válido para alterar o ciclo da PO.");
      }
      let expected: string; let auth: ReturnType<typeof actorAndScopes>;
      try { expected = versionFrom(request); auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const { reason, purchaseRequest } = parsed.data;
        const restored = await changePurchaseOrderLifecycle(client, id.data, expected, auth, "RESTORE", reason);
        if (!purchaseRequest) return restored;
        const po = await lockedPo(client, id.data, auth.scopes);
        const linked = await linkPurchaseRequestToPurchaseOrder(client, po, purchaseRequest, auth.actor, reason);
        return { ...restored, version: linked.version ?? restored.version,
          purchaseRequestId: linked.purchaseRequestId, purchaseRequestCreated: linked.created };
      });
    });
  app.delete<{ Params: { id: string } }>("/api/v1/purchase-orders/:id",
    { config: permissionConfig("purchase-orders.write") }, purchaseOrderLifecycleHandler(pool, "DELETE"));

  app.post<{ Params: { id: string; itemId: string } }>("/api/v1/purchase-orders/:id/items/:itemId/remove",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const poId = uuid.safeParse(request.params.id); const itemId = uuid.safeParse(request.params.itemId);
      const parsed = z.object({ reason: z.string().trim().min(3).max(1000) }).strict().safeParse(request.body);
      if (!poId.success || !itemId.success || !parsed.success) {
        return problem(reply, 400, "INVALID_PO_ITEM_REMOVAL", "Informe um motivo válido para remover o item.");
      }
      let expected: string; let auth: ReturnType<typeof actorAndScopes>;
      try { expected = versionFrom(request); auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, poId.data, auth.scopes);
        assertPoActive(po); checkVersion(po, expected);
        const item = await client.query<PurchaseOrderReimportCurrentRow>(
          `SELECT * FROM procurement.purchase_order_item WHERE id=$1 AND purchase_order_id=$2 FOR UPDATE`,
          [itemId.data, poId.data]);
        const before = item.rows[0];
        if (!before) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "Item não encontrado nesta PO.");
        if (["CANCELLED", "CANCELED"].includes(String(before.source_status ?? "").toUpperCase())) {
          throw new BusinessError(409, "PO_ITEM_ALREADY_REMOVED", "O item já foi removido desta PO.");
        }
        const allocations = await client.query<{ has_active_allocations: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM procurement.po_item_allocation
            WHERE purchase_order_item_id=$1 AND status='ACTIVE') AS has_active_allocations`, [itemId.data]);
        if (allocations.rows[0]?.has_active_allocations) {
          throw new BusinessError(409, "PO_ITEM_HAS_ACTIVE_ALLOCATIONS", "Cancele as alocações ativas do item antes de removê-lo.");
        }
        const updated = await client.query<Record<string, unknown>>(
          `UPDATE procurement.purchase_order_item SET source_status='CANCELLED',updated_at=now()
            WHERE id=$1 RETURNING *`, [itemId.data]);
        const changedPo = await client.query<{ version: string }>(
          `UPDATE procurement.purchase_order SET version=version+1,updated_at=now() WHERE id=$1 RETURNING version::text`, [poId.data]);
        const after = updated.rows[0] ?? { ...before, source_status: "CANCELLED" };
        await record(client, "PURCHASE_ORDER", poId.data, "PURCHASE_ORDER_ITEM", itemId.data, "REMOVE",
          before, after, auth.actor, parsed.data.reason);
        return { id: itemId.data, sourceStatus: "CANCELLED", purchaseOrderVersion: changedPo.rows[0]?.version };
      });
    });

  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/items",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id); const parsed = itemFields.safeParse(request.body);
      if (!id.success || !parsed.success) return problem(reply, 400, "INVALID_ITEM", "Revise o item, quantidade e moeda.");
      let key: string; let auth: ReturnType<typeof actorAndScopes>;
      try { key = keyFrom(request); auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, id.data, auth.scopes);
        assertPoActive(po);
        const claim = await receipt(client, auth.actor.userId, key, "PO_ITEM", { poId: id.data, ...parsed.data });
        if (claim.existingId) return { id: claim.existingId, replayed: true };
        const next = await client.query<{ line_number: number }>(
          `SELECT coalesce(max(line_number),0)::int + 1 AS line_number
           FROM procurement.purchase_order_item WHERE purchase_order_id = $1`, [id.data]);
        const itemId = randomUUID(); const body = parsed.data;
        const productNcms = await validatePurchaseOrderItems(client, [{ productCode: body.productCode, unit: body.unit }]);
        const productNcm = productNcms.get(normalizedCode(body.productCode));
        await setPurchaseOrderObservationActor(client, auth.actor);
        const purchaseRequest = po.purchase_request_id
          ? await validatePurchaseRequest(client, String(po.purchase_request_id), String(po.importer), String(po.supplier_text ?? "")) : null;
        await client.query(
          `INSERT INTO procurement.purchase_order_item
           (id,purchase_order_id,line_number,external_line_reference,product_code,description,
            ordered_quantity,unit,unit_price,currency_code)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [itemId, id.data, next.rows[0].line_number, body.externalLineReference,
            body.productCode, body.description, body.orderedQuantity, body.unit, body.unitPrice, body.currency]);
        if (productNcm) await client.query("UPDATE procurement.purchase_order_item SET ncm=$2 WHERE id=$1", [itemId, productNcm]);
        const scFields = purchaseRequestOperationalFields(purchaseRequest);
        const scEntries = Object.entries(scFields);
        if (scEntries.length) {
          const sql = scEntries.map(([field], index) => `${commonItemColumns[field]}=$${index + 2}`).join(",");
          await client.query(`UPDATE procurement.purchase_order_item SET ${sql},updated_at=now() WHERE id=$1`,
            [itemId, ...scEntries.map(([, value]) => value)]);
          await record(client, "PURCHASE_ORDER", id.data, "PURCHASE_ORDER_ITEM", itemId,
            "FOLLOWUP_UPDATE", null, scFields, auth.actor, body.reason);
        }
        await client.query("UPDATE procurement.purchase_order SET version = version + 1, updated_at = now() WHERE id = $1", [id.data]);
        await saveReceipt(client, auth.actor.userId, key, claim.hash, "PO_ITEM", itemId);
        await record(client, "PURCHASE_ORDER", id.data, "PURCHASE_ORDER_ITEM", itemId, "CREATE",
          null, productNcm ? { ...body, ncm: productNcm } : body, auth.actor, body.reason);
        return { id: itemId, purchaseOrderId: po.id, lineNumber: next.rows[0].line_number };
      }, 201);
    });

  app.patch<{ Params: { id: string; itemId: string } }>("/api/v1/purchase-orders/:id/items/:itemId",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id); const itemId = uuid.safeParse(request.params.itemId);
      const parsed = itemFields.safeParse(request.body);
      if (!id.success || !itemId.success || !parsed.success) return problem(reply, 400, "INVALID_ITEM", "Revise o item.");
      let expected: string; let auth: ReturnType<typeof actorAndScopes>;
      try { expected = versionFrom(request); auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, id.data, auth.scopes); assertPoActive(po); checkVersion(po, expected);
        const found = await client.query<Record<string, unknown>>(
          `SELECT * FROM procurement.purchase_order_item
           WHERE id = $1 AND purchase_order_id = $2 FOR UPDATE`, [itemId.data, id.data]);
        if (!found.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "Item não encontrado nesta PO.");
        const body = parsed.data;
        const productNcms = await validatePurchaseOrderItems(client, [{ productCode: body.productCode, unit: body.unit,
          costCenter: String(found.rows[0].cost_center ?? "") }]);
        const productNcm = productNcms.get(normalizedCode(body.productCode));
        await setPurchaseOrderObservationActor(client, auth.actor);
        await client.query(
          `UPDATE procurement.purchase_order_item SET external_line_reference = $2, product_code = $3,
            description = $4, ordered_quantity = $5, unit = $6, unit_price = $7,
            currency_code = $8, updated_at = now() WHERE id = $1`,
          [itemId.data, body.externalLineReference, body.productCode, body.description,
            body.orderedQuantity, body.unit, body.unitPrice, body.currency]);
        if (productNcm || normalizedCode(body.productCode) !== normalizedCode(found.rows[0].product_code)) {
          await client.query("UPDATE procurement.purchase_order_item SET ncm=$2 WHERE id=$1", [itemId.data, productNcm ?? null]);
        }
        const updated = await client.query<{ version: string }>(
          `UPDATE procurement.purchase_order SET version = version + 1, updated_at = now()
           WHERE id = $1 RETURNING version::text`, [id.data]);
        await record(client, "PURCHASE_ORDER", id.data, "PURCHASE_ORDER_ITEM", itemId.data, "UPDATE",
          found.rows[0], productNcm ? { ...body, ncm: productNcm } : body, auth.actor, body.reason);
        return { id: itemId.data, purchaseOrderVersion: updated.rows[0].version };
      });
    });

  app.post("/api/v1/processes", { config: permissionConfig("processes.write") },
    async (request, reply) => {
      const parsed = createProcess.safeParse(request.body);
      if (!parsed.success) return problem(reply, 400, "INVALID_PROCESS", "Revise o IP.");
      let key: string; let auth: ReturnType<typeof actorAndScopes>;
      try { key = keyFrom(request); auth = actorAndScopes(request); inScope(parsed.data.importer, auth.scopes); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      const body = parsed.data;
      return transaction(pool, reply, async client => {
        const claim = await receipt(client, auth.actor.userId, key, "IP", body);
        if (claim.existingId) return { id: claim.existingId, replayed: true };
        await knownImporter(client, body.importer);
        const deletedReference = await client.query<{ id: string }>(
          `SELECT id FROM imports.import_process
           WHERE normalized_ip_number = upper(btrim($1)) AND importer = $2 AND record_status = 'DELETED'`,
          [body.ipNumber, body.importer]);
        if (deletedReference.rowCount) {
          throw new BusinessError(409, "DELETED_IP_REFERENCE",
            "Este número pertence a um IP excluído. Restaure o IP antes de reutilizar o número.");
        }
        const id = randomUUID();
        await client.query(
          `INSERT INTO imports.import_process
           (id,importer,ip_number,normalized_ip_number,logistics_status,priority,notes,source_kind,version,supplier_text)
           VALUES ($1,$2,$3::text,upper($3::text),$4,$5,$6,'MANUAL',1,$7)`,
          [id, body.importer, body.ipNumber, body.logisticsStatus, body.priority, body.notes, body.supplierText]);
        await saveReceipt(client, auth.actor.userId, key, claim.hash, "IP", id);
        await record(client, "IMPORT_PROCESS", id, "IMPORT_PROCESS", id, "CREATE", null, body, auth.actor, body.reason);
        return { id, ipNumber: body.ipNumber, version: "1" };
      }, 201);
    });

  app.delete<{ Params: { id: string } }>("/api/v1/processes/:id",
    { config: permissionConfig("processes.write") }, processLifecycleHandler(pool, "SOFT_DELETE"));

  app.post<{ Params: { id: string } }>("/api/v1/processes/:id/reactivate",
    { config: permissionConfig("processes.lifecycle.manage") }, processLifecycleHandler(pool, "REACTIVATE"));

  app.post<{ Params: { id: string } }>("/api/v1/processes/:id/restore",
    { config: permissionConfig("processes.lifecycle.manage") }, processLifecycleHandler(pool, "RESTORE"));

  app.post<{ Params: { id: string } }>("/api/v1/processes/:id/close",
    { config: permissionConfig("processes.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id);
      const parsed = closeProcess.safeParse(request.body);
      if (!id.success || !parsed.success) {
        return problem(reply, 400, "INVALID_CLOSURE", "Informe uma justificativa para encerrar o IP.");
      }
      let expected: string; let auth: ReturnType<typeof actorAndScopes>;
      try { expected = versionFrom(request); auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const found = await client.query<Record<string, unknown>>(
          `SELECT * FROM imports.import_process
           WHERE id = $1 AND importer = ANY($2::text[]) FOR UPDATE`, [id.data, auth.scopes]);
        if (!found.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "IP não encontrado.");
        checkVersion(found.rows[0], expected);
        if (found.rows[0].record_status !== "ACTIVE") throw new BusinessError(409, "IP_NOT_ACTIVE", "Only active IPs can be closed.");
        if (found.rows[0].lifecycle_status === "CLOSED") {
          throw new BusinessError(409, "PROCESS_ALREADY_CLOSED", "Este IP já está encerrado.");
        }
        const actor = `${auth.actor.issuer}#${auth.actor.subject}`;
        const closed = await client.query<{ version: string; closed_at: Date }>(
          `UPDATE imports.import_process SET lifecycle_status = 'CLOSED', closed_at = now(),
             closed_by = $2, close_reason = $3, version = version + 1, updated_at = now()
           WHERE id = $1 RETURNING version::text, closed_at`,
          [id.data, actor, parsed.data.reason]);
        await record(client, "IMPORT_PROCESS", id.data, "IMPORT_PROCESS", id.data, "CLOSE",
          found.rows[0], { lifecycleStatus: "CLOSED", closedBy: actor, reason: parsed.data.reason },
          auth.actor, parsed.data.reason);
        return { id: id.data, lifecycleStatus: "CLOSED", version: closed.rows[0].version,
          closedAt: closed.rows[0].closed_at };
      });
    });

  app.post<{ Params: { id: string } }>("/api/v1/processes/:id/reopen",
    { config: permissionConfig("processes.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id);
      const parsed = closeProcess.safeParse(request.body);
      if (!id.success || !parsed.success) {
        return problem(reply, 400, "INVALID_REOPEN", "Informe uma justificativa para reabrir o IP.");
      }
      let expected: string; let auth: ReturnType<typeof actorAndScopes>;
      try { expected = versionFrom(request); auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const found = await client.query<Record<string, unknown>>(
          `SELECT * FROM imports.import_process
           WHERE id = $1 AND importer = ANY($2::text[]) FOR UPDATE`, [id.data, auth.scopes]);
        if (!found.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "IP não encontrado.");
        checkVersion(found.rows[0], expected);
        if (found.rows[0].record_status !== "ACTIVE") throw new BusinessError(409, "IP_NOT_ACTIVE", "Only active IPs can be reopened.");
        if (found.rows[0].lifecycle_status !== "CLOSED") {
          throw new BusinessError(409, "PROCESS_NOT_CLOSED", "Este IP não está encerrado.");
        }
        const reopened = await client.query<{ version: string }>(
          `UPDATE imports.import_process SET lifecycle_status = 'OPEN', closed_at = NULL,
             closed_by = NULL, close_reason = NULL, version = version + 1, updated_at = now()
           WHERE id = $1 RETURNING version::text`, [id.data]);
        await record(client, "IMPORT_PROCESS", id.data, "IMPORT_PROCESS", id.data, "REOPEN",
          found.rows[0], { lifecycleStatus: "OPEN", reason: parsed.data.reason },
          auth.actor, parsed.data.reason);
        return { id: id.data, lifecycleStatus: "OPEN", version: reopened.rows[0].version };
      });
    });

  app.post<{ Params: { id: string } }>("/api/v1/processes/:id/cancel",
    { config: permissionConfig("processes.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id);
      const parsed = cancelProcess.safeParse(request.body);
      if (!id.success || !parsed.success) return problem(reply, 400, "INVALID_PROCESS_CANCELLATION", "Revise o destino das POs e o motivo do cancelamento.");
      let expected: string; let auth: ReturnType<typeof actorAndScopes>;
      try { expected = versionFrom(request); auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const found = await client.query<Record<string, unknown>>(
          `SELECT * FROM imports.import_process WHERE id = $1 AND importer = ANY($2::text[]) FOR UPDATE`,
          [id.data, auth.scopes]);
        const process = found.rows[0];
        if (!process) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "IP nÃ£o encontrado.");
        checkVersion(process, expected);
        if (process.record_status === "DELETED") {
          throw new BusinessError(409, "DELETED_IP_REFERENCE", "Restaure o IP antes de encaminhar POs ou alterar seu estado.");
        }
        if (process.record_status === "CANCELLED") throw new BusinessError(409, "PROCESS_ALREADY_CANCELLED", "Este IP jÃ¡ foi cancelado.");
        if (process.lifecycle_status !== "OPEN") throw new BusinessError(409, "PROCESS_CLOSED", "Reabra o IP antes de cancelar e encaminhar suas POs.");
        const links = await client.query<{ purchase_order_id: string; number: string; lifecycle_status: string }>(
          `SELECT po.id AS purchase_order_id, po.external_number AS number, po.lifecycle_status
           FROM procurement.process_purchase_order link
           JOIN procurement.purchase_order po ON po.id = link.purchase_order_id
           WHERE link.process_id = $1 AND po.importer = $2 ORDER BY po.normalized_number FOR UPDATE OF po`,
          [id.data, process.importer]);
        if (links.rows.some(link => link.lifecycle_status === "CLOSED")) {
          throw new BusinessError(409, "PO_NOT_ACTIVE", "Reabra as POs encerradas antes de cancelar e encaminhar este IP.");
        }
        const supplied = new Set(parsed.data.purchaseOrders.map(item => item.purchaseOrderId));
        const current = new Set(links.rows.map(item => item.purchase_order_id));
        if (supplied.size !== parsed.data.purchaseOrders.length || supplied.size !== current.size
          || [...current].some(poId => !supplied.has(poId))) {
          throw new BusinessError(409, "CANCELLATION_PO_LIST_CHANGED", "A lista de POs do IP mudou. Recarregue antes de cancelar.");
        }
        const newDestinations = new Map<string, string>();
        for (const route of parsed.data.purchaseOrders) {
          if (route.destinationType === "EXISTING") {
            if (route.processId === id.data) throw new BusinessError(400, "INVALID_CANCELLATION_DESTINATION", "Escolha outro IP como destino.");
            const target = await client.query<Record<string, unknown>>(
              `SELECT id, importer, record_status, lifecycle_status FROM imports.import_process
               WHERE id = $1 AND importer = $2 AND importer = ANY($3::text[]) FOR UPDATE`,
              [route.processId, process.importer, auth.scopes]);
            if (target.rows[0]?.record_status === "DELETED") {
              throw new BusinessError(409, "DELETED_IP_REFERENCE", "O IP de destino foi excluído. Restaure-o antes de encaminhar POs.");
            }
            if (!target.rows[0] || target.rows[0].record_status === "CANCELLED" || target.rows[0].lifecycle_status !== "OPEN") {
              throw new BusinessError(409, "INVALID_CANCELLATION_DESTINATION", "O IP de destino nÃ£o existe, estÃ¡ encerrado ou cancelado.");
            }
          } else if (route.destinationType === "NEW") {
            const normalized = route.ipNumber.trim().toLocaleUpperCase("en-US");
            if (normalized === String(process.normalized_ip_number).trim().toLocaleUpperCase("en-US")) {
              throw new BusinessError(400, "INVALID_CANCELLATION_DESTINATION", "O novo IP precisa ter outro IP REF.");
            }
            newDestinations.set(normalized, route.ipNumber.trim());
          }
        }
        const preexistingNewIps = await client.query<{ normalized_ip_number: string }>(
          `SELECT normalized_ip_number FROM imports.import_process
           WHERE normalized_ip_number = ANY($1::text[])`, [[...newDestinations.keys()]]);
        if (preexistingNewIps.rowCount) throw new BusinessError(409, "IP_REFERENCE_CONFLICT", "Um dos IP REF informados jÃ¡ existe. Selecione o IP existente como destino.");

        const documents = await client.query<Record<string, unknown>>(
          `SELECT * FROM imports.process_document WHERE process_id = $1 AND status = 'ACTIVE' FOR UPDATE`, [id.data]);
        for (const document of documents.rows) {
          await client.query(`UPDATE imports.process_document SET status = 'CANCELLED', version = version + 1, updated_at = now() WHERE id = $1`, [document.id]);
          await record(client, "IMPORT_PROCESS", id.data, "PROCESS_DOCUMENT", String(document.id), "CANCEL", document,
            { ...document, status: "CANCELLED" }, auth.actor, parsed.data.reason);
        }
        const allocations = await client.query<Record<string, unknown>>(
          `SELECT * FROM procurement.po_item_allocation WHERE process_id = $1 AND status = 'ACTIVE' FOR UPDATE`, [id.data]);
        for (const allocation of allocations.rows) {
          await client.query(`UPDATE procurement.po_item_allocation SET status = 'CANCELLED', version = version + 1, updated_at = now() WHERE id = $1`, [allocation.id]);
          await record(client, "IMPORT_PROCESS", id.data, "PO_ITEM_ALLOCATION", String(allocation.id), "CANCEL",
            allocation, { ...allocation, status: "CANCELLED" }, auth.actor, parsed.data.reason);
        }
        await client.query(
          `UPDATE imports.import_process SET record_status = 'CANCELLED', logistics_status = 'CANCELLED',
             version = version + 1, updated_at = now() WHERE id = $1`, [id.data]);
        await record(client, "IMPORT_PROCESS", id.data, "IMPORT_PROCESS", id.data, "CANCEL", process,
          { recordStatus: "CANCELLED", logisticsStatus: "CANCELLED" }, auth.actor, parsed.data.reason);
        for (const link of links.rows) {
          await record(client, "IMPORT_PROCESS", id.data, "PROCESS_PURCHASE_ORDER", link.purchase_order_id, "UNLINK",
            { purchaseOrderId: link.purchase_order_id, poNumber: link.number }, null, auth.actor, parsed.data.reason);
        }
        await client.query(`DELETE FROM procurement.process_purchase_order WHERE process_id = $1`, [id.data]);

        const destinationIds = new Map<string, string>();
        for (const [normalized, ipNumber] of newDestinations) {
          const destinationId = randomUUID();
          const destinationSupplierEntryId = process.supplier_entry_id ? String(process.supplier_entry_id) : null;
          const destinationSupplierText = destinationSupplierEntryId ? process.supplier_text : null;
          await client.query(
            `INSERT INTO imports.import_process
             (id,importer,ip_number,normalized_ip_number,logistics_status,priority,notes,source_kind,version,supplier_text,supplier_entry_id,record_status)
             VALUES ($1,$2,$3,$4,NULL,NULL,$5,'CANCELLATION_TRANSFER',1,$6,$7,'DRAFT')`,
            [destinationId, process.importer, ipNumber, normalized,
              `Criado no cancelamento do IP ${process.ip_number}; aguardando invoice.`,
              destinationSupplierText, destinationSupplierEntryId]);
          destinationIds.set(normalized, destinationId);
          await record(client, "IMPORT_PROCESS", destinationId, "IMPORT_PROCESS", destinationId, "CREATE", null,
            { ipNumber, recordStatus: "DRAFT", source: "CANCELLATION_TRANSFER", sourceProcessId: id.data }, auth.actor, parsed.data.reason);
        }
        let linkedPoCount = 0;
        for (const route of parsed.data.purchaseOrders) {
          const targetId = route.destinationType === "EXISTING" ? route.processId
            : route.destinationType === "NEW" ? destinationIds.get(route.ipNumber.trim().toLocaleUpperCase("en-US")) : undefined;
          if (!targetId) continue;
          await client.query(
            `INSERT INTO procurement.process_purchase_order (purchase_order_id,process_id,source_kind)
             VALUES ($1,$2,'CANCELLATION_TRANSFER') ON CONFLICT DO NOTHING`, [route.purchaseOrderId, targetId]);
          linkedPoCount += 1;
          await record(client, "IMPORT_PROCESS", targetId, "PROCESS_PURCHASE_ORDER", route.purchaseOrderId, "TRANSFER", null,
            { purchaseOrderId: route.purchaseOrderId, sourceProcessId: id.data }, auth.actor, parsed.data.reason);
        }
        return { id: id.data, status: "CANCELLED", releasedAllocations: allocations.rowCount,
          linkedPurchaseOrders: linkedPoCount, createdDraftIps: destinationIds.size };
      });
    });

  app.patch<{ Params: { id: string } }>("/api/v1/processes/:id",
    { config: permissionConfig("processes.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id); const parsed = updateProcessFields.safeParse(request.body);
      if (!id.success || !parsed.success) return problem(reply, 400, "INVALID_PROCESS", "Revise o IP.");
      let expected: string; let auth: ReturnType<typeof actorAndScopes>;
      try {
        expected = versionFrom(request); auth = actorAndScopes(request);
        if (parsed.data.importer !== undefined) inScope(parsed.data.importer, auth.scopes);
      }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const found = await client.query<Record<string, unknown>>(
          `SELECT * FROM imports.import_process WHERE id = $1 AND importer = ANY($2::text[]) FOR UPDATE`,
          [id.data, auth.scopes]);
        if (!found.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "IP não encontrado.");
        checkVersion(found.rows[0], expected);
        if (found.rows[0].record_status !== "ACTIVE") throw new BusinessError(409, "IP_NOT_ACTIVE", "Draft or cancelled IPs cannot be edited here.");
        if (found.rows[0].lifecycle_status === "CLOSED") {
          throw new BusinessError(409, "PROCESS_CLOSED", "Reabra o IP antes de editar seus dados.");
        }
        const body = { ...parsed.data, importer: parsed.data.importer ?? String(found.rows[0].importer) };
        if (body.importer !== found.rows[0].importer) {
          if (found.rows[0].source_kind !== "MANUAL") {
            throw new BusinessError(409, "HISTORICAL_IMPORTER", "A importadora do IP histórico exige reconciliação da origem.");
          }
          await knownImporter(client, body.importer);
          const references = await client.query(
            `SELECT EXISTS (SELECT 1 FROM procurement.process_purchase_order WHERE process_id = $1)
                 OR EXISTS (SELECT 1 FROM procurement.po_item_allocation WHERE process_id = $1)
                 OR EXISTS (SELECT 1 FROM costs.process_cost WHERE process_id = $1)
                 OR EXISTS (SELECT 1 FROM imports.process_document WHERE process_id = $1)
                 OR EXISTS (SELECT 1 FROM migration.source_row
                   WHERE sheet_name = 'Pré Embarque'
                     AND btrim(raw_values->>'F') = $2
                     AND upper(btrim(raw_values->>'AB')) = upper(btrim($3))) AS has_references`,
            [id.data, found.rows[0].importer, found.rows[0].ip_number]);
          if (references.rows[0]?.has_references) {
            throw new BusinessError(409, "PROCESS_IMPORTER_REFERENCES", "Remova ou reconcilie os vínculos com POs, distribuições e custos antes de alterar a importadora.");
          }
        }
        if (found.rows[0].source_kind !== "MANUAL" && body.ipNumber !== found.rows[0].ip_number) {
          throw new BusinessError(409, "HISTORICAL_IDENTITY", "A identidade do IP histórico exige reconciliação da origem.");
        }
        if (["CANCELLED", "CANCELED"].includes(body.logisticsStatus?.toUpperCase() ?? "")) {
          throw new BusinessError(409, "GUIDED_CANCELLATION_REQUIRED", "Use o cancelamento guiado do IP para liberar e encaminhar as POs.");
        }
        const updated = await client.query<{ version: string }>(
          `UPDATE imports.import_process SET importer = $2, logistics_status = $3, priority = $4,
            notes = $5, ip_number = $6::text, normalized_ip_number = upper($6::text), supplier_text = $7,
            version = version + 1, updated_at = now()
           WHERE id = $1 RETURNING version::text`,
          [id.data, body.importer, body.logisticsStatus, body.priority, body.notes, body.ipNumber,
            body.supplierText ?? found.rows[0].supplier_text ?? null]);
        await record(client, "IMPORT_PROCESS", id.data, "IMPORT_PROCESS", id.data, "UPDATE",
          found.rows[0], body, auth.actor, body.reason);
        return { id: id.data, version: updated.rows[0].version };
      });
    });

  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/allocations",
    { config: permissionConfig("processes.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id); const parsed = createAllocation.safeParse(request.body);
      if (!id.success || !parsed.success) return problem(reply, 400, "INVALID_ALLOCATION", "Revise item, IP e quantidade.");
      let key: string; let auth: ReturnType<typeof actorAndScopes>;
      try { key = keyFrom(request); auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      const body = parsed.data;
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, id.data, auth.scopes);
        assertPoActive(po);
        const claim = await receipt(client, auth.actor.userId, key, "ALLOCATION", { poId: id.data, ...body });
        if (claim.existingId) return { id: claim.existingId, replayed: true };
        const item = await client.query(
          `SELECT id FROM procurement.purchase_order_item
           WHERE id = $1 AND purchase_order_id = $2
             AND upper(coalesce(source_status, '')) NOT IN ('CANCELLED', 'CANCELED')`,
          [body.itemId, id.data]);
        const process = await client.query(
          `SELECT id, bl_date, actual_port_departure_date FROM imports.import_process WHERE id = $1 AND importer = $2
           AND importer = ANY($3::text[])
            AND lifecycle_status = 'OPEN' AND record_status = 'ACTIVE'
           AND upper(coalesce(logistics_status, '')) NOT IN ('CANCELLED', 'CANCELED')
           FOR UPDATE`,
          [body.processId, po.importer, auth.scopes]);
        if (!item.rowCount || !process.rowCount) {
          throw new BusinessError(404, "RESOURCE_NOT_FOUND", "Item ou IP não pertence a esta importadora.");
        }
        assertShippedChangeConfirmed(process.rows[0], body);
        const allocationId = randomUUID();
        await client.query(
          `INSERT INTO procurement.po_item_allocation
           (id,purchase_order_item_id,process_id,quantity,notes,factory_ship_date)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [allocationId, body.itemId, body.processId, body.quantity, body.notes, body.factoryShipDate ?? null]);
        await client.query(
          `INSERT INTO procurement.process_purchase_order (purchase_order_id,process_id,source_kind)
           VALUES ($1,$2,'OPERATIONAL') ON CONFLICT DO NOTHING`, [id.data, body.processId]);
        await client.query("UPDATE procurement.purchase_order SET version = version + 1, updated_at = now() WHERE id = $1", [id.data]);
        await saveReceipt(client, auth.actor.userId, key, claim.hash, "ALLOCATION", allocationId);
        await record(client, "PURCHASE_ORDER", id.data, "PO_ITEM_ALLOCATION", allocationId, "CREATE",
          null, body, auth.actor, body.reason);
        return { id: allocationId, version: "1" };
      }, 201);
    });

  app.patch<{ Params: { id: string; allocationId: string } }>(
    "/api/v1/purchase-orders/:id/allocations/:allocationId",
    { config: permissionConfig("processes.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id);
      const allocationId = uuid.safeParse(request.params.allocationId);
      const parsed = updateAllocation.safeParse(request.body);
      if (!id.success || !allocationId.success || !parsed.success) {
        return problem(reply, 400, "INVALID_ALLOCATION", "Revise a quantidade.");
      }
      let expected: string; let auth: ReturnType<typeof actorAndScopes>;
      try { expected = versionFrom(request); auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, id.data, auth.scopes); assertPoActive(po);
        const found = await client.query<Record<string, unknown>>(
          `SELECT a.* FROM procurement.po_item_allocation a
           JOIN procurement.purchase_order_item item ON item.id = a.purchase_order_item_id
           JOIN imports.import_process process ON process.id = a.process_id
           WHERE a.id = $1 AND item.purchase_order_id = $2 AND a.status = 'ACTIVE'
             AND process.lifecycle_status = 'OPEN' AND process.record_status = 'ACTIVE' FOR UPDATE OF a, process`,
          [allocationId.data, id.data]);
        if (!found.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "Distribuição não encontrada ou IP encerrado.");
        checkVersion(found.rows[0], expected);
        const body = parsed.data;
        if (body.quantity !== undefined && decimalKey(body.quantity) !== decimalKey(found.rows[0].quantity)) {
          const process = await client.query<Record<string, unknown>>(
            `SELECT bl_date, actual_port_departure_date FROM imports.import_process WHERE id = $1`, [found.rows[0].process_id]);
          assertShippedChangeConfirmed(process.rows[0], body);
        }
        const updated = await client.query<{ version: string }>(
          `UPDATE procurement.po_item_allocation SET
            quantity = coalesce($2, quantity), notes = coalesce($3, notes),
            factory_ship_date = CASE WHEN $4::boolean THEN $5::date ELSE factory_ship_date END,
            version = version + 1, updated_at = now() WHERE id = $1 RETURNING version::text`,
          [allocationId.data, body.quantity ?? null, body.notes ?? null,
            body.factoryShipDate !== undefined, body.factoryShipDate ?? null]);
        await client.query("UPDATE procurement.purchase_order SET version = version + 1, updated_at = now() WHERE id = $1", [id.data]);
        await record(client, "PURCHASE_ORDER", id.data, "PO_ITEM_ALLOCATION", allocationId.data,
          "UPDATE", found.rows[0], body, auth.actor, body.reason);
        return { id: allocationId.data, version: updated.rows[0].version };
      });
    });

  app.delete<{ Params: { id: string; allocationId: string } }>(
    "/api/v1/purchase-orders/:id/allocations/:allocationId",
    { config: permissionConfig("processes.write") }, async (request, reply) => {
      const id = uuid.safeParse(request.params.id);
      const allocationId = uuid.safeParse(request.params.allocationId);
      const parsed = cancelAllocation.safeParse(request.body);
      if (!id.success || !allocationId.success || !parsed.success) {
        return problem(reply, 400, "INVALID_ALLOCATION", "Informe uma justificativa para cancelar a distribuição.");
      }
      let expected: string; let auth: ReturnType<typeof actorAndScopes>;
      try { expected = versionFrom(request); auth = actorAndScopes(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, id.data, auth.scopes); assertPoActive(po);
        const found = await client.query<Record<string, unknown>>(
          `SELECT a.* FROM procurement.po_item_allocation a
           JOIN procurement.purchase_order_item item ON item.id = a.purchase_order_item_id
           JOIN imports.import_process process ON process.id = a.process_id
           WHERE a.id = $1 AND item.purchase_order_id = $2 AND a.status = 'ACTIVE'
             AND process.lifecycle_status = 'OPEN' AND process.record_status = 'ACTIVE' FOR UPDATE OF a, process`,
          [allocationId.data, id.data]);
        if (!found.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "Distribuição não encontrada ou IP encerrado.");
        checkVersion(found.rows[0], expected);
        const process = await client.query<Record<string, unknown>>(
          `SELECT bl_date, actual_port_departure_date FROM imports.import_process WHERE id = $1`, [found.rows[0].process_id]);
        assertShippedChangeConfirmed(process.rows[0], parsed.data);
        await client.query(
          `UPDATE procurement.po_item_allocation SET status = 'CANCELLED',
            version = version + 1, updated_at = now() WHERE id = $1`, [allocationId.data]);
        await client.query(
          `DELETE FROM procurement.process_purchase_order link
           WHERE link.purchase_order_id = $1 AND link.process_id = $2
             AND link.source_kind = 'OPERATIONAL'
             AND NOT EXISTS (
               SELECT 1 FROM procurement.po_item_allocation a
               JOIN procurement.purchase_order_item item ON item.id = a.purchase_order_item_id
               WHERE item.purchase_order_id = $1 AND a.process_id = $2 AND a.status = 'ACTIVE'
             )`, [id.data, found.rows[0].process_id]);
        await client.query("UPDATE procurement.purchase_order SET version = version + 1, updated_at = now() WHERE id = $1", [id.data]);
        await record(client, "PURCHASE_ORDER", id.data, "PO_ITEM_ALLOCATION", allocationId.data,
          "CANCEL", found.rows[0], { status: "CANCELLED",
            ...(parsed.data.confirmShippedChange ? { confirmShippedChange: true } : {}) }, auth.actor, parsed.data.reason);
        return { id: allocationId.data, status: "CANCELLED" };
      });
    });
}
