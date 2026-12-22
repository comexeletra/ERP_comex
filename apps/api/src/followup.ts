import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { permissionConfig } from "./authorization.js";
import { loadE2eTargetSets } from "./e2e-targets.js";
import { calculateFollowup, calculateIpPlan, calculateProcess, checkShipmentDates, invoiceTotals } from "./followup-calculations.js";
import { actorAndScopes, assertOrderDateChangeNotFuture, assertOrderDateNotFuture, assertPoActive, BusinessError, checkVersion, createPo as createPoSchema,
  itemFields as basicItemSchema, keyFrom, lockedPo, problem, validatePurchaseRequest,
  receipt, record, saveReceipt, transaction, versionFrom, validateNewPurchaseOrder,
  resolvePurchaseRequestForCompletePo, syncPurchaseRequestFromPurchaseOrder, assertItemFieldsMatchPurchaseRequest,
  validatePurchaseOrderItems, purchaseRequestOperationalFields, setPurchaseOrderObservationActor,
  purchaseOrderProductReferenceSql, validatePurchaseOrderImporterChange } from "./operations.js";

type FieldType = "text" | "date" | "integer" | "money" | "boolean";
const itemFields: Record<string, [string, FieldType, number?]> = {
  necessityDate: ["necessity_date", "date"], priority: ["priority", "text", 20],
  demand: ["demand", "text", 160], requester: ["requester", "text", 160],
  scNumber: ["sc_number", "text", 80], scApprovalDate: ["sc_approval_date", "date"],
  scDate: ["sc_date", "date"],
  purpose: ["purpose", "text", 160], productGroup: ["product_group", "text", 120],
  group: ["item_group", "text", 120], costCenter: ["cost_center", "text", 80],
  draftPo: ["draft_po", "text", 80], poApprovalDate: ["po_approval_date", "date"],
  poSentDate: ["po_sent_date", "date"], category: ["category", "text", 120],
  ncm: ["ncm", "text", 16], remarks: ["remarks", "text", 4000],
  commercialPlanReceivedDate: ["commercial_plan_received_date", "date"],
  mrpCompletedDate: ["mrp_completed_date", "date"],
  targetMrpDays: ["target_mrp_days", "integer"], targetOrderDays: ["target_order_days", "integer"],
  targetShipmentDays: ["target_shipment_days", "integer"], targetPortDays: ["target_port_days", "integer"],
  targetTransitDays: ["target_transit_days", "integer"], targetCustomsDays: ["target_customs_days", "integer"],
};
const commonItemFields = new Set([
  "necessityDate", "scNumber", "scDate", "scApprovalDate", "commercialPlanReceivedDate", "requester",
  "purpose", "mrpCompletedDate", "poApprovalDate", "poSentDate",
]);
const processFields: Record<string, [string, FieldType, number?]> = {
  logisticsStatus: ["logistics_status", "text", 40],
  priority: ["priority", "text", 20], ipTotvsDate: ["ip_totvs_date", "date"],
  actualPortDepartureDate: ["actual_port_departure_date", "date"],
  transportMode: ["transport_mode", "text", 40],
  incoterm: ["incoterm", "text", 20], broker: ["broker", "text", 160],
  portLoading: ["port_loading", "text", 160], portDischarge: ["port_discharge", "text", 160],
  etd: ["etd", "date"], etaConfirmed: ["eta_confirmed", "date"],
  blNumber: ["bl_number", "text", 120], blDate: ["bl_date", "date"],
  arrivalDate: ["arrival_date", "date"], duimpNumber: ["duimp_number", "text", 100],
  duimpDate: ["duimp_date", "date"], customsChannel: ["customs_channel", "text", 80],
  clearanceDate: ["clearance_date", "date"], eteConfirmed: ["ete_confirmed", "date"],
  nfRequestDate: ["nf_request_date", "date"], deliveryDate: ["delivery_date", "date"],
  freightCurrency: ["freight_currency", "text", 3], freightCost: ["freight_cost", "money"],
  containerNumber: ["container_number", "text", 120], containerType: ["container_type", "text", 80],
  containerQuantity: ["container_quantity", "money"], forwarder: ["forwarder", "text", 160],
  documentsOkDate: ["documents_ok_date", "date"], storageDueOverride: ["storage_due_override", "date"],
  taxesPaidBrl: ["taxes_paid_brl", "money"], fineBrl: ["fine_brl", "money"],
  clearanceEstimateBrl: ["clearance_estimate_brl", "money"],
  storageBrl: ["storage_brl", "money"], demurrageBrl: ["demurrage_brl", "money"],
  demurrageContainerQuantity: ["demurrage_container_quantity", "integer"],
};
/** Post-shipment fields the IP form may send; the web catalog must list the same keys. */
export const processFollowupFieldKeys = Object.freeze(Object.keys(processFields));
const billIsIpField = "BL nº e BL date são campos do IP: preencha-os nos dados do Pós Embarque.";
const dateSchema = z.iso.date();
const moneySchema = z.string().regex(/^(?:0|[1-9]\d{0,15})(?:\.\d{1,8})?$/);
function validateFields(value: unknown, definition: Record<string, [string, FieldType, number?]>) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (!entries.length) return null;
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, raw] of entries) {
    const field = definition[key];
    if (!field) return null;
    if (raw === null) { result[key] = null; continue; }
    if (field[1] === "text" && typeof raw === "string" && raw.trim().length <= (field[2] ?? 0)) {
      result[key] = raw.trim() || null; continue;
    }
    if (field[1] === "date" && dateSchema.safeParse(raw).success) { result[key] = String(raw); continue; }
    if (field[1] === "integer" && typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 100000) {
      result[key] = raw; continue;
    }
    if (field[1] === "money" && moneySchema.safeParse(raw).success) { result[key] = String(raw); continue; }
    if (field[1] === "boolean" && typeof raw === "boolean") { result[key] = raw; continue; }
    return null;
  }
  if (result.freightCurrency != null && !/^[A-Z]{3}$/.test(String(result.freightCurrency))) return null;
  return result;
}
function camel(row: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [
    key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
    value instanceof Date ? value.toISOString().slice(0, 10) : value,
  ]));
}
function context(request: FastifyRequest, ifMatch = false, idempotency = false) {
  return { ...actorAndScopes(request), version: ifMatch ? versionFrom(request) : null,
    key: idempotency ? keyFrom(request) : null };
}
const reason = z.string().trim().min(3).max(1000);
const sourceFileSchema = z.object({ fileName: z.string().trim().min(1).max(255),
  fileSha256: z.string().regex(/^[a-f0-9]{64}$/u) }).strict();
const newPurchaseRequestSchema = z.object({
  scNumber: z.string().trim().min(1).max(80), requester: z.string().trim().min(1).max(160),
  scDate: dateSchema.nullable(), approvalDate: dateSchema.nullable(),
  commercialPlanReceivedDate: dateSchema.nullable(),
}).strict();
const completePoHeaderSchema = createPoSchema.extend({ sourceFile: sourceFileSchema.nullable().optional(),
  newPurchaseRequest: newPurchaseRequestSchema.optional() });
const completeItemSchema = z.object({ base: basicItemSchema,
  fields: z.record(z.string(), z.unknown()) }).strict();
const documentBase = z.object({
  kind: z.enum(["INVOICE", "BL", "NF"]), number: z.string().trim().min(1).max(120),
  purchaseOrderItemId: z.uuid().nullable(), issueDate: dateSchema.nullable(),
  homologationDate: dateSchema.nullable(), quantity: moneySchema.nullable(),
  unitPrice: moneySchema.nullable(), amount: moneySchema.nullable(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/).nullable(),
  notes: z.string().max(4000), reason,
}).strict();
const docSchema = documentBase.refine(data => ((data.unitPrice !== null || data.amount !== null) === (data.currencyCode !== null)))
  .refine(data => data.quantity === null || !/^0(?:\.0+)?$/.test(data.quantity))
  .refine(data => data.kind === "INVOICE" || (data.quantity === null && data.unitPrice === null && data.amount === null && data.currencyCode === null))
  .refine(data => data.kind === "NF" || data.homologationDate === null);
const docPatch = documentBase.omit({ kind: true, purchaseOrderItemId: true })
  .refine(data => ((data.unitPrice !== null || data.amount !== null) === (data.currencyCode !== null)))
  .refine(data => data.quantity === null || !/^0(?:\.0+)?$/.test(data.quantity));

export async function registerFollowupRoutes(app: FastifyInstance, pool: Pool) {
  app.post("/api/v1/purchase-orders/complete",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const parsed = z.object({ header: completePoHeaderSchema,
        items: z.array(completeItemSchema).min(1).max(500),
      }).strict().safeParse(request.body);
      if (!parsed.success) return problem(reply, 400, "INVALID_PO", "Revise a PO e os produtos.");
      if (parsed.data.header.newPurchaseRequest && parsed.data.header.purchaseRequestId) {
        return problem(reply, 400, "PURCHASE_REQUEST_CHOICE_CONFLICT",
          "Informe uma SC existente ou os dados para criar uma nova, não os dois.");
      }
      const operational = parsed.data.items.map(item => Object.keys(item.fields).length
        ? validateFields(item.fields, itemFields) : {});
      if (operational.some(fields => fields === null)) {
        return problem(reply, 400, "INVALID_FOLLOWUP", "Revise os campos operacionais dos produtos.");
      }
      let auth: ReturnType<typeof actorAndScopes>; let key: string;
      try { auth = actorAndScopes(request); key = keyFrom(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      if (!auth.scopes.includes(parsed.data.header.importer)) {
        return problem(reply, 404, "RESOURCE_NOT_FOUND", "Importadora fora do seu escopo.");
      }
      return transaction(pool, reply, async client => {
        const body = parsed.data;
        const claim = await receipt(client, auth.actor.userId, key, "PO_COMPLETE", body);
        if (claim.existingId) {
          const priorItems = await client.query<{ id: string }>(`SELECT id FROM procurement.purchase_order_item
            WHERE purchase_order_id=$1 ORDER BY line_number`, [claim.existingId]);
          const priorPo = await client.query<{ purchase_request_id: string | null }>(
            `SELECT purchase_request_id FROM procurement.purchase_order WHERE id=$1`, [claim.existingId]);
          return { id: claim.existingId, itemIds: priorItems.rows.map(item => item.id),
            purchaseRequestId: priorPo.rows[0]?.purchase_request_id ?? null, version: "1", replayed: true };
        }
        const poId = randomUUID(); const header = body.header;
        assertOrderDateNotFuture(header.orderDate);
        const validated = await validateNewPurchaseOrder(client, header, auth.scopes);
        const resolved = header.newPurchaseRequest
          ? await resolvePurchaseRequestForCompletePo(client, {
            importer: header.importer, ...header.newPurchaseRequest, supplierText: header.supplierText ?? "",
            actor: auth.actor, reason: header.reason,
          })
          : null;
        const purchaseRequest = resolved?.purchaseRequest ?? validated.purchaseRequest;
        const purchaseRequestId = resolved?.id ?? header.purchaseRequestId ?? null;
        const productNcms = await validatePurchaseOrderItems(client, body.items.map((item, index) => ({
          productCode: item.base.productCode, unit: item.base.unit,
          costCenter: typeof operational[index]?.costCenter === "string" ? operational[index].costCenter as string : null,
        })));
        await setPurchaseOrderObservationActor(client, auth.actor);
        const createdPo = await client.query<{ orderDate: string }>(`INSERT INTO procurement.purchase_order
          (id,importer,external_number,normalized_number,identity_status,source_kind,version,
           supplier_text,order_date,notes,purchase_request_id,demand_type,analyst,si_number)
          VALUES ($1,$2,$3::text,upper($3::text),'MANUAL_UNVERIFIED','MANUAL_TOTVS_REFERENCE',1,$4,
            COALESCE($7::date, (now() AT TIME ZONE 'America/Sao_Paulo')::date),$5,$6,$8,$9,$10)
          RETURNING order_date::text AS "orderDate"`,
          [poId, header.importer, header.number, header.supplierText, header.notes, purchaseRequestId,
            header.orderDate ?? null, header.demandType || null, header.analyst || null, header.siNumber || null]);
        await record(client, "PURCHASE_ORDER", poId, "PURCHASE_ORDER", poId, "CREATE",
          null, { ...header, orderDate: createdPo.rows[0].orderDate }, auth.actor, header.reason);
        const itemIds: string[] = [];
        for (const [index, item] of body.items.entries()) {
          const itemId = randomUUID(); itemIds.push(itemId);
          const base = item.base;
          await client.query(`INSERT INTO procurement.purchase_order_item
            (id,purchase_order_id,line_number,external_line_reference,product_code,description,
             ordered_quantity,unit,unit_price,currency_code)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
            [itemId, poId, index + 1, base.externalLineReference, base.productCode,
              base.description, base.orderedQuantity, base.unit, base.unitPrice, base.currency]);
          await record(client, "PURCHASE_ORDER", poId, "PURCHASE_ORDER_ITEM", itemId, "CREATE",
            null, base, auth.actor, header.reason);
          const fields = { ...operational[index]! };
          const productNcm = productNcms.get(base.productCode.trim().toLocaleUpperCase("en-US"));
          if (productNcm) fields.ncm = productNcm;
          Object.assign(fields, purchaseRequestOperationalFields(purchaseRequest));
          const keys = Object.keys(fields);
          if (keys.length) {
            const sql = keys.map((field, fieldIndex) => `${itemFields[field][0]}=$${fieldIndex + 2}`).join(",");
            await client.query(`UPDATE procurement.purchase_order_item SET ${sql},updated_at=now() WHERE id=$1`,
              [itemId, ...keys.map(field => fields[field])]);
            await record(client, "PURCHASE_ORDER", poId, "PURCHASE_ORDER_ITEM", itemId, "FOLLOWUP_UPDATE",
              null, fields, auth.actor, header.reason);
          }
        }
        await saveReceipt(client, auth.actor.userId, key, claim.hash, "PO_COMPLETE", poId);
        return { id: poId, itemIds, purchaseRequestId, version: "1" };
      }, 201);
    });

  app.post<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/items/complete",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const poId = z.uuid().safeParse(request.params.id);
      const parsed = completeItemSchema.safeParse(request.body);
      if (!poId.success || !parsed.success) return problem(reply, 400, "INVALID_ITEM", "Revise o produto.");
      const fields = Object.keys(parsed.data.fields).length ? validateFields(parsed.data.fields, itemFields) : {};
      if (fields === null) return problem(reply, 400, "INVALID_FOLLOWUP", "Revise os campos operacionais.");
      let auth: ReturnType<typeof actorAndScopes>; let key: string;
      try { auth = actorAndScopes(request); key = keyFrom(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, poId.data, auth.scopes); assertPoActive(po);
        const claim = await receipt(client, auth.actor.userId, key, "PO_ITEM_COMPLETE",
          { poId: poId.data, ...parsed.data });
        if (claim.existingId) return { id: claim.existingId, replayed: true };
        const base = parsed.data.base;
        const fields = Object.keys(parsed.data.fields).length ? validateFields(parsed.data.fields, itemFields) : {};
        if (fields === null) throw new BusinessError(400, "INVALID_FOLLOWUP", "Revise os campos operacionais do produto.");
        const productNcms = await validatePurchaseOrderItems(client, [{ productCode: base.productCode, unit: base.unit,
          costCenter: typeof fields.costCenter === "string" ? fields.costCenter : null }]);
        const productNcm = productNcms.get(base.productCode.trim().toLocaleUpperCase("en-US"));
        const purchaseRequest = po.purchase_request_id
          ? await validatePurchaseRequest(client, String(po.purchase_request_id), String(po.importer), String(po.supplier_text ?? "")) : null;
        const itemFieldsToSave = { ...fields };
        if (productNcm) itemFieldsToSave.ncm = productNcm;
        Object.assign(itemFieldsToSave, purchaseRequestOperationalFields(purchaseRequest));
        await setPurchaseOrderObservationActor(client, auth.actor);
        const next = await client.query<{ line_number: number }>(`SELECT coalesce(max(line_number),0)::int + 1 AS line_number
          FROM procurement.purchase_order_item WHERE purchase_order_id=$1`, [poId.data]);
        const itemId = randomUUID();
        await client.query(`INSERT INTO procurement.purchase_order_item
          (id,purchase_order_id,line_number,external_line_reference,product_code,description,
           ordered_quantity,unit,unit_price,currency_code)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [itemId, poId.data, next.rows[0].line_number, base.externalLineReference, base.productCode,
            base.description, base.orderedQuantity, base.unit, base.unitPrice, base.currency]);
        const keys = Object.keys(itemFieldsToSave);
        if (keys.length) {
          const sql = keys.map((field, index) => `${itemFields[field][0]}=$${index + 2}`).join(",");
          await client.query(`UPDATE procurement.purchase_order_item SET ${sql},updated_at=now() WHERE id=$1`,
            [itemId, ...keys.map(field => itemFieldsToSave[field])]);
        }
        const updated = await client.query<{ version: string }>(`UPDATE procurement.purchase_order
          SET version=version+1,updated_at=now() WHERE id=$1 RETURNING version::text`, [poId.data]);
        await record(client, "PURCHASE_ORDER", poId.data, "PURCHASE_ORDER_ITEM", itemId, "CREATE",
          null, base, auth.actor, base.reason);
        if (keys.length) await record(client, "PURCHASE_ORDER", poId.data, "PURCHASE_ORDER_ITEM", itemId,
          "FOLLOWUP_UPDATE", null, itemFieldsToSave, auth.actor, base.reason);
        await saveReceipt(client, auth.actor.userId, key, claim.hash, "PO_ITEM_COMPLETE", itemId);
        return { id: itemId, purchaseOrderVersion: updated.rows[0].version };
      }, 201);
    });

  app.patch<{ Params: { id: string; itemId: string } }>("/api/v1/purchase-orders/:id/items/:itemId/complete",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const poId = z.uuid().safeParse(request.params.id);
      const itemId = z.uuid().safeParse(request.params.itemId);
      const parsed = completeItemSchema.safeParse(request.body);
      if (!poId.success || !itemId.success || !parsed.success) {
        return problem(reply, 400, "INVALID_ITEM", "Revise o produto.");
      }
      const fields = Object.keys(parsed.data.fields).length ? validateFields(parsed.data.fields, itemFields) : {};
      if (fields === null) return problem(reply, 400, "INVALID_FOLLOWUP", "Revise os campos operacionais.");
      let auth: ReturnType<typeof actorAndScopes>; let expected: string;
      try { auth = actorAndScopes(request); expected = versionFrom(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, poId.data, auth.scopes); assertPoActive(po); checkVersion(po, expected);
        const previous = await client.query<Record<string, unknown>>(`SELECT * FROM procurement.purchase_order_item
          WHERE id=$1 AND purchase_order_id=$2 FOR UPDATE`, [itemId.data, poId.data]);
        if (!previous.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "Produto não encontrado nesta PO.");
        const base = parsed.data.base;
        const productNcms = await validatePurchaseOrderItems(client, [{ productCode: base.productCode, unit: base.unit,
          costCenter: typeof fields.costCenter === "string" ? fields.costCenter : String(previous.rows[0].cost_center ?? "") }]);
        const productNcm = productNcms.get(base.productCode.trim().toLocaleUpperCase("en-US"));
        const purchaseRequest = po.purchase_request_id
          ? await validatePurchaseRequest(client, String(po.purchase_request_id), String(po.importer), String(po.supplier_text ?? "")) : null;
        const itemFieldsToSave = { ...fields };
        if (productNcm || base.productCode.trim().toLocaleUpperCase("en-US")
          !== String(previous.rows[0].product_code).trim().toLocaleUpperCase("en-US")) {
          itemFieldsToSave.ncm = productNcm ?? null;
        }
        Object.assign(itemFieldsToSave, purchaseRequestOperationalFields(purchaseRequest));
        await setPurchaseOrderObservationActor(client, auth.actor);
        const keys = Object.keys(itemFieldsToSave);
        const sql = keys.map((field, index) => `${itemFields[field][0]}=$${index + 9}`).join(",");
        await client.query(`UPDATE procurement.purchase_order_item SET external_line_reference=$2,
          product_code=$3,description=$4,ordered_quantity=$5,unit=$6,unit_price=$7,currency_code=$8,
          ${sql ? `${sql},` : ""}updated_at=now() WHERE id=$1`,
          [itemId.data, base.externalLineReference, base.productCode, base.description,
            base.orderedQuantity, base.unit, base.unitPrice, base.currency,
            ...keys.map(field => itemFieldsToSave[field])]);
        const updated = await client.query<{ version: string }>(`UPDATE procurement.purchase_order
          SET version=version+1,updated_at=now() WHERE id=$1 RETURNING version::text`, [poId.data]);
        await record(client, "PURCHASE_ORDER", poId.data, "PURCHASE_ORDER_ITEM", itemId.data,
          "UPDATE", previous.rows[0], { ...base, fields: itemFieldsToSave }, auth.actor, base.reason);
        return { id: itemId.data, purchaseOrderVersion: updated.rows[0].version };
      });
    });

  app.patch<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/complete",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const poId = z.uuid().safeParse(request.params.id);
      const parsed = z.object({ header: createPoSchema.omit({ importer: true }).extend({
        importer: z.string().trim().min(1).max(120).optional(),
      }),
        itemIds: z.array(z.uuid()).max(500), fields: z.record(z.string(), z.unknown()),
      }).strict().safeParse(request.body);
      if (!poId.success || !parsed.success) return problem(reply, 400, "INVALID_PO", "Revise o pedido.");
      const fields = Object.keys(parsed.data.fields).length ? validateFields(parsed.data.fields, itemFields) : {};
      if (fields === null || Object.keys(fields).some(field => !commonItemFields.has(field))) {
        return problem(reply, 400, "INVALID_FOLLOWUP", "Revise os campos compartilhados.");
      }
      let auth: ReturnType<typeof actorAndScopes>; let expected: string;
      try { auth = actorAndScopes(request); expected = versionFrom(request); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, poId.data, auth.scopes); assertPoActive(po); checkVersion(po, expected);
        assertOrderDateChangeNotFuture(parsed.data.header.orderDate, po.order_date);
        const found = await client.query<{ id: string }>(`SELECT id FROM procurement.purchase_order_item
          WHERE purchase_order_id=$1 ORDER BY line_number FOR UPDATE`, [poId.data]);
        const expectedIds = found.rows.map(item => item.id);
        if (expectedIds.length !== parsed.data.itemIds.length ||
            new Set(parsed.data.itemIds).size !== expectedIds.length ||
            parsed.data.itemIds.some(itemId => !expectedIds.includes(itemId))) {
          throw new BusinessError(409, "ITEM_SET_CHANGED", "A lista de produtos mudou. Recarregue a PO.");
        }
        const header = parsed.data.header;
        const destinationImporter = header.importer ?? String(po.importer);
        if (destinationImporter !== String(po.importer)) {
          await validatePurchaseOrderImporterChange(client, { id: poId.data, currentImporter: String(po.importer),
            destinationImporter, number: header.number, scopes: auth.scopes,
            roles: request.authorizationContext?.roles ?? [] });
        }
        const purchaseRequestId = header.purchaseRequestId === undefined
          ? (po.purchase_request_id ? String(po.purchase_request_id) : null) : header.purchaseRequestId;
        const purchaseRequestUpdated = purchaseRequestId !== null && purchaseRequestId === po.purchase_request_id
          ? await syncPurchaseRequestFromPurchaseOrder(client, po, fields, auth.actor, header.reason) : false;
        const purchaseRequest = purchaseRequestId
          ? await validatePurchaseRequest(client, purchaseRequestId, destinationImporter,
            header.supplierText ?? String(po.supplier_text ?? "")) : null;
        const fieldsToSave = { ...fields, ...purchaseRequestOperationalFields(purchaseRequest) };
        const updated = await client.query<{ version: string }>(`UPDATE procurement.purchase_order AS po
          SET external_number=$2::text,normalized_number=upper($2::text),supplier_text=$3::text,
            supplier_entry_id=CASE WHEN $3::text IS NULL THEN NULL
              WHEN $3::text IS DISTINCT FROM po.supplier_text THEN (
                SELECT CASE WHEN count(*)=1 THEN min(supplier.id::text)::uuid END
                FROM catalog.entry supplier WHERE supplier.kind='SUPPLIER' AND supplier.importer IS NULL
                  AND (supplier.normalized_code=upper(btrim($3::text))
                    OR upper(btrim(supplier.name))=upper(btrim($3::text))))
              ELSE po.supplier_entry_id END,
            notes=$4,purchase_request_id=CASE WHEN $5::boolean THEN $6::uuid ELSE purchase_request_id END,
            demand_type=CASE WHEN $7::boolean THEN $8::text ELSE demand_type END,
            analyst=CASE WHEN $9::boolean THEN $10::text ELSE analyst END,
            si_number=CASE WHEN $11::boolean THEN $12::text ELSE si_number END,
            order_date=COALESCE($13::date,order_date),importer=$14,
            version=version+1,updated_at=now() WHERE id=$1 RETURNING version::text`,
          [poId.data, header.number, header.supplierText, header.notes,
            header.purchaseRequestId !== undefined, header.purchaseRequestId ?? null,
            header.demandType !== undefined, header.demandType || null,
            header.analyst !== undefined, header.analyst || null,
            header.siNumber !== undefined, header.siNumber || null, header.orderDate ?? null, destinationImporter]);
        await record(client, "PURCHASE_ORDER", poId.data, "PURCHASE_ORDER", poId.data, "UPDATE",
          po, { ...header, orderDate: header.orderDate ?? po.order_date ?? null }, auth.actor, header.reason);
        const keys = Object.keys(fieldsToSave);
        if (keys.length) {
          const sql = keys.map((field, index) => `${itemFields[field][0]}=$${index + 2}`).join(",");
          for (const itemId of expectedIds) {
            await client.query(`UPDATE procurement.purchase_order_item SET ${sql},updated_at=now() WHERE id=$1`,
              [itemId, ...keys.map(field => fieldsToSave[field])]);
            await record(client, "PURCHASE_ORDER", poId.data, "PURCHASE_ORDER_ITEM", itemId,
              "FOLLOWUP_UPDATE", null, fieldsToSave, auth.actor, header.reason);
          }
        }
        return { id: poId.data, version: updated.rows[0].version, updatedCount: expectedIds.length, purchaseRequestUpdated };
      });
    });

  app.get<{ Params: { id: string } }>("/api/v1/processes/:id/followup",
    { config: permissionConfig("processes.read") }, async (request, reply) => {
      const id = z.uuid().safeParse(request.params.id);
      if (!id.success) return problem(reply, 400, "INVALID_ID", "IP inválido.");
      const scopes = request.authorizationContext?.importerScopes ?? [];
      const found = await pool.query(`SELECT p.* FROM imports.import_process p
        WHERE p.id=$1 AND p.importer=ANY($2::text[])`, [id.data, scopes]);
      if (!found.rows[0]) return problem(reply, 404, "RESOURCE_NOT_FOUND", "IP não encontrado.");
      const process = camel(found.rows[0]);
      const purchaseOrders = await pool.query(`SELECT po.id, po.external_number AS number, po.importer,
          link.source_kind AS "linkSource"
        FROM procurement.process_purchase_order link
        JOIN procurement.purchase_order po ON po.id=link.purchase_order_id
        WHERE link.process_id=$1 AND po.importer=ANY($2::text[])
        UNION
        SELECT po.id, po.external_number AS number, po.importer, 'OPERATIONAL' AS "linkSource"
        FROM procurement.po_item_allocation a
        JOIN procurement.purchase_order_item item ON item.id=a.purchase_order_item_id
        JOIN procurement.purchase_order po ON po.id=item.purchase_order_id
        WHERE a.process_id=$1 AND a.status='ACTIVE' AND po.importer=ANY($2::text[])
        ORDER BY number, id`, [id.data, scopes]);
      const allocations = await pool.query(`SELECT a.id, a.quantity::text AS "allocationQuantity", a.notes,
          a.factory_ship_date::text AS factory_ship_date,
          item.id AS item_id, item.line_number, item.external_line_reference, item.product_code,
          item.description, item.ordered_quantity::text AS ordered_quantity, item.unit,
          item.unit_price::text AS unit_price, item.currency_code, item.necessity_date,
          item.priority AS item_priority, item.demand, po.demand_type, item.requester, item.sc_number, item.sc_date,
          item.sc_approval_date, item.purpose, item.product_group, item.cost_center,
          item.draft_po, item.po_approval_date, item.po_sent_date, item.category, item.ncm,
          item.remarks, item.commercial_plan_received_date, item.mrp_completed_date,
          item.target_mrp_days, item.target_order_days, item.target_shipment_days,
          item.target_port_days, item.target_transit_days, item.target_customs_days,
          item.actual_factory_ship_date,
          po.id AS po_id, po.external_number AS po_number, po.importer
        FROM procurement.po_item_allocation a
        JOIN procurement.purchase_order_item item ON item.id=a.purchase_order_item_id
        JOIN procurement.purchase_order po ON po.id=item.purchase_order_id
        WHERE a.process_id=$1 AND a.status='ACTIVE' AND po.importer=ANY($2::text[])
        ORDER BY po.normalized_number, item.line_number, a.id`, [id.data, scopes]);
      const documents = await pool.query(`SELECT * FROM imports.process_document
        WHERE process_id=$1 AND status='ACTIVE' ORDER BY kind, number, id`, [id.data]);
      const docs = documents.rows.map(camel);
      const targetSets = await loadE2eTargetSets(pool);
      const allocationItems = allocations.rows.map(row => {
        const item = camel({
          id: row.item_id, line_number: row.line_number,
          external_line_reference: row.external_line_reference, product_code: row.product_code,
          description: row.description, ordered_quantity: row.ordered_quantity, unit: row.unit,
          unit_price: row.unit_price, currency_code: row.currency_code, necessity_date: row.necessity_date,
          priority: row.item_priority, demand: row.demand, demand_type: row.demand_type, requester: row.requester,
          sc_number: row.sc_number, sc_date: row.sc_date,
          sc_approval_date: row.sc_approval_date, purpose: row.purpose, product_group: row.product_group,
          cost_center: row.cost_center, draft_po: row.draft_po, po_approval_date: row.po_approval_date,
          po_sent_date: row.po_sent_date, category: row.category, ncm: row.ncm, remarks: row.remarks,
          commercial_plan_received_date: row.commercial_plan_received_date,
          mrp_completed_date: row.mrp_completed_date, target_mrp_days: row.target_mrp_days,
          target_order_days: row.target_order_days, target_shipment_days: row.target_shipment_days,
          target_port_days: row.target_port_days, target_transit_days: row.target_transit_days,
          target_customs_days: row.target_customs_days, actual_factory_ship_date: row.factory_ship_date,
        });
        const calculated = calculateFollowup({ ...item, allocationQuantity: row.allocationQuantity }, process, docs, undefined, targetSets);
        return { id: row.id, allocationQuantity: row.allocationQuantity, notes: row.notes,
          factoryShipDate: row.factory_ship_date, legacyFactoryShipDate: row.actual_factory_ship_date,
          purchaseOrder: { id: row.po_id, number: row.po_number, importer: row.importer }, item, calculated };
      });
      const [processEvents, allocationEvents] = await Promise.all([pool.query(`SELECT id, entity_type AS "entityType", entity_id AS "entityId",
          operation, old_value AS "oldValue", new_value AS "newValue", actor_id AS "actorId",
          occurred_at AS "occurredAt", reason
        FROM audit.import_process_operational_history
        WHERE aggregate_id=$1 ORDER BY occurred_at DESC, id DESC`, [id.data]),
      pool.query(`SELECT event.id, event.entity_type AS "entityType", event.entity_id AS "entityId",
          event.operation, event.old_value AS "oldValue", event.new_value AS "newValue",
          event.actor_id AS "actorId", event.occurred_at AS "occurredAt", event.reason,
          po.external_number AS "purchaseOrderNumber", item.product_code AS "productCode",
          item.description AS "productDescription", item.line_number AS "lineNumber", item.unit
        FROM audit.purchase_order_operational_history event
        JOIN procurement.po_item_allocation allocation
          ON event.entity_type='PO_ITEM_ALLOCATION' AND allocation.id=event.entity_id
        JOIN procurement.purchase_order_item item ON item.id=allocation.purchase_order_item_id
        JOIN procurement.purchase_order po ON po.id=item.purchase_order_id
        WHERE allocation.process_id=$1 AND po.importer=ANY($2::text[])
        ORDER BY event.occurred_at DESC, event.id DESC`, [id.data, scopes])]);
      const events = [...processEvents.rows, ...allocationEvents.rows].sort((left, right) =>
        new Date(right.occurredAt as string | Date).getTime() - new Date(left.occurredAt as string | Date).getTime());
      // Conflicting values found when the workbook history was promoted to this IP (M027).
      const conflicts = await pool.query<{ open_conflicts: number }>(`SELECT count(*)::int AS open_conflicts
        FROM migration.data_issue WHERE issue_code = 'IP_SOURCE_CONFLICT' AND status = 'OPEN'
          AND upper(btrim(evidence->>'ipNumber')) = $1`, [found.rows[0].normalized_ip_number]);
      reply.header("ETag", `"${process.version}"`);
      return { process, calculated: { ...calculateProcess(process), ...calculateIpPlan(process, allocationItems.map(entry => entry.item), targetSets) },
        purchaseOrders: purchaseOrders.rows,
        allocations: allocationItems, documents: docs, invoiceTotals: invoiceTotals(docs), events,
        openSourceConflicts: Number(conflicts.rows[0]?.open_conflicts ?? 0),
        dateWarnings: checkShipmentDates(process, {}).warnings };
    });

  app.get<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/followup",
    { config: permissionConfig("purchase-orders.read") }, async (request, reply) => {
      const id = z.uuid().safeParse(request.params.id);
      if (!id.success) return problem(reply, 400, "INVALID_ID", "PO inválida.");
      const scopes = request.authorizationContext?.importerScopes ?? [];
        const po = await pool.query(`SELECT po.id, po.importer, po.external_number AS number, po.version::text,
          po.demand_type AS "demandType", po.supplier_entry_id AS "supplierEntryId",
          coalesce(supplier.code, po.supplier_text) AS "supplierText", supplier.name AS "supplierName",
          coalesce(order_date, CASE WHEN source_kind = 'MANUAL_TOTVS_REFERENCE'
            THEN (po.created_at AT TIME ZONE 'America/Sao_Paulo')::date END)::text AS "orderDate"
        FROM procurement.purchase_order po
        LEFT JOIN catalog.entry supplier ON supplier.id = po.supplier_entry_id
        WHERE po.id=$1 AND po.importer=ANY($2::text[])`, [id.data, scopes]);
      if (!po.rows[0]) return problem(reply, 404, "RESOURCE_NOT_FOUND", "PO não encontrada.");
      // Every product inherits the demand type of its PO.
      const items = await pool.query(`SELECT item.*, to_jsonb(item)->>'item_group' AS "group", po.demand_type,
        ${purchaseOrderProductReferenceSql("item")}
        FROM procurement.purchase_order_item item JOIN procurement.purchase_order po ON po.id=item.purchase_order_id
        WHERE item.purchase_order_id=$1 ORDER BY item.line_number`, [id.data]);
      const links = await pool.query(`SELECT a.id AS allocation_id, a.purchase_order_item_id AS item_id,
        a.quantity::text AS allocation_quantity, a.notes AS allocation_notes,
        a.factory_ship_date::text AS factory_ship_date, a.version::text AS allocation_version, p.*
        FROM procurement.po_item_allocation a
        JOIN procurement.purchase_order_item i ON i.id=a.purchase_order_item_id
        JOIN imports.import_process p ON p.id=a.process_id
        WHERE i.purchase_order_id=$1 AND a.status='ACTIVE' AND p.importer=ANY($2::text[])
        ORDER BY p.ip_number,i.line_number`, [id.data, scopes]);
      const linked = await pool.query(`SELECT p.* FROM imports.import_process p WHERE p.importer=ANY($2::text[])
        AND p.importer=$3
        AND p.id IN (SELECT process_id FROM procurement.process_purchase_order WHERE purchase_order_id=$1
          UNION SELECT a.process_id FROM procurement.po_item_allocation a
            JOIN procurement.purchase_order_item i ON i.id=a.purchase_order_item_id
            WHERE i.purchase_order_id=$1 AND a.status='ACTIVE') ORDER BY p.ip_number`,
        [id.data, scopes, po.rows[0].importer]);
      const processIds = linked.rows.map(row => row.id as string);
      const docs = processIds.length ? await pool.query(`SELECT d.* FROM imports.process_document d
        WHERE d.process_id=ANY($1::uuid[]) AND d.status='ACTIVE' ORDER BY d.kind,d.number,d.id`, [processIds]) : { rows: [] };
      const allocationProcessRows = await pool.query(`SELECT DISTINCT p.id, p.ip_number
        FROM procurement.po_item_allocation a
        JOIN procurement.purchase_order_item i ON i.id=a.purchase_order_item_id
        JOIN imports.import_process p ON p.id=a.process_id
        WHERE i.purchase_order_id=$1 AND p.importer=ANY($2::text[])`, [id.data, scopes]);
      const eventProcessIds = [...new Set([...processIds, ...allocationProcessRows.rows.map(row => row.id as string)])];
      const poEvents = await pool.query(`SELECT event.id, event.entity_type, event.entity_id, event.operation,
          event.old_value, event.new_value, event.actor_id, event.occurred_at, event.reason,
          allocation_process.ip_number AS related_ip_number,
          coalesce(allocation_item.product_code, item.product_code) AS related_product_code
        FROM audit.purchase_order_operational_history event
        LEFT JOIN procurement.po_item_allocation allocation
          ON event.entity_type='PO_ITEM_ALLOCATION' AND allocation.id=event.entity_id
        LEFT JOIN procurement.purchase_order_item allocation_item ON allocation_item.id=allocation.purchase_order_item_id
        LEFT JOIN imports.import_process allocation_process ON allocation_process.id=allocation.process_id
        LEFT JOIN procurement.purchase_order_item item
          ON event.entity_type='PURCHASE_ORDER_ITEM' AND item.id=event.entity_id
        WHERE event.aggregate_id=$1
        ORDER BY event.occurred_at DESC, event.id DESC`, [id.data]);
      const processEvents = eventProcessIds.length ? await pool.query(`SELECT id, aggregate_id, entity_type, entity_id,
          operation, old_value, new_value, actor_id, occurred_at, reason
        FROM audit.import_process_operational_history WHERE aggregate_id=ANY($1::uuid[])
        ORDER BY occurred_at DESC, id DESC`, [eventProcessIds]) : { rows: [] };
      const processNames = new Map([...linked.rows, ...allocationProcessRows.rows]
        .map(row => [row.id as string, row.ip_number as string]));
      const events = [
        ...poEvents.rows.map(row => ({ id: row.id, entityType: row.entity_type, entityId: row.entity_id,
          operation: row.operation, oldValue: row.old_value, newValue: row.new_value, actorId: row.actor_id,
          occurredAt: row.occurred_at, reason: row.reason,
          aggregateType: "PURCHASE_ORDER", aggregateLabel: po.rows[0].number,
          relatedLabel: row.related_ip_number && row.related_product_code
            ? `IP ${row.related_ip_number} · ${row.related_product_code}`
            : row.related_product_code ? `Item ${row.related_product_code}` : null })),
        ...processEvents.rows.map(row => ({ id: row.id, entityType: row.entity_type, entityId: row.entity_id,
          operation: row.operation, oldValue: row.old_value, newValue: row.new_value, actorId: row.actor_id,
          occurredAt: row.occurred_at, reason: row.reason, aggregateType: "IMPORT_PROCESS",
          aggregateLabel: processNames.get(row.aggregate_id as string) ?? "IP", relatedLabel: null })),
      ].sort((left, right) => new Date(right.occurredAt as string | Date).getTime() - new Date(left.occurredAt as string | Date).getTime());
      const itemRows = items.rows.map(camel);
      const targetSets = await loadE2eTargetSets(pool);
      // The plan of an IP counts every PO in it, not only this one, so both screens show the same planned dates.
      const planItems = processIds.length ? await pool.query(`SELECT a.process_id, item.po_sent_date, item.necessity_date, po.demand_type
        FROM procurement.po_item_allocation a
        JOIN procurement.purchase_order_item item ON item.id=a.purchase_order_item_id
        JOIN procurement.purchase_order po ON po.id=item.purchase_order_id
        WHERE a.process_id=ANY($1::uuid[]) AND a.status='ACTIVE' AND po.importer=ANY($2::text[])`, [processIds, scopes]) : { rows: [] };
      const processes = linked.rows.map(row => {
        const process = camel(row);
        const documents = docs.rows.filter(doc => doc.process_id === row.id).map(camel);
        const items = planItems.rows.filter(entry => entry.process_id === row.id).map(camel);
        return { process, documents, invoiceTotals: invoiceTotals(documents),
          calculated: { ...calculateProcess(process), ...calculateIpPlan(process, items, targetSets) } };
      });
      const shipments = links.rows.map(row => {
        const process = camel(row);
        const item = itemRows.find(entry => entry.id === process.itemId)!;
        const documents = docs.rows.filter(doc => doc.process_id === row.id).map(camel);
        const shipmentItem = { ...item, actualFactoryShipDate: row.factory_ship_date };
        return { allocationId: process.allocationId, allocationQuantity: process.allocationQuantity,
          allocationVersion: process.allocationVersion, allocationNotes: process.allocationNotes,
          factoryShipDate: process.factoryShipDate, legacyFactoryShipDate: item.actualFactoryShipDate,
          itemId: process.itemId, process,
          calculated: calculateFollowup({ ...shipmentItem, allocationQuantity: process.allocationQuantity }, process, documents,
            undefined, targetSets) };
      });
      reply.header("ETag", `"${po.rows[0].version}"`);
      return { ...po.rows[0], items: itemRows, processes, shipments, events };
    });

  app.patch<{ Params: { id: string } }>("/api/v1/purchase-orders/:id/items/followup",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const poId = z.uuid().safeParse(request.params.id);
      const body = request.body as { itemIds?: unknown; fields?: unknown; reason?: unknown } | null;
      const itemIds = z.array(z.uuid()).min(1).max(1000).safeParse(body?.itemIds);
      const fields = validateFields(body?.fields, itemFields); const why = reason.safeParse(body?.reason);
      if (!poId.success || !itemIds.success || new Set(itemIds.data).size !== itemIds.data.length
        || !fields || !why.success
        || Object.keys(fields).some(key => !commonItemFields.has(key))) {
        return problem(reply, 400, "INVALID_FOLLOWUP", "Revise os campos compartilhados da PO.");
      }
      let auth: ReturnType<typeof context>;
      try { auth = context(request, true); }
      catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, poId.data, auth.scopes); assertPoActive(po); checkVersion(po, auth.version!);
        const found = await client.query(`SELECT * FROM procurement.purchase_order_item
          WHERE purchase_order_id=$1 ORDER BY line_number,id FOR UPDATE`, [poId.data]);
        if (!found.rows.length) throw new BusinessError(409, "EMPTY_PURCHASE_ORDER", "Cadastre um produto antes de aplicar campos compartilhados.");
        const requested = new Set(itemIds.data);
        if (found.rows.length !== requested.size || found.rows.some(item => !requested.has(item.id))) {
          throw new BusinessError(409, "ITEM_SET_CHANGED", "Os produtos da PO mudaram. Recarregue antes de aplicar campos compartilhados.");
        }
        if (typeof fields.costCenter === "string" && fields.costCenter) {
          await validatePurchaseOrderItems(client, found.rows.map(item => ({ productCode: String(item.product_code),
            unit: String(item.unit), costCenter: fields.costCenter as string })));
        }
        const purchaseRequestUpdated = await syncPurchaseRequestFromPurchaseOrder(client, po, fields, auth.actor, why.data);
        const keys = Object.keys(fields);
        const sql = keys.map((key, index) => `${itemFields[key][0]}=$${index + 2}`).join(",");
        await client.query(`UPDATE procurement.purchase_order_item SET ${sql},updated_at=now()
          WHERE purchase_order_id=$1`, [poId.data, ...keys.map(key => fields[key])]);
        const changed = await client.query(`UPDATE procurement.purchase_order
          SET version=version+1,updated_at=now() WHERE id=$1 RETURNING version::text`, [poId.data]);
        for (const item of found.rows) {
          await record(client, "PURCHASE_ORDER", poId.data, "PURCHASE_ORDER_ITEM", item.id, "FOLLOWUP_UPDATE",
            item, fields, auth.actor, why.data);
        }
        return { id: poId.data, updatedCount: found.rows.length,
          purchaseOrderVersion: changed.rows[0].version, purchaseRequestUpdated };
      });
    });

  app.patch<{ Params: { id: string; itemId: string } }>("/api/v1/purchase-orders/:id/items/:itemId/followup",
    { config: permissionConfig("purchase-orders.write") }, async (request, reply) => {
      const poId = z.uuid().safeParse(request.params.id); const itemId = z.uuid().safeParse(request.params.itemId);
      const body = request.body as { fields?: unknown; reason?: unknown } | null;
      const fields = validateFields(body?.fields, itemFields); const why = reason.safeParse(body?.reason);
      if (!poId.success || !itemId.success || !fields || !why.success) return problem(reply, 400, "INVALID_FOLLOWUP", "Revise os campos do item.");
      let auth: ReturnType<typeof context>;
      try { auth = context(request, true); } catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const po = await lockedPo(client, poId.data, auth.scopes); assertPoActive(po); checkVersion(po, auth.version!);
        const found = await client.query(`SELECT * FROM procurement.purchase_order_item WHERE id=$1 AND purchase_order_id=$2 FOR UPDATE`, [itemId.data, poId.data]);
        if (!found.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "Item não encontrado nesta PO.");
        await assertItemFieldsMatchPurchaseRequest(client, po, fields);
        if (typeof fields.costCenter === "string" && fields.costCenter) {
          await validatePurchaseOrderItems(client, [{ productCode: String(found.rows[0].product_code),
            unit: String(found.rows[0].unit), costCenter: fields.costCenter }]);
        }
        const keys = Object.keys(fields); const sql = keys.map((key, index) => `${itemFields[key][0]}=$${index + 2}`).join(",");
        await client.query(`UPDATE procurement.purchase_order_item SET ${sql},updated_at=now() WHERE id=$1`,
          [itemId.data, ...keys.map(key => fields[key])]);
        const changed = await client.query(`UPDATE procurement.purchase_order SET version=version+1,updated_at=now() WHERE id=$1 RETURNING version::text`, [poId.data]);
        await record(client, "PURCHASE_ORDER", poId.data, "PURCHASE_ORDER_ITEM", itemId.data, "FOLLOWUP_UPDATE",
          found.rows[0], fields, auth.actor, why.data);
        return { id: itemId.data, purchaseOrderVersion: changed.rows[0].version };
      });
    });

  app.patch<{ Params: { id: string } }>("/api/v1/processes/:id/followup",
    { config: permissionConfig("processes.write") }, async (request, reply) => {
      const id = z.uuid().safeParse(request.params.id); const body = request.body as { fields?: unknown; reason?: unknown } | null;
      const fields = validateFields(body?.fields, processFields); const why = reason.safeParse(body?.reason);
      if (!id.success || !fields || !why.success) return problem(reply, 400, "INVALID_FOLLOWUP", "Revise os campos do IP.");
      let auth: ReturnType<typeof context>;
      try { auth = context(request, true); } catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const found = await client.query(`SELECT * FROM imports.import_process WHERE id=$1 AND importer=ANY($2::text[]) FOR UPDATE`, [id.data, auth.scopes]);
        if (!found.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "IP não encontrado.");
        checkVersion(found.rows[0], auth.version!);
        if (found.rows[0].record_status !== "ACTIVE") throw new BusinessError(409, "IP_NOT_ACTIVE", "Draft or cancelled IPs cannot be edited here.");
        if (found.rows[0].lifecycle_status === "CLOSED")
          throw new BusinessError(409, "PROCESS_CLOSED", "Reabra o IP antes de editar os dados do Pós Embarque.");
        const stored = Object.fromEntries(Object.entries(processFields).map(([key, [column]]) => [key, found.rows[0][column]]));
        const dates = checkShipmentDates(stored, fields);
        if (dates.errors.length) {
          throw new BusinessError(400, "IP_DATE_SEQUENCE_INVALID", `Revise as datas do IP: ${dates.errors.join("; ")}.`);
        }
        const keys = Object.keys(fields); const sql = keys.map((key, index) => `${processFields[key][0]}=$${index + 2}`).join(",");
        const changed = await client.query(`UPDATE imports.import_process SET ${sql},version=version+1,updated_at=now() WHERE id=$1 RETURNING version::text`,
          [id.data, ...keys.map(key => fields[key])]);
        await record(client, "IMPORT_PROCESS", id.data, "IMPORT_PROCESS", id.data, "FOLLOWUP_UPDATE", found.rows[0], fields, auth.actor, why.data);
        return { id: id.data, version: changed.rows[0].version, warnings: dates.warnings };
      });
    });

  app.post<{ Params: { id: string } }>("/api/v1/processes/:id/documents",
    { config: permissionConfig("processes.write") }, async (request, reply) => {
      const id = z.uuid().safeParse(request.params.id); const body = docSchema.safeParse(request.body);
      if (!id.success || !body.success) return problem(reply, 400, "INVALID_DOCUMENT", "Revise o documento.");
      if (body.data.kind === "BL") return problem(reply, 400, "BL_IS_IP_FIELD", billIsIpField);
      let auth: ReturnType<typeof context>;
      try { auth = context(request, false, true); } catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const process = await client.query(`SELECT * FROM imports.import_process WHERE id=$1 AND importer=ANY($2::text[]) FOR UPDATE`, [id.data, auth.scopes]);
        if (!process.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "IP não encontrado.");
        if (process.rows[0].record_status !== "ACTIVE") throw new BusinessError(409, "IP_NOT_ACTIVE", "Draft or cancelled IPs cannot receive documents.");
        if (process.rows[0].lifecycle_status === "CLOSED")
          throw new BusinessError(409, "PROCESS_CLOSED", "Reabra o IP antes de alterar seus documentos.");
        const claim = await receipt(client, auth.actor.userId, auth.key!, "PROCESS_DOCUMENT", { processId: id.data, ...body.data });
        if (claim.existingId) return { id: claim.existingId, replayed: true };
        const d = body.data; const docId = randomUUID();
        await client.query(`INSERT INTO imports.process_document
          (id,process_id,purchase_order_item_id,kind,number,issue_date,homologation_date,quantity,unit_price,amount,currency_code,notes)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [docId, id.data, d.purchaseOrderItemId, d.kind, d.number, d.issueDate, d.homologationDate,
            d.quantity, d.unitPrice, d.amount, d.currencyCode, d.notes]);
        await client.query(`UPDATE imports.import_process SET version=version+1,updated_at=now() WHERE id=$1`, [id.data]);
        await saveReceipt(client, auth.actor.userId, auth.key!, claim.hash, "PROCESS_DOCUMENT", docId);
        await record(client, "IMPORT_PROCESS", id.data, "PROCESS_DOCUMENT", docId, "CREATE", null, d, auth.actor, d.reason);
        return { id: docId, version: "1" };
      }, 201);
    });

  app.patch<{ Params: { id: string; docId: string } }>("/api/v1/processes/:id/documents/:docId",
    { config: permissionConfig("processes.write") }, async (request, reply) => {
      const id = z.uuid().safeParse(request.params.id); const docId = z.uuid().safeParse(request.params.docId);
      const body = docPatch.safeParse(request.body);
      if (!id.success || !docId.success || !body.success) return problem(reply, 400, "INVALID_DOCUMENT", "Revise o documento.");
      let auth: ReturnType<typeof context>;
      try { auth = context(request, true); } catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const found = await client.query(`SELECT d.* FROM imports.process_document d JOIN imports.import_process p ON p.id=d.process_id
          WHERE d.id=$1 AND d.process_id=$2 AND d.status='ACTIVE' AND p.importer=ANY($3::text[])
            AND p.lifecycle_status='OPEN' AND p.record_status='ACTIVE' FOR UPDATE OF d, p`, [docId.data, id.data, auth.scopes]);
        if (!found.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "Documento não encontrado ou IP encerrado.");
        if (found.rows[0].kind === "BL") throw new BusinessError(400, "BL_IS_IP_FIELD", billIsIpField);
        checkVersion(found.rows[0], auth.version!);
        const d = body.data;
        if (found.rows[0].kind !== "INVOICE" && (d.quantity !== null || d.unitPrice !== null || d.amount !== null || d.currencyCode !== null))
          throw new BusinessError(400, "INVALID_DOCUMENT", "Somente Invoice aceita quantidade e preço.");
        if (found.rows[0].kind !== "NF" && d.homologationDate !== null)
          throw new BusinessError(400, "INVALID_DOCUMENT", "Homologação é própria da NF.");
        const changed = await client.query(`UPDATE imports.process_document SET number=$2,issue_date=$3,homologation_date=$4,
          quantity=$5,unit_price=$6,amount=$7,currency_code=$8,notes=$9,version=version+1,updated_at=now()
          WHERE id=$1 RETURNING version::text`, [docId.data, d.number, d.issueDate, d.homologationDate,
            d.quantity, d.unitPrice, d.amount, d.currencyCode, d.notes]);
        await client.query(`UPDATE imports.import_process SET version=version+1,updated_at=now() WHERE id=$1`, [id.data]);
        await record(client, "IMPORT_PROCESS", id.data, "PROCESS_DOCUMENT", docId.data, "UPDATE", found.rows[0], d, auth.actor, d.reason);
        return { id: docId.data, version: changed.rows[0].version };
      });
    });

  app.delete<{ Params: { id: string; docId: string } }>("/api/v1/processes/:id/documents/:docId",
    { config: permissionConfig("processes.write") }, async (request, reply) => {
      const id = z.uuid().safeParse(request.params.id); const docId = z.uuid().safeParse(request.params.docId);
      const why = z.object({ reason }).strict().safeParse(request.body);
      if (!id.success || !docId.success || !why.success) return problem(reply, 400, "INVALID_DOCUMENT", "Informe a justificativa.");
      let auth: ReturnType<typeof context>;
      try { auth = context(request, true); } catch (error) { if (error instanceof BusinessError) return problem(reply, error.status, error.code, error.message); throw error; }
      return transaction(pool, reply, async client => {
        const found = await client.query(`SELECT d.* FROM imports.process_document d JOIN imports.import_process p ON p.id=d.process_id
          WHERE d.id=$1 AND d.process_id=$2 AND d.status='ACTIVE' AND p.importer=ANY($3::text[])
            AND p.lifecycle_status='OPEN' AND p.record_status='ACTIVE' FOR UPDATE OF d, p`, [docId.data, id.data, auth.scopes]);
        if (!found.rows[0]) throw new BusinessError(404, "RESOURCE_NOT_FOUND", "Documento não encontrado ou IP encerrado.");
        checkVersion(found.rows[0], auth.version!);
        await client.query(`UPDATE imports.process_document SET status='CANCELLED',version=version+1,updated_at=now() WHERE id=$1`, [docId.data]);
        await client.query(`UPDATE imports.import_process SET version=version+1,updated_at=now() WHERE id=$1`, [id.data]);
        await record(client, "IMPORT_PROCESS", id.data, "PROCESS_DOCUMENT", docId.data, "CANCEL", found.rows[0], { status: "CANCELLED" }, auth.actor, why.data.reason);
        return { id: docId.data, status: "CANCELLED" };
      });
    });
}
