// Local browser QA only. Uses an ephemeral Postgres engine and no provider accounts.
import express from "express";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../db/schema.js";
import { ensureOperationsSchema } from "../services/operationsSchema.js";
import * as ops from "../services/operations.js";
import {
  readOperationalSetting,
  saveOperationalSetting,
} from "../services/operationalSettings.js";
import {
  whatsAppSettings,
  saveWhatsAppSettings,
  WHATSAPP_EVENTS,
} from "../services/whatsapp.js";
import { courierStatusMap } from "../config/courierStatusMap.js";
import { INTERNAL_STATUSES } from "../services/operationalSettings.js";
import { businessReportDefinitions } from "../services/businessReports.js";
import { orderSummaryReportDefinition } from "../services/reports.service.js";
if (process.env.OPERATIONS_UI_QA !== "1")
  throw new Error("Run with OPERATIONS_UI_QA=1");
const pg = new PGlite(),
  database = drizzle(pg, { schema }) as any;
const { generateDrizzleJson, generateMigration } = createRequire(
  import.meta.url,
)("drizzle-kit/api") as typeof import("drizzle-kit/api");
for (const statement of await generateMigration(
  generateDrizzleJson({}),
  generateDrizzleJson(schema),
))
  await pg.exec(statement);
await ensureOperationsSchema(database);
const admin = randomUUID(),
  seller = randomUUID();
const owner = {
  id: seller,
  name: "QA Sample Seller",
  businessName: "WOW Sample Store",
  email: "seller@example.invalid",
  role: "user",
  sellerCode: "WOW-QA-001",
  isActive: true,
  onboardingComplete: true,
  isVerified: true,
};
const user = {
  id: admin,
  name: "QA Admin",
  email: "admin@example.invalid",
  role: "superadmin",
  permissions: [],
  assignedSellerIds: [],
  isVerified: true,
  onboardingComplete: true,
};
await database.insert(schema.users).values([user, owner]);
await database
  .insert(schema.wallets)
  .values({ userId: seller, balance: "100" });
const scope = { actorId: admin, sellerIds: null };
await ops.saveRecipient(
  scope,
  seller,
  {
    firstName: "Sample",
    lastName: "Recipient",
    phone: "9999999999",
    email: "recipient@example.invalid",
    addresses: [
      {
        addressLine1: "24 Sample Road",
        city: "New Delhi",
        state: "Delhi",
        pincode: "110001",
        country: "India",
      },
    ],
  },
  undefined,
  database,
);
await ops.submitEnquiry(
  {
    name: "Sample Enquiry",
    email: "qa@example.invalid",
    subject: "Account setup",
    message: "This sample enquiry is for local UI verification.",
  },
  database,
);
await ops.submitRecharge(
  scope,
  seller,
  { amount: 250, reference: "QA-ONLY-NO-BANK-TRANSFER" },
  database,
  1,
);
const app = express();
app.use(express.json());
app.post(["/api/admin/auth/refresh", "/api/auth/refresh"], (_req, res) =>
  res.json({ accessToken: "local-qa-only" }),
);
app.get("/api/admin/auth/me", (_req, res) => res.json({ user }));
app.get("/api/auth/me", (_req, res) =>
  res.json({ user: { ...owner, teamRole: "owner", isDemo: false } }),
);
app.get("/api/admin/users", (_req, res) =>
  res.json({ users: [owner], pagination: { page: 1, limit: 500, total: 1 } }),
);
app.get("/api/admin/notifications/unread-count", (_req, res) =>
  res.json({ count: 0 }),
);
app.get("/api/admin/notifications", (_req, res) => res.json({ items: [] }));
app.get("/api/admin/operational-settings/:kind", async (req, res) =>
  res.json({
    value:
      req.params.kind === "whatsapp"
        ? await whatsAppSettings(database)
        : await readOperationalSetting(req.params.kind, database),
    effective: courierStatusMap,
    statuses: INTERNAL_STATUSES,
    events: WHATSAPP_EVENTS,
  }),
);
app.put("/api/admin/operational-settings/:kind", async (req, res) => {
  try {
    res.json({
      value:
        req.params.kind === "whatsapp"
          ? await saveWhatsAppSettings(req.body, admin, database)
          : await saveOperationalSetting(
              req.params.kind,
              req.body,
              admin,
              database,
            ),
    });
  } catch (e: any) {
    res.status(e.status ?? 500).json({ error: e.message });
  }
});
app.get("/api/admin/reports/fields", (_req, res) =>
  res.json({
    reports: [orderSummaryReportDefinition(), ...businessReportDefinitions()],
    fields: [],
  }),
);
app.get("/api/admin/reports/preview", (_req, res) => res.json({ count: 0 }));
app.get(
  ["/api/admin/operations/:resource", "/api/operations/:resource"],
  async (req, res) => {
    try {
      res.json(
        await ops.listOperations(
          ops.resourceName(req.params.resource),
          req.path.startsWith("/api/admin")
            ? scope
            : { actorId: seller, sellerIds: [seller] },
          req.query,
          database,
        ),
      );
    } catch (e: any) {
      res.status(e.status ?? 500).json({ error: e.message });
    }
  },
);
app.post("/api/admin/operations/:resource", async (req, res) => {
  try {
    const resource = req.params.resource;
    const row =
      resource === "recipients"
        ? await ops.saveRecipient(
            scope,
            req.body.userId,
            req.body,
            undefined,
            database,
          )
        : resource === "recharges"
          ? await ops.submitRecharge(
              scope,
              req.body.userId,
              req.body,
              database,
              1,
            )
          : null;
    res.status(201).json({ row });
  } catch (e: any) {
    res.status(e.status ?? 500).json({ error: e.message });
  }
});
app.put("/api/admin/operations/:resource/:id", async (req, res) => {
  try {
    const resource = req.params.resource;
    const row =
      resource === "recipients"
        ? await ops.saveRecipient(
            scope,
            req.body.userId,
            req.body,
            req.params.id,
            database,
          )
        : resource === "recharges"
          ? await ops.reviewRecharge(scope, req.params.id, req.body, database)
          : await ops.reviewEnquiry(scope, req.params.id, req.body, database);
    res.json({ row });
  } catch (e: any) {
    res.status(e.status ?? 500).json({ error: e.message });
  }
});
app.get("/api/admin/users/:id/pickup-addresses", (_req, res) =>
  res.json({ addresses: [] }),
);
app.get("/api/package-defaults", async (_req, res) =>
  res.json(await readOperationalSetting("dimensions", database)),
);
app.listen(4312, "127.0.0.1", () =>
  process.stdout.write(
    "Isolated operations QA API listening on 127.0.0.1:4312\n",
  ),
);
