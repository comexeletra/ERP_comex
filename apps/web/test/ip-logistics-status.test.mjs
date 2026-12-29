import assert from "node:assert/strict";
import test from "node:test";
import { deriveLogisticsStatus, logisticsStatusField, logisticsStatusPayload } from "../lib/ip-logistics-status.ts";

const bl = "2026-03-30", arrival = "2026-05-20", delivery = "2026-05-27";

// The same twelve cases as apps/api/test/ip-status-sync-hml.integration.mjs (the SQL function of M085).
const matrix = [
  ["delivery only", null, { deliveryDate: delivery }, "DELIVERED"],
  ["delivery without BL", "WAITING SHIPMENT", { arrivalDate: arrival, deliveryDate: delivery }, "DELIVERED"],
  ["BL and arrival", "WAITING ARRIVAL", { blDate: bl, arrivalDate: arrival }, "CUSTOMS CLEARANCE"],
  ["BL only", "WAITING PRODUCTION", { blDate: bl }, "WAITING ARRIVAL"],
  ["arrival without BL", "WAITING SHIPMENT", { arrivalDate: arrival }, "WAITING SHIPMENT"],
  ["arrival without BL keeps no production", "WAITING PRODUCTION", { arrivalDate: arrival }, "WAITING SHIPMENT"],
  ["no dates, production", "WAITING PRODUCTION", {}, "WAITING PRODUCTION"],
  ["no dates, shipment", "WAITING SHIPMENT", {}, "WAITING SHIPMENT"],
  ["no dates, empty stays empty", null, {}, ""],
  ["no dates, blank stays empty", "   ", {}, ""],
  ["no dates, old value contradicts the dates", "WAITING ARRIVAL", {}, "WAITING SHIPMENT"],
  ["no dates, mixed case and spaces", " waiting production ", {}, "WAITING PRODUCTION"],
];

for (const [name, informed, dates, expected] of matrix) {
  test(`logisticsStatusField follows the SQL rule: ${name}`, () => {
    const field = logisticsStatusField(informed, dates, { allowCancel: true });
    assert.equal(field.value, expected);
    assert.equal(field.readOnly, ["DELIVERED", "CUSTOMS CLEARANCE", "WAITING ARRIVAL"].includes(expected));
  });
}

test("deriveLogisticsStatus returns only the three statuses the dates decide", () => {
  assert.equal(deriveLogisticsStatus({ deliveryDate: delivery }), "DELIVERED");
  assert.equal(deriveLogisticsStatus({ blDate: bl, arrivalDate: arrival }), "CUSTOMS CLEARANCE");
  assert.equal(deriveLogisticsStatus({ blDate: bl }), "WAITING ARRIVAL");
  assert.equal(deriveLogisticsStatus({ arrivalDate: arrival }), null);
  assert.equal(deriveLogisticsStatus({}), null);
});

test("an empty or blank date counts as absent", () => {
  assert.equal(deriveLogisticsStatus({ blDate: "", arrivalDate: "  ", deliveryDate: null }), null);
  assert.equal(deriveLogisticsStatus({ blDate: bl, arrivalDate: "" }), "WAITING ARRIVAL");
});

test("without dates the person picks between the manual statuses, and Cancelled only when it is allowed", () => {
  assert.deepEqual(logisticsStatusField(null, {}, { allowCancel: true }).options,
    ["WAITING PRODUCTION", "WAITING SHIPMENT", "CANCELLED"]);
  assert.deepEqual(logisticsStatusField(null, {}, { allowCancel: false }).options,
    ["WAITING PRODUCTION", "WAITING SHIPMENT"]);
});

test("when the dates are not known, a derived stored status is read-only and a manual one is editable", () => {
  assert.equal(logisticsStatusField("CUSTOMS CLEARANCE", null, { allowCancel: true }).readOnly, true);
  assert.equal(logisticsStatusField("DELIVERED", null, { allowCancel: true }).value, "DELIVERED");
  assert.equal(logisticsStatusField("WAITING SHIPMENT", null, { allowCancel: true }).readOnly, false);
  assert.equal(logisticsStatusField("WAITING PRODUCTION", null, { allowCancel: true }).value, "WAITING PRODUCTION");
});

test("logisticsStatusPayload sends what the API will keep: the derived status, a manual one, or null", () => {
  assert.equal(logisticsStatusPayload("WAITING SHIPMENT", { blDate: bl, arrivalDate: arrival }), "CUSTOMS CLEARANCE");
  assert.equal(logisticsStatusPayload("WAITING PRODUCTION", {}), "WAITING PRODUCTION");
  assert.equal(logisticsStatusPayload("", {}), null);
  assert.equal(logisticsStatusPayload("WAITING ARRIVAL", {}), "WAITING SHIPMENT");
});
