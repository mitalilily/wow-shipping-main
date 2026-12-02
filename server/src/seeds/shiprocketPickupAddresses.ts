/**
 * Seeder: pull the pickup locations registered on the Shiprocket account and
 * upsert them into our `pickup_addresses` table.
 *
 * Shiprocket bills against a *registered pickup nickname* (its `pickup_location`
 * field), so mirroring these into our DB lets sellers pick a known-good origin
 * when booking. Pulled live from:
 *   GET /settings/company/pickup  →  { data: { shipping_address: [...] } }
 * using the account's stored B2C email/password.
 *
 * All addresses are attached to one owner (resolved by email — override with
 * SHIPROCKET_PICKUP_OWNER_EMAIL). Each nickname is suffixed "(Shiprocket)" so
 * its origin is obvious in the UI. Idempotent on (userId, pincode, addressLine1).
 *
 * Usage:
 *   npm run seed:shiprocket-pickup-addresses
 */

import dotenv from "dotenv";
import axios from "axios";
import { and, eq } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { pickupAddresses, serviceProviders, users } from "../db/schema.js";
import { externalUrls } from "../config/externalUrls.js";
import logger from "../config/logger.js";

dotenv.config();

const TAG = "[ShiprocketPickupAddresses]";

/** Owner of the seeded pickup addresses (the active tester on this repo). */
const OWNER_EMAIL =
  process.env.SHIPROCKET_PICKUP_OWNER_EMAIL?.trim() || "";

/** One entry of Shiprocket's `data.shipping_address` array (fields we use). */
interface ShiprocketPickup {
  id?: number | string;
  pickup_location?: string; // the registered nickname
  name?: string;
  email?: string;
  phone?: string | number;
  address?: string;
  address_2?: string;
  city?: string;
  state?: string;
  country?: string;
  pin_code?: string | number;
  lat?: string | number;
  long?: string | number;
  is_primary_location?: number | boolean;
  [k: string]: unknown;
}

type CredentialBlock = { values?: Record<string, string> };
type SpCredentials = { b2c?: CredentialBlock; b2b?: CredentialBlock } | null;

async function getToken(email: string, password: string): Promise<string> {
  const { data } = await axios.post(externalUrls.shiprocket.login, { email, password });
  const token = data?.token as string | undefined;
  if (!token) throw new Error(`Login failed: ${data?.message || "no token in response"}`);
  return token;
}

async function fetchPickups(token: string): Promise<ShiprocketPickup[]> {
  const { data } = await axios.get(externalUrls.shiprocket.getPickupLocations, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const list =
    (Array.isArray(data?.data?.shipping_address) && data.data.shipping_address) ||
    (Array.isArray(data?.shipping_address) && data.shipping_address) ||
    [];
  return list as ShiprocketPickup[];
}

function toNum(v: unknown): number | null {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : null;
}

async function seed() {
  if (!OWNER_EMAIL) throw new Error("SHIPROCKET_PICKUP_OWNER_EMAIL is required");
  await connectDB();
  logger.info(`${TAG} Connected to Postgres`);

  // 1. Credentials.
  const sp = await db.query.serviceProviders.findFirst({
    where: eq(serviceProviders.slug, "shiprocket"),
  });
  if (!sp) throw new Error("Shiprocket service provider not found — run seed:providers first");
  // Resolve a JWT — same priority as the courier seed:
  //   a) SHIPROCKET_TOKEN  b) SHIPROCKET_EMAIL/PASSWORD  c) DB row creds
  const creds = (sp.credentials ?? {}) as SpCredentials;
  // Login id may be stored under `email` or `username` — match the provider.
  const email =
    process.env.SHIPROCKET_EMAIL || creds?.b2c?.values?.email || creds?.b2c?.values?.username;
  const password = process.env.SHIPROCKET_PASSWORD || creds?.b2c?.values?.password;

  // 2. Owner to attach the addresses to.
  const owner = await db.query.users.findFirst({ where: eq(users.email, OWNER_EMAIL) });
  if (!owner) throw new Error(`Owner user not found by email: ${OWNER_EMAIL}`);
  logger.info(`${TAG} Owner resolved: ${OWNER_EMAIL} (${owner.id})`);

  // 3. Login + fetch pickup locations.
  let token: string;
  if (process.env.SHIPROCKET_TOKEN) {
    token = process.env.SHIPROCKET_TOKEN.replace(/^Bearer\s+/i, "").trim();
    logger.info(`${TAG} Using SHIPROCKET_TOKEN from env`);
  } else {
    if (!email || !password) {
      throw new Error(
        "No Shiprocket credentials — set SHIPROCKET_TOKEN, or SHIPROCKET_EMAIL/SHIPROCKET_PASSWORD, or configure the service_providers row",
      );
    }
    logger.info(`${TAG} Logging in as ${email}...`);
    token = await getToken(email, password);
  }
  const pickups = await fetchPickups(token);
  logger.info(`${TAG} Fetched ${pickups.length} pickup location(s) from Shiprocket`);

  let created = 0;
  let skipped = 0;

  for (const p of pickups) {
    const addressLine1 = (p.address || "").trim();
    const pincode = p.pin_code != null ? String(p.pin_code).trim() : "";
    const label = p.pickup_location || p.name || "Pickup";

    if (!addressLine1 || !pincode) {
      logger.warn(`${TAG} SKIP "${label}" — missing address/pincode`);
      skipped++;
      continue;
    }

    const existing = await db
      .select({ id: pickupAddresses.id })
      .from(pickupAddresses)
      .where(
        and(
          eq(pickupAddresses.userId, owner.id),
          eq(pickupAddresses.pincode, pincode),
          eq(pickupAddresses.addressLine1, addressLine1),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      logger.info(`${TAG} SKIP "${label}" (${pincode}) — already exists`);
      skipped++;
      continue;
    }

    await db.insert(pickupAddresses).values({
      userId: owner.id,
      // Keep the raw Shiprocket nickname visible — it's what booking maps to.
      nickname: `${label} (Shiprocket)`,
      contactName: p.name || label,
      phone: p.phone != null ? String(p.phone) : null,
      email: p.email || null,
      addressLine1,
      addressLine2: p.address_2 || null,
      city: p.city || null,
      state: p.state || null,
      country: p.country || "India",
      pincode,
      gstNumber: null,
      addressType: "Origin",
      isPrimary: Boolean(p.is_primary_location),
      latitude: toNum(p.lat),
      longitude: toNum(p.long),
      isActive: true,
      updatedAt: new Date(),
    });

    logger.info(`${TAG} CREATED "${label} (Shiprocket)" — ${p.city || "?"} ${pincode}`);
    created++;
  }

  logger.info(`${TAG} Done — ${created} created, ${skipped} skipped`);
  await disconnectDB();
}

seed().catch((err) => {
  logger.error(`${TAG} Failed`, err);
  process.exit(1);
});
