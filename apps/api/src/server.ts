import Fastify from "fastify";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { Pool } from "pg";
import { registerAuthRoutes } from "./auth.js";
import { registerAuthorization } from "./authorization.js";
import { registerPurchaseOrderReadRoutes } from "./purchase-orders.js";
import { registerProcessReadRoutes } from "./processes.js";
import { registerDataIssueRoutes } from "./data-issues.js";
import { registerQualityRuleRoutes } from "./quality-rules.js";
import { registerQualityFixRoutes } from "./quality-fixes.js";
import { registerAdminUserRoutes } from "./admin-users.js";
import { registerCatalogRoutes } from "./catalog.js";
import { registerTaxTreatmentRoutes } from "./tax-treatments.js";
import { registerTaxRateRoutes } from "./tax-rates.js";
import { registerIcmsRateRoutes } from "./icms-rates.js";
import { registerReferenceLoadRoutes } from "./reference-loads.js";
import { registerSourceAuditRoutes } from "./source-audit.js";
import { registerAdminOutboxRoutes } from "./admin-outbox.js";
import { registerOperationalRoutes } from "./operations.js";
import { registerE2eTargetRoutes } from "./e2e-targets.js";
import { registerFollowupRoutes } from "./followup.js";
import { registerPurchaseRequestRoutes } from "./purchase-requests.js";
import { registerExportJobRoutes } from "./export-jobs.js";
import { E2E_CALCULATION_CONCURRENCY, registerShipmentLineRoutes } from "./shipment-lines.js";
import { registerClearanceEstimateRoutes } from "./clearance-estimates.js";
import { registerPostShipmentDashboardRoutes } from "./post-shipment-dashboard.js";
import { registerPreShipmentDashboardRoutes } from "./pre-shipment-dashboard.js";
import { registerFollowUpRoutes } from "./follow-up.js";
import { createWorkGate } from "./work-gate.js";
import { registerSupplierAliasRoutes } from "./supplier-aliases.js";
import { registerApiErrorHandler } from "./api-error-response.js";
import { gatewayTokenMatches, rateLimitKey } from "./rate-limit-key.js";

const gatewayToken = process.env.GATEWAY_TOKEN;
const connectionString = process.env.DATABASE_URL;

if (!gatewayToken || Buffer.byteLength(gatewayToken) < 32) {
  throw new Error("GATEWAY_TOKEN ausente ou curto demais.");
}
if (!connectionString) throw new Error("DATABASE_URL não configurada na VPS.");

const parsedDatabaseUrl = new URL(connectionString);
const loopbackHosts = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const isHomologationDatabase = parsedDatabaseUrl.pathname === "/erp_po_totvs_hml";
const ncmAutoRefreshTime = process.env.NCM_AUTO_REFRESH_TIME
  ?? (isHomologationDatabase ? "06:00,12:00" : undefined);
if (ncmAutoRefreshTime && !isHomologationDatabase) {
  throw new Error("A sincronização automática de NCM só pode ser ativada no banco erp_po_totvs_hml.");
}
const ncmRatesRefreshTime = process.env.NCM_RATES_REFRESH_TIME
  ?? (isHomologationDatabase ? "07:00" : undefined);
if (ncmRatesRefreshTime && !isHomologationDatabase) {
  throw new Error("A atualização automática das alíquotas por NCM só pode ser ativada no banco erp_po_totvs_hml.");
}
if (process.env.NODE_ENV === "production" && !loopbackHosts.has(parsedDatabaseUrl.hostname)) {
  throw new Error("A conexão PostgreSQL de produção deve permanecer local à VPS.");
}

const pool = new Pool({
  connectionString,
  max: Number(process.env.DATABASE_POOL_MAX ?? 5),
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 5_000,
  allowExitOnIdle: false,
});

const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL ?? "info",
    redact: ["req.headers.cookie", "req.headers.authorization", "req.headers.x-import-erp-gateway-token"],
  },
  bodyLimit: 1_048_576,
});
pool.on("error", (error) => {
  app.log.error({ code: "DATABASE_CONNECTION_LOST", message: error.message },
    "Conexão ociosa com PostgreSQL encerrada");
});

await app.register(helmet);
await app.register(rateLimit, {
  max: 300,
  timeWindow: "1 minute",
  keyGenerator: request => rateLimitKey(request, gatewayToken),
});
await app.register(cookie);

app.addHook("onRequest", async (request, reply) => {
  if (request.url === "/health/live") return;

  if (!gatewayTokenMatches(request.headers["x-import-erp-gateway-token"], gatewayToken)) {
    return reply.code(401).send({ error: "Não autorizado." });
  }
});

await registerAuthorization(app, pool);
await registerAuthRoutes(app, pool);
await registerPurchaseOrderReadRoutes(app, pool);
await registerProcessReadRoutes(app, pool);
await registerDataIssueRoutes(app, pool);
await registerQualityRuleRoutes(app, pool);
await registerQualityFixRoutes(app, pool);
await registerAdminUserRoutes(app, pool);
await registerCatalogRoutes(app, pool, { ncmAutoRefreshTime });
await registerTaxTreatmentRoutes(app, pool, {
  credentials: isHomologationDatabase && process.env.TTCE_CLIENT_ID
    && process.env.TTCE_CLIENT_SECRET && process.env.TTCE_ROLE_TYPE
    ? { clientId: process.env.TTCE_CLIENT_ID, clientSecret: process.env.TTCE_CLIENT_SECRET,
      roleType: process.env.TTCE_ROLE_TYPE, origin: process.env.TTCE_ORIGIN } : undefined,
});
await registerTaxRateRoutes(app, pool, { refreshTime: ncmRatesRefreshTime });
await registerIcmsRateRoutes(app, pool);
await registerReferenceLoadRoutes(app, pool);
await registerSourceAuditRoutes(app, pool);
await registerAdminOutboxRoutes(app, pool);
await registerOperationalRoutes(app, pool);
await registerFollowupRoutes(app, pool);
await registerE2eTargetRoutes(app, pool);
await registerPurchaseRequestRoutes(app, pool);
await registerExportJobRoutes(app, pool);
// One queue for every route that recalculates all the lines of the filters (End to End, pre- and post-shipment).
const lineCalculationGate = createWorkGate(E2E_CALCULATION_CONCURRENCY);
await registerShipmentLineRoutes(app, pool, lineCalculationGate);
await registerPreShipmentDashboardRoutes(app, pool, lineCalculationGate);
await registerPostShipmentDashboardRoutes(app, pool, lineCalculationGate);
await registerFollowUpRoutes(app, pool, lineCalculationGate);
await registerClearanceEstimateRoutes(app, pool);
await registerSupplierAliasRoutes(app, pool);

app.get("/health/live", async () => ({ status: "ok" }));

app.get("/health/ready", async (_request, reply) => {
  try {
    await pool.query("SELECT 1");
    return { status: "ok" };
  } catch {
    return reply.code(503).send({ status: "unavailable" });
  }
});

app.setNotFoundHandler(async (_request, reply) => {
  return reply.code(404).send({ error: "Recurso não encontrado." });
});

registerApiErrorHandler(app);

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "Encerrando API");
  await app.close();
  await pool.end();
  process.exit(0);
};

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST ?? "127.0.0.1";
await app.listen({ port, host });
