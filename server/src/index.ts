import { ensureGlobalPostcodeSchema } from "./services/globalPostcodes.js";
import "./boot.js";
import express from "express";
import { createServer } from "http";
import cors from "cors";
import dotenv from "dotenv";
import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import { connectDB } from "./config/db.js";
import { ensureOperationsSchema } from "./services/operationsSchema.js";
import { loadStatusOverrides } from "./services/operationalSettings.js";
import { ensureLabelDownloadSchema } from "./services/labelDownloads.js";
import logger from "./config/logger.js";
import { getCorsOptions } from "./config/cors.js";
import { assertRuntimeConfig } from "./config/runtime.js";
import { resolveAssetsDir } from "./config/email.js";
import routes from "./routes/index.js";
import { ensureInternationalSchema } from "./services/international.js";
import { seedAdminUser } from "./seeds/adminUser.js";
import { seedAdminRolePresets } from "./seeds/rolePresets.js";
import { seedPlans } from "./services/plan.js";
import { seedReferenceData } from "./services/referenceData.js";
import { ensureB2bZoneCatalog } from "./services/b2bZoneCatalog.js";
import { applyAdditiveMigrations } from "./services/additiveMigrations.js";
import { startAllCrons } from "./cron/index.js";
import { logShopifyConfigStatus } from "./config/shopify.js";
import { initRealtime } from "./services/realtime.js";
import { verifyMailer } from "./services/mailer.js";
import { ensureBookingProtectionSchema } from "./services/bookingProtection.js";
import { ensureCourierPrioritySchema } from "./services/courierPriority.js";
import { ensureCreditBillingSchema } from "./scripts/ensureCreditBilling.js";
import { ensureWebhookDeliveryAuditSchema } from "./services/webhookSchema.js";
import { ensureProviderCostLedgerSchema } from "./scripts/ensureProviderCostLedger.js";
import { ensureCommercialVersions } from "./scripts/ensureCommercialVersions.js";
import "./cron/invoiceCron.js";
import "./cron/trackingCron.js";
import "./cron/storeSyncCron.js";
import "./cron/shipmentDigestCron.js";
import "./cron/webhookDeliveryCron.js";
import "./cron/providerCostCron.js";
import "./cron/walletCreditCron.js";

dotenv.config();

const app = express();
app.set("trust proxy", 1);
const PORT = Number(process.env.PORT);

const morganStream = { write: (msg: string) => logger.http(msg.trimEnd()) };

app.use(helmet());
app.use(
  morgan(":method :url :status :res[content-length] – :response-time ms", {
    stream: morganStream,
  }),
);

app.use(cors(getCorsOptions()));

app.use(
  express.json({
    limit: "5mb",
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  }),
);
app.use(cookieParser());

// Publicly served brand assets (e.g. the logo used in HTML emails). Emails are
// opened in external clients whose image proxies fetch this over the internet,
// so the route must be unauthenticated and embeddable cross-origin (helmet's
// default Cross-Origin-Resource-Policy: same-origin would otherwise block it).
app.use(
  "/assets",
  express.static(resolveAssetsDir(), {
    setHeaders: (res) => {
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("Cache-Control", "public, max-age=86400");
    },
  }),
);

app.use("/api", routes);

async function start() {
  assertRuntimeConfig();
  await connectDB();
  logger.info(
    "[Migrations] " + JSON.stringify(await applyAdditiveMigrations()),
  );
  await ensureOperationsSchema();
  await loadStatusOverrides();
  await ensureInternationalSchema();
  await ensureGlobalPostcodeSchema();
  await ensureLabelDownloadSchema();
  await ensureBookingProtectionSchema();
  await ensureCourierPrioritySchema();
  await ensureCreditBillingSchema();
  await ensureWebhookDeliveryAuditSchema();
  await ensureProviderCostLedgerSchema();
  await seedAdminUser();
  await seedAdminRolePresets();
  await seedPlans();
  await ensureCommercialVersions();
  logger.info("[ReferenceData] " + JSON.stringify(await seedReferenceData()));
  logger.info("[B2BZones] inserted=" + await ensureB2bZoneCatalog());
  startAllCrons();
  logShopifyConfigStatus();
  // Non-blocking: a bad SMTP config should surface in the logs, not stop boot.
  void verifyMailer();
  const httpServer = createServer(app);
  initRealtime(httpServer);
  httpServer.listen(PORT, process.env.HOST || "0.0.0.0", () => {
    logger.info(`Server listening on port ${PORT}`);
  });
}

start().catch((err) => {
  process.stderr.write(`[boot] Failed to start server: ${err?.stack ?? err}\n`);
  logger.error("Failed to start server", err);
  setTimeout(() => process.exit(1), 100);
});
