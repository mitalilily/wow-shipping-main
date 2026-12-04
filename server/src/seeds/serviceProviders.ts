import { isDirectExecution } from "../utils/isDirectExecution.js";
import dotenv from "dotenv";
import { eq, notInArray } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { serviceProviders as serviceProvidersTable } from "../db/schema.js";
import logger from "../config/logger.js";

dotenv.config();

// Shared credential field definitions for DTDC accounts (booking via static
// api-key + customer code; tracking via username/password).
const DTDC_B2C_FIELDS = [
  { key: "apiKey", label: "API Key", type: "password" as const, required: true },
  { key: "customerCode", label: "Customer Code", type: "text" as const, required: true },
  { key: "serviceTypeId", label: "Service Type ID", type: "text" as const, required: false },
  { key: "trackingUsername", label: "Tracking Username", type: "text" as const, required: false },
  { key: "trackingPassword", label: "Tracking Password", type: "password" as const, required: false },
];
const DTDC_B2B_FIELDS = [
  { key: "apiKey", label: "API Key", type: "password" as const, required: true },
  { key: "customerCode", label: "Customer Code", type: "text" as const, required: true },
];

export const serviceProviders = [
  {
    serviceProvider: "delhivery",
    displayName: "Delhivery",
    description: "Delhivery B2B & B2C logistics.",
    logoUrl: "https://images.seeklogo.com/logo-png/35/2/delhivery-logo-png_seeklogo-356432.png",
    isEnabled: false,
    status: "inactive" as const,
    credentials: {
      b2c: {
        fields: [
          { key: "email", label: "Email", type: "text" as const, required: true },
          { key: "password", label: "Password", type: "password" as const, required: true },
          { key: "accessToken", label: "Access Token", type: "password" as const, required: false },
        ],
        description: "Delhivery B2C credentials.",
        values: {},
      },
      b2b: {
        fields: [
          { key: "email", label: "Email", type: "text" as const, required: true },
          { key: "password", label: "Password", type: "password" as const, required: true },
        ],
        description: "Delhivery B2B credentials.",
        values: {},
        sameAsB2c: true,
      },
    },
  },
  {
    serviceProvider: "xpressbees",
    displayName: "Xpressbees",
    description: "Xpressbees B2C logistics.",
    logoUrl: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcR5DIXyf1ksuooW7rnfX-uTaCVtR-nM4Zpfqg&s",
    isEnabled: false,
    status: "inactive" as const,
    credentials: {
      b2c: {
        fields: [
          { key: "email", label: "Email", type: "text" as const, required: true },
          { key: "password", label: "Password", type: "password" as const, required: true },
          { key: "accessToken", label: "Access Token", type: "password" as const, required: false },
        ],
        description: "Xpressbees B2C credentials.",
        values: {},
      },
      b2b: {
        fields: [
          { key: "email", label: "Email", type: "text" as const, required: true },
          { key: "password", label: "Password", type: "password" as const, required: true },
        ],
        description: "Xpressbees B2B credentials.",
        values: {},
        sameAsB2c: true,
      },
    },
  },
  {
    serviceProvider: "ekart",
    displayName: "Ekart",
    description: "Ekart logistics for B2C and B2B shipments.",
    logoUrl: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRK3lx8d1DCKOUDLv7JcswXAYCAXLPbiGS4gw&s",
    isEnabled: false,
    status: "inactive" as const,
    credentials: {
      b2c: {
        fields: [
          { key: "clientId", label: "Client ID", type: "text" as const, required: true },
          { key: "username", label: "Username", type: "text" as const, required: true },
          { key: "password", label: "Password", type: "password" as const, required: true },
        ],
        description: "Ekart B2C credentials. Client ID, username and password are used to fetch auth tokens.",
        values: {},
      },
      b2b: {
        fields: [
          { key: "clientId", label: "Client ID", type: "text" as const, required: true },
          { key: "username", label: "Username", type: "text" as const, required: true },
          { key: "password", label: "Password", type: "password" as const, required: true },
        ],
        description: "Ekart B2B credentials.",
        values: {},
        sameAsB2c: true,
      },
    },
  },
  {
    serviceProvider: "dpworld",
    displayName: "DP World",
    description: "DP World express logistics.",
    logoUrl: "https://cdn.brandfetch.io/idDcPWYKZz/w/400/h/400/theme/dark/icon.jpeg?c=1bxid64Mup7aczewSAYMX&t=1772442687464",
    isEnabled: false,
    status: "inactive" as const,
    credentials: {
      b2c: {
        fields: [
          { key: "email", label: "Email", type: "text" as const, required: true },
          { key: "password", label: "Password", type: "password" as const, required: true },
          { key: "accessToken", label: "Access Token", type: "password" as const, required: false },
        ],
        description: "DP World credentials.",
        values: {},
      },
      b2b: {
        fields: [
          { key: "email", label: "Email", type: "text" as const, required: true },
          { key: "password", label: "Password", type: "password" as const, required: true },
        ],
        description: "DP World B2B credentials.",
        values: {},
        sameAsB2c: true,
      },
    },
  },
  {
    serviceProvider: "shipexindia",
    displayName: "Shipex India",
    description: "Shipex India B2B & B2C logistics.",
    logoUrl: "https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://shipexindia.com&size=128",
    isEnabled: false,
    status: "inactive" as const,
    credentials: {
      b2c: {
        fields: [
          { key: "email", label: "Email", type: "text" as const, required: true },
          { key: "password", label: "Password", type: "password" as const, required: true },
          { key: "accessToken", label: "Access Token", type: "password" as const, required: false },
        ],
        description: "Shipex India B2C credentials.",
        values: {},
      },
      b2b: {
        fields: [
          { key: "email", label: "Email", type: "text" as const, required: true },
          { key: "password", label: "Password", type: "password" as const, required: true },
        ],
        description: "Shipex India B2B credentials.",
        values: {},
        sameAsB2c: true,
      },
    },
  },
  {
    serviceProvider: "dtdc",
    displayName: "DTDC",
    matchByName: true,
    description: "DTDC B2C shipping. Configure this installation's account before enabling.",
    logoUrl: "https://www.dtdc.com/wp-content/uploads/2025/08/favicon.png",
    isEnabled: false,
    status: "inactive" as const,
    credentials: {
      b2c: {
        fields: DTDC_B2C_FIELDS,
        description:
          "DTDC B2C credentials. apiKey (static) is sent as the `api-key` header for booking/label/cancel; trackingUsername/Password fetch a short-lived x-access-token for tracking only.",
        values: {},
      },
      b2b: {
        fields: DTDC_B2B_FIELDS,
        description: "DTDC B2B credentials.",
        values: {},
        sameAsB2c: true,
      },
    },
  },

  {
    // Shiprocket — multi-courier aggregator.
    // API docs: https://apidocs.shiprocket.in/
    serviceProvider: "shiprocket",
    displayName: "Shiprocket",
    description: "Shiprocket multi-courier aggregator (B2C). API docs: https://apidocs.shiprocket.in/",
    logoUrl:
      "https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://www.shiprocket.in&size=128",
    isEnabled: false,
    status: "inactive" as const,
    credentials: {
      b2c: {
        fields: [
          { key: "email", label: "Email", type: "text" as const, required: true },
          { key: "password", label: "Password", type: "password" as const, required: true },
          { key: "pickupLocation", label: "Default Pickup Location (nickname)", type: "text" as const, required: false },
        ],
        description:
          "Shiprocket B2C credentials. Email/password authenticate the API (returns a 10-day JWT). pickupLocation is the registered pickup nickname used when booking unless overridden per-order.",
        values: {},
      },
      b2b: {
        fields: [
          { key: "email", label: "Email", type: "text" as const, required: true },
          { key: "password", label: "Password", type: "password" as const, required: true },
        ],
        description: "Shiprocket B2B credentials.",
        values: {},
        sameAsB2c: true,
      },
    },
  },
];

async function seed() {
  await connectDB();
  logger.info("Connected to Postgres for seeding");

  // Remove old service providers not in the new list. Schema field is `slug`.
  const newKeys = serviceProviders.map((sp) => sp.serviceProvider);
  const deleted = await db
    .delete(serviceProvidersTable)
    .where(notInArray(serviceProvidersTable.slug, newKeys))
    .returning({ id: serviceProvidersTable.id });
  if (deleted.length > 0) {
    logger.info(`Removed ${deleted.length} old service provider(s)`);
  }

  for (const sp of serviceProviders) {
    // The new schema has columns: slug, name, baseUrl, credentials, isActive.
    // displayName/description/logoUrl/status/isEnabled aren't represented;
    // we stash them inside the jsonb `credentials` blob under a meta key so
    // downstream consumers can still read them.
    const credentials = {
      ...sp.credentials,
      _meta: {
        displayName: sp.displayName,
        description: sp.description,
        logoUrl: sp.logoUrl,
        status: sp.status,
      },
    };

    const now = new Date();

    // `slug` is intentionally NOT unique — multiple rows can share a brand
    // (one account per franchise, e.g. DTDC separate franchise accounts), so we can't use
    // ON CONFLICT here. Manually upsert the canonical row: update the existing
    // one if present, insert otherwise. Other rows sharing the slug (distinct
    // accounts with their own creds) are left untouched.
    //
    // When `matchByName` is set the row is identified by `name` (the account
    // label) instead of `slug`, so multi-account providers update the right row
    // deterministically rather than an arbitrary LIMIT 1 over the shared slug.
    const matchByName = "matchByName" in sp && sp.matchByName === true;
    const existing = await db
      .select({ id: serviceProvidersTable.id })
      .from(serviceProvidersTable)
      .where(
        matchByName
          ? eq(serviceProvidersTable.name, sp.displayName)
          : eq(serviceProvidersTable.slug, sp.serviceProvider),
      )
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(serviceProvidersTable)
        .set({ name: sp.displayName, credentials, isActive: sp.isEnabled, updatedAt: now })
        .where(eq(serviceProvidersTable.id, existing[0].id));
    } else {
      await db.insert(serviceProvidersTable).values({
        slug: sp.serviceProvider,
        name: sp.displayName,
        credentials,
        isActive: sp.isEnabled,
        updatedAt: now,
      });
    }

    const hasB2c = Object.keys(sp.credentials.b2c.values).length > 0;
    const b2bLabel = sp.credentials.b2b.sameAsB2c ? "same-as-b2c" : Object.keys(sp.credentials.b2b.values).length > 0 ? "yes" : "no";
    logger.info(`Seeded: ${sp.serviceProvider} (status: ${sp.status}, b2c: ${hasB2c ? "yes" : "no"}, b2b: ${b2bLabel})`);
  }

  logger.info("Service providers seeding complete");
  await disconnectDB();
}

if (isDirectExecution(import.meta.url)) seed().catch((err) => {
  logger.error("Seeding failed", err);
  process.exit(1);
});
