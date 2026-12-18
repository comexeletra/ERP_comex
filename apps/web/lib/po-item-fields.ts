import type { FieldLabelKey } from "./i18n/labels";

export type OperationalField = {
  key: string;
  labelKey?: FieldLabelKey;
  type?: "date" | "number" | "money" | "boolean" | "select";
  max?: number;
  entity?: string;
};

export type OperationalFieldDraft = Record<string, string>;

export const purchaseOrderItemFields: OperationalField[] = [
  { key: "necessityDate", type: "date" },
  { key: "scNumber", max: 80 },
  { key: "scDate", type: "date" },
  { key: "scApprovalDate", type: "date" },
  { key: "commercialPlanReceivedDate", type: "date" },
  { key: "priority", type: "select", entity: "priority" },
  { key: "demand", type: "select", entity: "demand" },
  { key: "requester", type: "select", entity: "requester" },
  { key: "purpose", type: "select", entity: "purpose" },
  { key: "costCenter", type: "select", entity: "cost_center" },
  { key: "draftPo", max: 80 },
  { key: "poApprovalDate", type: "date" },
  { key: "poSentDate", type: "date" },
  { key: "category", type: "select", entity: "category" },
  { key: "productGroup", type: "select", entity: "product_group" },
  { key: "group", type: "select", entity: "group" },
  { key: "ncm", max: 16 },
  { key: "remarks", max: 4000 },
  { key: "mrpCompletedDate", type: "date" },
  { key: "targetMrpDays", type: "number" },
  { key: "targetOrderDays", type: "number" },
  { key: "targetShipmentDays", type: "number" },
  { key: "targetPortDays", type: "number" },
  { key: "targetTransitDays", type: "number" },
  { key: "targetCustomsDays", type: "number" },
];

// Dados da PO inteira, preenchidos uma vez para todos os produtos (o analista não os repete por produto).
const sharedItemFieldKeys = new Set([
  "necessityDate", "scNumber", "scDate", "scApprovalDate", "commercialPlanReceivedDate", "requester",
  "purpose", "mrpCompletedDate", "poApprovalDate", "poSentDate", "priority", "demand", "draftPo", "group", "category",
]);
export const purchaseOrderCommonItemFields = purchaseOrderItemFields.filter(field => sharedItemFieldKeys.has(field.key));
export const purchaseOrderSpecificItemFields = purchaseOrderItemFields.filter(field => !sharedItemFieldKeys.has(field.key));
// "group" só existe quando o banco tem a coluna (supportsGroup).
export function purchaseOrderCommonFields(supportsGroup: boolean) {
  return supportsGroup ? purchaseOrderCommonItemFields : purchaseOrderCommonItemFields.filter(field => field.key !== "group");
}
export function purchaseOrderSpecificFields(supportsGroup: boolean) {
  return supportsGroup ? purchaseOrderSpecificItemFields
    : purchaseOrderSpecificItemFields.filter(field => field.key !== "group");
}

export function blankPurchaseOrderItemFields(): OperationalFieldDraft {
  return Object.fromEntries(purchaseOrderItemFields.map(field => [field.key, ""]));
}

export function purchaseOrderItemFieldsPayload(values: OperationalFieldDraft, includeEmpty = false,
  fields: OperationalField[] = purchaseOrderItemFields) {
  return fields.reduce<Record<string, string | number | null>>((payload, field) => {
    const value = values[field.key]?.trim() ?? "";
    if (!value && !includeEmpty) return payload;
    payload[field.key] = !value ? null : field.type === "number" ? Number(value) : value;
    return payload;
  }, {});
}

