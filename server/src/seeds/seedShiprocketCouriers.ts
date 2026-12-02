/**
 * Seeder: fetch Shiprocket's courier-partner master list and upsert it into the
 * `couriers` table.
 *
 * Shiprocket is a multi-courier aggregator, so its "couriers" are the ~25-30
 * partner services (Delhivery Surface, Bluedart Air, Ekart, XpressBees, etc.)
 * exposed to the account. We pull them live from
 *   GET /courier/courierListWithCounts
 * using the account's stored B2C email/password (10-day JWT), rather than
 * hard-coding, so the list always matches what Shiprocket actually offers this
 * account.
 *
 * Idempotent: existing Shiprocket courier rows (and their b2c pricing) are
 * cleared and re-seeded on every run — same pattern as the Xpressbees seeder.
 *
 * Usage:
 *   npm run seed:shiprocket-couriers
 */

import dotenv from "dotenv";
import axios from "axios";
import { eq, inArray } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { b2cPricing, couriers, serviceProviders } from "../db/schema.js";
import { externalUrls } from "../config/externalUrls.js";
import logger from "../config/logger.js";

dotenv.config();

const TAG = "[SeedShiprocketCouriers]";

interface ShiprocketCourier {
  id: number | string;
  name: string;
  /** Surface / Air (present on courierListWithCounts entries) */
  mode?: string;
  [k: string]: unknown;
}

type CredentialBlock = { values?: Record<string, string> };
type SpCredentials = { b2c?: CredentialBlock; b2b?: CredentialBlock } | null;

async function getToken(email: string, password: string): Promise<string> {
  const { data } = await axios.post(externalUrls.shiprocket.login, { email, password });
  const token = data?.token as string | undefined;
  if (!token) {
    throw new Error(`Login failed: ${data?.message || "no token in response"}`);
  }
  return token;
}

async function fetchCouriers(token: string): Promise<ShiprocketCourier[]> {
  const { data } = await axios.get(externalUrls.shiprocket.courierList, {
    headers: { Authorization: `Bearer ${token}` },
  });

  // Shiprocket has shipped a few shapes for this endpoint over time; accept the
  // known ones so we don't break if the account is on a different API version:
  //   { courier_data: [...] }            (current)
  //   { data: { courier_data: [...] } }
  //   { data: [...] }
  const list =
    (Array.isArray(data?.courier_data) && data.courier_data) ||
    (Array.isArray(data?.data?.courier_data) && data.data.courier_data) ||
    (Array.isArray(data?.data) && data.data) ||
    [];

  if (!Array.isArray(list) || list.length === 0) {
    throw new Error(
      `No couriers in response (keys: ${Object.keys(data || {}).join(", ") || "none"})`,
    );
  }
  return list as ShiprocketCourier[];
}

async function seed() {
  await connectDB();
  logger.info(`${TAG} Connected to Postgres`);

  // 1. Resolve Shiprocket credentials from the service_providers table.
  const sp = await db.query.serviceProviders.findFirst({
    where: eq(serviceProviders.slug, "shiprocket"),
  });
  if (!sp) throw new Error("Shiprocket service provider not found — run seed:providers first");
  if (!sp.isActive) throw new Error("Shiprocket service provider is disabled (isActive=false)");

  // 2. Resolve a JWT. Priority:
  //   a) SHIPROCKET_TOKEN env — a working Bearer token (skips login)
  //   b) SHIPROCKET_EMAIL / SHIPROCKET_PASSWORD env — overrides the DB creds
  //   c) the credentials stored on the service_providers row
  const creds = (sp.credentials ?? {}) as SpCredentials;
  // The login id may be stored under `email` or `username` (the admin UI keys it
  // either way) — Shiprocket's login API wants it as `email`. Match the provider.
  const email =
    process.env.SHIPROCKET_EMAIL || creds?.b2c?.values?.email || creds?.b2c?.values?.username;
  const password = process.env.SHIPROCKET_PASSWORD || creds?.b2c?.values?.password;

  let token: string;
  if (process.env.SHIPROCKET_TOKEN) {
    token = process.env.SHIPROCKET_TOKEN.replace(/^Bearer\s+/i, "").trim();
    logger.info(`${TAG} Using SHIPROCKET_TOKEN from env — fetching courier list...`);
  } else {
    if (!email || !password) {
      throw new Error(
        "No Shiprocket credentials — set SHIPROCKET_TOKEN, or SHIPROCKET_EMAIL/SHIPROCKET_PASSWORD, or configure the service_providers row",
      );
    }
    logger.info(`${TAG} Logging in as ${email}...`);
    token = await getToken(email, password);
    logger.info(`${TAG} Login OK — fetching courier list...`);
  }

  const apiCouriers = await fetchCouriers(token);
  logger.info(`${TAG} Fetched ${apiCouriers.length} courier(s) from Shiprocket`);

  // 3. Clear existing Shiprocket couriers (+ their pricing) so the run is idempotent.
  const oldCouriers = await db
    .select({ id: couriers.id })
    .from(couriers)
    .where(eq(couriers.serviceProvider, "shiprocket"));
  if (oldCouriers.length > 0) {
    const oldIds = oldCouriers.map((c) => c.id);
    const pricingDeleted = await db
      .delete(b2cPricing)
      .where(inArray(b2cPricing.courierId, oldIds))
      .returning({ id: b2cPricing.id });
    const courierDeleted = await db
      .delete(couriers)
      .where(eq(couriers.serviceProvider, "shiprocket"))
      .returning({ id: couriers.id });
    logger.info(
      `${TAG} Cleared ${courierDeleted.length} old courier(s) and ${pricingDeleted.length} pricing row(s)`,
    );
  }

  // 4. Seed the fetched couriers. Shiprocket is B2C-only in this app.
  let seeded = 0;
  for (const c of apiCouriers) {
    if (!c?.name || c.id == null) {
      logger.warn(`${TAG} Skipping malformed courier entry: ${JSON.stringify(c)}`);
      continue;
    }
    const mode = typeof c.mode === "string" ? c.mode : undefined;

    await db.insert(couriers).values({
      name: c.name,
      serviceProvider: "shiprocket",
      courierType: "delivery",
      businessType: ["b2c"],
      isEnabled: true,
      logo: null,
      metaData: {
        // `shiprocketCourierId` is the courier_id we pass to /courier/assign/awb
        // (read in ShiprocketProvider.createOrder via metaData.courierId).
        shiprocketCourierId: c.id,
        courierId: c.id,
        courierProviderName: c.name,
        ...(mode ? { mode } : {}),
        serviceProviderId: sp.id,
      },
    });

    seeded++;
    logger.info(`${TAG} Seeded: ${c.name} (courier_id: ${c.id}${mode ? `, ${mode}` : ""})`);
  }

  logger.info(`${TAG} Done — ${seeded} Shiprocket courier(s) seeded`);
  await disconnectDB();
}

seed().catch((err) => {
  logger.error(`${TAG} Seed failed`, err);
  process.exit(1);
});
