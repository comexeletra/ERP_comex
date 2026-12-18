import assert from "node:assert/strict";
import test from "node:test";
import { blankPurchaseOrderItemFields, purchaseOrderCommonFields, purchaseOrderItemFields,
  purchaseOrderSpecificFields } from "../lib/po-item-fields.ts";

const keys = fields => fields.map(field => field.key);

test("the PO-level fields are shared by every product: Draft PO, Group, priority and demand", () => {
  const shared = keys(purchaseOrderCommonFields(true));
  for (const key of ["draftPo", "group", "priority", "demand"]) assert.ok(shared.includes(key), `${key} is shared`);
  const specific = keys(purchaseOrderSpecificFields(true));
  for (const key of ["draftPo", "group", "priority", "demand"]) assert.equal(specific.includes(key), false, `${key} is not per product`);
});

test("the fields already shared stay shared and the product fields stay per product", () => {
  const shared = keys(purchaseOrderCommonFields(true));
  for (const key of ["necessityDate", "scNumber", "scDate", "scApprovalDate", "commercialPlanReceivedDate", "requester", "purpose",
    "mrpCompletedDate", "poApprovalDate", "poSentDate"]) assert.ok(shared.includes(key), `${key} is shared`);
  const specific = keys(purchaseOrderSpecificFields(true));
  for (const key of ["costCenter", "category", "productGroup", "ncm", "remarks"]) assert.ok(specific.includes(key), `${key} is per product`);
});

test("without Group support in the database the Group field is in neither list", () => {
  assert.equal(keys(purchaseOrderCommonFields(false)).includes("group"), false);
  assert.equal(keys(purchaseOrderSpecificFields(false)).includes("group"), false);
});

test("every field is either shared or per product, never both", () => {
  const shared = keys(purchaseOrderCommonFields(true));
  const specific = keys(purchaseOrderSpecificFields(true));
  assert.deepEqual(shared.filter(key => specific.includes(key)), []);
  assert.deepEqual([...shared, ...specific].sort(), keys(purchaseOrderItemFields).sort());
  assert.deepEqual(Object.keys(blankPurchaseOrderItemFields()).sort(), keys(purchaseOrderItemFields).sort());
});
