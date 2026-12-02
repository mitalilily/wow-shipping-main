/**
 * B2C pricing seed for a curated set of 10 Shiprocket courier services.
 *
 * Shiprocket is an aggregator that returns live rates per shipment, so we don't
 * have a fixed rate card the way a direct DTDC/Delhivery account does. This seed
 * drops in *representative* zone-wise pricing for the 10 couriers the business
 * wants priced up front, so the B2C rate calculator / pricing UI has something
 * to price against out of the box. Swap the numbers for real negotiated rates
 * when available.
 *
 * The couriers (exact names as seeded by seed:shiprocket-couriers):
 *   DTDC Surface, Delhivery Air, Xpressbees Air, Delhivery Surface,
 *   Xpressbees Surface, Blue Dart Air, Amazon Prepaid Surface 500g,
 *   Instant pickup - Shadowfax, DTDC Air 500gm, Shadowfax Surface
 *
 * NON-DESTRUCTIVE & re-runnable: upserts one b2c_pricing row per courier keyed
 * on the (courier_id, plan) unique index. Never touches the courier rows.
 * zoneRates reference zone *ids*, so run seed:zones first.
 *
 * Usage:
 *   npm run seed:shiprocket-pricing
 */

import dotenv from "dotenv";
import { and, eq, inArray } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { b2cPricing, b2cZones, couriers } from "../db/schema.js";
import logger from "../config/logger.js";

dotenv.config();

const TAG = "[SeedShiprocketPricing]";
const PLAN = "basic";

/** All six B2C zones, in the order we emit them. */
const ZONE_CODES = [
  "WITHIN_CITY",
  "WITHIN_STATE",
  "WITHIN_REGION",
  "METRO_TO_METRO",
  "ROI",
  "SPECIAL_ZONE",
] as const;

/** Forward charge (₹) for the first (0–0.5kg) slab, per zone. */
const ZONE_BASE_FORWARD: Record<(typeof ZONE_CODES)[number], number> = {
  WITHIN_CITY: 30,
  WITHIN_STATE: 38,
  WITHIN_REGION: 45,
  METRO_TO_METRO: 50,
  ROI: 58,
  SPECIAL_ZONE: 75,
};

/**
 * Weight slabs in GRAMS — the rate calculator compares the chargeable weight
 * (grams) straight against these bounds, and the admin/client UIs render them
 * with formatGrams(). Last slab is open-ended (maxWeight: null).
 */
const WEIGHT_SLABS = [
  { minWeight: 0, maxWeight: 500 },
  { minWeight: 500, maxWeight: 1000 },
  { minWeight: 1000, maxWeight: 2000 },
  { minWeight: 2000, maxWeight: 5000 },
  { minWeight: 5000, maxWeight: null },
];

/** Charge multiplier applied to the base forward rate, per slab index above. */
const SLAB_MULTIPLIER = [1, 1.6, 2.6, 4.5, 8];

const COD_CHARGES = 35;
const COD_PERCENT = 1.5;

/**
 * The 10 target couriers. `factor` scales the sample rates so services aren't
 * all identically priced — air/premium services cost more than surface. `mode`
 * is stored on the pricing row (surface vs air).
 */
const TARGETS: Array<{ name: string; factor: number; mode: string }> = [
  { name: "DTDC Surface", factor: 1.05, mode: "surface" },
  { name: "Delhivery Air", factor: 1.4, mode: "air" },
  { name: "Xpressbees Air", factor: 1.35, mode: "air" },
  { name: "Delhivery Surface", factor: 1.0, mode: "surface" },
  { name: "Xpressbees Surface", factor: 0.95, mode: "surface" },
  { name: "Blue Dart Air", factor: 1.6, mode: "air" },
  { name: "Amazon Prepaid Surface 500g", factor: 0.9, mode: "surface" },
  { name: "Instant pickup - Shadowfax", factor: 1.3, mode: "surface" },
  { name: "DTDC Air 500gm", factor: 1.45, mode: "air" },
  { name: "Shadowfax Surface", factor: 0.98, mode: "surface" },
];

function buildPricingPayload(factor: number, mode: string, zoneIdMap: Record<string, string>) {
  const zoneRates = ZONE_CODES.map((code) => ({
    zone: zoneIdMap[code],
    slabRates: WEIGHT_SLABS.map((_, slabIdx) => {
      const forward = Math.round(ZONE_BASE_FORWARD[code] * SLAB_MULTIPLIER[slabIdx] * factor);
      return {
        forward,
        rto: Math.round(forward * 0.9), // RTO ~10% cheaper than forward
        codCharges: COD_CHARGES,
        codPercent: COD_PERCENT,
      };
    }),
  }));

  return {
    mode,
    otherCharges: "0",
    weightSlabs: WEIGHT_SLABS,
    zoneRates,
  };
}

async function seed() {
  await connectDB();
  logger.info(`${TAG} Connected to Postgres`);

  // 1. Zone code → id map (zoneRates reference zone ids).
  const zones = await db.select().from(b2cZones).where(eq(b2cZones.isActive, true));
  const zoneIdMap: Record<string, string> = {};
  for (const z of zones) zoneIdMap[z.code] = z.id;
  for (const code of ZONE_CODES) {
    if (!zoneIdMap[code]) throw new Error(`Zone "${code}" not found — run seed:zones first`);
  }

  // 2. Resolve the target couriers by exact name.
  const allShiprocket = await db
    .select()
    .from(couriers)
    .where(eq(couriers.serviceProvider, "shiprocket"));
  if (allShiprocket.length === 0) {
    throw new Error("No Shiprocket couriers found — run seed:shiprocket-couriers first");
  }

  const now = new Date();
  let upserts = 0;
  const missing: string[] = [];

  for (const t of TARGETS) {
    const row = allShiprocket.find((c) => c.name.trim() === t.name);
    if (!row) {
      missing.push(t.name);
      logger.warn(`${TAG} Courier "${t.name}" not found — skipping`);
      continue;
    }

    const payload = buildPricingPayload(t.factor, t.mode, zoneIdMap);
    await db
      .insert(b2cPricing)
      .values({ courierId: row.id, plan: PLAN, ...payload, updatedAt: now })
      .onConflictDoUpdate({
        target: [b2cPricing.courierId, b2cPricing.plan],
        set: { ...payload, updatedAt: now },
      });
    upserts++;
    const s0 = payload.zoneRates[0].slabRates[0];
    logger.info(
      `${TAG}   ${row.name}: ${t.mode}, ${WEIGHT_SLABS.length} slabs, ` +
        `WITHIN_CITY 0.5kg fwd=₹${s0.forward}/rto=₹${s0.rto}, COD ₹${COD_CHARGES}+${COD_PERCENT}%`,
    );
  }

  // 3. Backfill — price EVERY remaining Shiprocket courier that still has no
  //    pricing row for this plan. A Shiprocket courier without pricing is
  //    silently dropped from the seller's available-couriers list (see
  //    courierAvailability.ts — "serviceable · NO pricing"), which is exactly
  //    why a handful of freshly-fetched couriers appear "missing". This ensures
  //    every fetched courier surfaces, and stays correct as Shiprocket adds more.
  //    Mode is inferred from the courier's name/metaData; existing pricing
  //    (curated above or from a prior run) is left untouched.
  const pricedRows = await db
    .select({ courierId: b2cPricing.courierId })
    .from(b2cPricing)
    .where(
      and(
        inArray(
          b2cPricing.courierId,
          allShiprocket.map((c) => c.id),
        ),
        eq(b2cPricing.plan, PLAN),
      ),
    );
  const pricedIds = new Set(pricedRows.map((r) => r.courierId));

  let backfilled = 0;
  for (const row of allShiprocket) {
    if (pricedIds.has(row.id)) continue; // already priced (curated or prior run)

    const meta = (row.metaData ?? {}) as Record<string, unknown>;
    const modeHint = typeof meta.mode === "string" ? meta.mode : row.name;
    const mode = /air/i.test(modeHint) ? "air" : "surface";
    const factor = mode === "air" ? 1.35 : 1.0;

    const payload = buildPricingPayload(factor, mode, zoneIdMap);
    await db
      .insert(b2cPricing)
      .values({ courierId: row.id, plan: PLAN, ...payload, updatedAt: now })
      .onConflictDoUpdate({
        target: [b2cPricing.courierId, b2cPricing.plan],
        set: { ...payload, updatedAt: now },
      });
    backfilled++;
    const s0 = payload.zoneRates[0].slabRates[0];
    logger.info(
      `${TAG}   [backfill] ${row.name}: ${mode}, auto-priced ` +
        `(WITHIN_CITY 0.5kg fwd=₹${s0.forward}/rto=₹${s0.rto})`,
    );
  }

  logger.info(
    `${TAG} Done — upserted ${upserts}/${TARGETS.length} curated + ${backfilled} backfilled ` +
      `pricing row(s)` +
      (missing.length ? ` (curated names not found: ${missing.join(", ")})` : ""),
  );
  await disconnectDB();
}

seed().catch((err) => {
  logger.error(`${TAG} Seed failed`, err);
  process.exit(1);
});
