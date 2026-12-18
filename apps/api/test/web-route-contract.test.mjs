import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import Fastify from "fastify";
import { registerAuthRoutes } from "../dist/auth.js";
import { registerAuthorization } from "../dist/authorization.js";
import { registerPurchaseOrderReadRoutes } from "../dist/purchase-orders.js";
import { registerProcessReadRoutes } from "../dist/processes.js";
import { registerDataIssueRoutes } from "../dist/data-issues.js";
import { registerQualityRuleRoutes } from "../dist/quality-rules.js";
import { registerQualityFixRoutes } from "../dist/quality-fixes.js";
import { registerAdminUserRoutes } from "../dist/admin-users.js";
import { registerCatalogRoutes } from "../dist/catalog.js";
import { registerTaxTreatmentRoutes } from "../dist/tax-treatments.js";
import { registerTaxRateRoutes } from "../dist/tax-rates.js";
import { registerIcmsRateRoutes } from "../dist/icms-rates.js";
import { registerSourceAuditRoutes } from "../dist/source-audit.js";
import { registerAdminOutboxRoutes } from "../dist/admin-outbox.js";
import { registerOperationalRoutes } from "../dist/operations.js";
import { registerFollowupRoutes } from "../dist/followup.js";
import { registerE2eTargetRoutes } from "../dist/e2e-targets.js";
import { registerPurchaseRequestRoutes } from "../dist/purchase-requests.js";
import { registerShipmentLineRoutes } from "../dist/shipment-lines.js";
import { registerPreShipmentDashboardRoutes } from "../dist/pre-shipment-dashboard.js";
import { registerPostShipmentDashboardRoutes } from "../dist/post-shipment-dashboard.js";
import { registerSupplierAliasRoutes } from "../dist/supplier-aliases.js";
import { registerReferenceLoadRoutes } from "../dist/reference-loads.js";
import { registerFollowUpRoutes } from "../dist/follow-up.js";

// Routes called by the Next.js app. Fastify's own router is checked, so a
// missing registration or a changed method fails before a browser test.
const webRoutes = [
  ["GET", "/auth/me"], ["GET", "/auth/csrf"], ["POST", "/auth/local/login"],
  ["POST", "/auth/local/password"], ["POST", "/auth/logout"],
  ["GET", "/api/v1/importers"],
  ["GET", "/api/v1/ncms/:id/tax-treatments"],
  ["GET", "/api/v1/ncm-rates"], ["GET", "/api/v1/ncm-rates/status"], ["GET", "/api/v1/ncm-rates/:code"],
  ["POST", "/api/v1/ncm-rates/refresh"], ["POST", "/api/v1/ncm-rates/pis-cofins-exceptions"],
  ["PATCH", "/api/v1/ncm-rates/pis-cofins-exceptions/:id"],
  ["GET", "/api/v1/ncm-rates/:code/estimate"], ["GET", "/api/v1/icms-rates"],
  ["POST", "/api/v1/icms-rates/rates"], ["PATCH", "/api/v1/icms-rates/rates/:id"], ["PATCH", "/api/v1/icms-rates/states/:uf"],
  ["POST", "/api/v1/icms-rates/benefits"], ["PATCH", "/api/v1/icms-rates/benefits/:id"],
  ["PATCH", "/api/v1/icms-rates/importers/:importer"],
  ["GET", "/api/v1/reference-loads"], ["GET", "/api/v1/reference-loads/audit-reference"],
  ["GET", "/api/v1/reference-loads/pending-ncms"], ["POST", "/api/v1/reference-loads/preview"],
  ["POST", "/api/v1/reference-loads"], ["GET", "/api/v1/reference-loads/mrp-plan"],
  ["GET", "/api/v1/purchase-orders"], ["GET", "/api/v1/purchase-orders/summary"],
  ["GET", "/api/v1/purchase-order-lines"], ["GET", "/api/v1/purchase-order-lines/e2e-stages"],
  ["GET", "/api/v1/purchase-order-lines/filter-options"],
  ["GET", "/api/v1/purchase-orders/:id/overview"],
  ["GET", "/api/v1/purchase-orders/:id/history-items"],
  ["GET", "/api/v1/purchase-orders/:id/operational"],
  ["GET", "/api/v1/purchase-orders/invoice-candidates"],
  ["POST", "/api/v1/purchase-orders/invoice-candidates/batch"],
  ["POST", "/api/v1/purchase-orders/invoice-candidates/by-product"],
  ["GET", "/api/v1/purchase-requests"], ["POST", "/api/v1/purchase-requests"],
  ["GET", "/api/v1/purchase-requests/:id/history"], ["PATCH", "/api/v1/purchase-requests/:id"],
  ["DELETE", "/api/v1/purchase-requests/:id"],
  ["GET", "/api/v1/purchase-orders/:id/followup"],
  ["POST", "/api/v1/purchase-orders"], ["POST", "/api/v1/purchase-orders/complete"],
  ["POST", "/api/v1/purchase-orders/preflight"],
  ["PATCH", "/api/v1/purchase-orders/:id"],
  ["POST", "/api/v1/purchase-orders/:id/cancel"],
  ["POST", "/api/v1/purchase-orders/:id/close"],
  ["POST", "/api/v1/purchase-orders/:id/reopen"],
  ["POST", "/api/v1/purchase-orders/:id/reactivate"],
  ["POST", "/api/v1/purchase-orders/:id/restore"],
  ["DELETE", "/api/v1/purchase-orders/:id"],
  ["POST", "/api/v1/purchase-orders/:id/reimport/preview"],
  ["POST", "/api/v1/purchase-orders/:id/reimport"],
  ["POST", "/api/v1/purchase-orders/:id/replace/preview"],
  ["POST", "/api/v1/purchase-orders/:id/replace"],
  ["POST", "/api/v1/purchase-orders/:id/purchase-request"],
  ["POST", "/api/v1/purchase-orders/:id/items"],
  ["POST", "/api/v1/purchase-orders/:id/items/:itemId/remove"],
  ["POST", "/api/v1/purchase-orders/:id/items/complete"],
  ["PATCH", "/api/v1/purchase-orders/:id/items/:itemId"],
  ["PATCH", "/api/v1/purchase-orders/:id/items/:itemId/complete"],
  ["PATCH", "/api/v1/purchase-orders/:id/items/followup"],
  ["PATCH", "/api/v1/purchase-orders/:id/items/:itemId/followup"],
  ["POST", "/api/v1/purchase-orders/:id/allocations"],
  ["PATCH", "/api/v1/purchase-orders/:id/allocations/:allocationId"],
  ["DELETE", "/api/v1/purchase-orders/:id/allocations/:allocationId"],
  ["GET", "/api/v1/processes"], ["GET", "/api/v1/processes/:id"],
  ["GET", "/api/v1/processes/:id/items"], ["GET", "/api/v1/processes/:id/followup"],
  ["POST", "/api/v1/processes"], ["PATCH", "/api/v1/processes/:id"],
  ["POST", "/api/v1/processes/import-invoice"],
  ["GET", "/api/v1/processes/invoice-duplicates"],
  ["PATCH", "/api/v1/processes/:id/followup"],
  ["POST", "/api/v1/processes/:id/close"], ["POST", "/api/v1/processes/:id/reopen"],
  ["POST", "/api/v1/processes/:id/cancel"],
  ["DELETE", "/api/v1/processes/:id"], ["POST", "/api/v1/processes/:id/reactivate"],
  ["POST", "/api/v1/processes/:id/restore"],
  ["POST", "/api/v1/processes/:id/documents"],
  ["PATCH", "/api/v1/processes/:id/documents/:docId"],
  ["DELETE", "/api/v1/processes/:id/documents/:docId"],
  ["GET", "/api/v1/operational-values"], ["POST", "/api/v1/operational-values"],
  ["DELETE", "/api/v1/operational-values/:id"],
  ["GET", "/api/v1/data-issues"], ["POST", "/api/v1/data-issues/:id/resolve"],
  ["GET", "/api/v1/quality/current"], ["POST", "/api/v1/quality/current/waivers"],
  ["POST", "/api/v1/quality/current/waivers/:id/revoke"], ["POST", "/api/v1/quality/current/fixes"],
  ["GET", "/api/v1/source-rows"], ["GET", "/api/v1/source-rows/column-values"],
  ["GET", "/api/v1/follow-up/rows"], ["GET", "/api/v1/follow-up/filter-options"],
  ["GET", "/api/v1/reports/summary"],
  ["GET", "/api/v1/reports/pre-shipment/summary"], ["GET", "/api/v1/reports/pre-shipment/lines"],
  ["GET", "/api/v1/reports/pre-shipment/filter-options"],
  ["GET", "/api/v1/reports/post-shipment/summary"], ["GET", "/api/v1/reports/post-shipment/lines"],
  ["GET", "/api/v1/reports/post-shipment/filter-options"],
  ["GET", "/api/v1/e2e-targets"], ["POST", "/api/v1/e2e-targets"], ["PATCH", "/api/v1/e2e-targets/:id"],
  ["GET", "/api/v1/pending-import-items"], ["GET", "/api/v1/unassigned-po-items"],
  ["GET", "/api/v1/admin/users"], ["POST", "/api/v1/admin/users"],
  ["PATCH", "/api/v1/admin/users/:id"],
  ["POST", "/api/v1/admin/users/:id/reset-password"],
  ["GET", "/api/v1/admin/importers"], ["GET", "/api/v1/admin/outbox"],
  ["GET", "/api/v1/suppliers/options"], ["GET", "/api/v1/products/options"],
  ["GET", "/api/v1/suppliers/:id/exporter-aliases"], ["POST", "/api/v1/suppliers/:id/exporter-aliases"],
  ["POST", "/api/v1/suppliers/:id/exporter-aliases/:aliasId/remove"],
  ...["suppliers", "products", "ncms"].flatMap(resource => [
    ["GET", `/api/v1/${resource}`],
    ["GET", `/api/v1/${resource}/candidates`], ["GET", `/api/v1/${resource}/:id`],
    ["GET", `/api/v1/${resource}/:id/history`],
    ["POST", `/api/v1/${resource}`], ["PATCH", `/api/v1/${resource}/:id`],
    ...(resource === "ncms" ? [
      ["GET", "/api/v1/ncms/official-search"],
      ["POST", "/api/v1/ncms/import-official"], ["POST", "/api/v1/ncms/refresh-official"],
    ] : []),
    ...(resource === "products" ? [["POST", "/api/v1/products/bulk"],
      ["GET", "/api/v1/products/:id/price-history"]] : []),
  ]),
];

test("all Next.js API calls have a registered API method and path", async t => {
  const app = Fastify();
  t.after(() => app.close());
  const unusedPool = { query() { throw new Error("Route test must not query a database"); } };
  await registerAuthorization(app, unusedPool);
  await registerAuthRoutes(app, unusedPool);
  await registerPurchaseOrderReadRoutes(app, unusedPool);
  await registerProcessReadRoutes(app, unusedPool);
  await registerDataIssueRoutes(app, unusedPool);
  await registerQualityRuleRoutes(app, unusedPool);
  await registerQualityFixRoutes(app, unusedPool);
  await registerAdminUserRoutes(app, unusedPool);
  await registerCatalogRoutes(app, unusedPool);
  await registerTaxTreatmentRoutes(app, unusedPool);
  await registerTaxRateRoutes(app, unusedPool);
  await registerIcmsRateRoutes(app, unusedPool);
  await registerSourceAuditRoutes(app, unusedPool);
  await registerAdminOutboxRoutes(app, unusedPool);
  await registerOperationalRoutes(app, unusedPool);
  await registerFollowupRoutes(app, unusedPool);
  await registerE2eTargetRoutes(app, unusedPool);
  await registerPurchaseRequestRoutes(app, unusedPool);
  await registerShipmentLineRoutes(app, unusedPool);
  await registerPreShipmentDashboardRoutes(app, unusedPool);
  await registerPostShipmentDashboardRoutes(app, unusedPool);
  await registerSupplierAliasRoutes(app, unusedPool);
  await registerReferenceLoadRoutes(app, unusedPool);
  await registerFollowUpRoutes(app, unusedPool);
  for (const [method, url] of webRoutes) {
    assert.equal(app.hasRoute({ method, url }), true, `${method} ${url} is missing`);
  }
});

// Decision of 2026-11-26: no import request flow; records enter only after export from Protheus.
// The tables of M011–M013 stay in the database, but no route or permission reaches them.
test("the API has no native import request routes or permissions", async () => {
  const server = await readFile(new URL("../src/server.ts", import.meta.url), "utf8");
  const authorization = await readFile(new URL("../src/authorization.ts", import.meta.url), "utf8");
  assert.doesNotMatch(server, /registerRequestRoutes|"\.\/requests\.js"/u);
  assert.doesNotMatch(authorization, /"requests\.(read|write)"/u);
  await assert.rejects(access(new URL("../src/requests.ts", import.meta.url)));
});
