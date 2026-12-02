/**
 * Sample B2C pricing seed for 5 Shiprocket couriers.
 *
 * Shiprocket is an aggregator that returns live rates per shipment, so we don't
 * have a fixed rate card the way a direct DTDC/Delhivery account does. This seed
 * just drops in *representative* zone-wise pricing for 5 popular Shiprocket
 * courier services so the B2C rate calculator / pricing UI has something to show
 * and price against out of the box. Swap the numbers for real negotiated rates
 * when available.
 *
 * NON-DESTRUCTIVE & re-runnable: upserts one b2c_pricing row per courier keyed
 * on the (courier_id, plan) unique index. Never touches the courier rows.
 * zoneRates reference zone *ids*, so run seed:zones first.
 *
 * Usage:
 *   npm run seed:shiprocket-sample-pricing
 */

import dotenv from "dotenv";
import { and, eq } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { b2cPricing, b2cZones, couriers } from "../db/schema.js";
import logger from "../config/logger.js";

dotenv.config();

const TAG = "[SeedShiprocketSamplePricing]";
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
 * 5 target couriers (exact names as seeded by seed:shiprocket-couriers), each
 * with a per-courier price factor so the sample rates aren't all identical.
 */
const TARGETS: Array<{ name: string; factor: number; mode: string }> = [
  { name: "Delhivery Surface 10kg", factor: 1.0, mode: "surface" },
  { name: "Xpressbees Surface 10kg", factor: 0.95, mode: "surface" },
  { name: "Ekart Surface 10kg", factor: 0.92, mode: "surface" },
  { name: "DTDC Surface 10kg", factor: 1.05, mode: "surface" },
  { name: "Ecom Express Surface 5kg", factor: 0.98, mode: "surface" },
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

  // 2. Resolve the 5 target couriers by name; fall back to the first enabled
  //    Shiprocket couriers so the seed still works if any name has drifted.
  const allShiprocket = await db
    .select()
    .from(couriers)
    .where(eq(couriers.serviceProvider, "shiprocket"));
  if (allShiprocket.length === 0) {
    throw new Error("No Shiprocket couriers found — run seed:shiprocket-couriers first");
  }

  const chosen: Array<{ row: (typeof allShiprocket)[number]; factor: number; mode: string }> = [];
  const usedIds = new Set<string>();
  for (const t of TARGETS) {
    const row = allShiprocket.find((c) => c.name.trim() === t.name);
    if (row) {
      chosen.push({ row, factor: t.factor, mode: t.mode });
      usedIds.add(row.id);
    } else {
      logger.warn(`${TAG} Courier "${t.name}" not found — will fill from fallback`);
    }
  }
  // Backfill to 5 with any other enabled couriers not already picked.
  for (const c of allShiprocket) {
    if (chosen.length >= 5) break;
    if (usedIds.has(c.id) || !c.isEnabled) continue;
    chosen.push({ row: c, factor: 1.0, mode: "surface" });
    usedIds.add(c.id);
  }

  const now = new Date();
  let upserts = 0;

  for (const { row, factor, mode } of chosen) {
    const payload = buildPricingPayload(factor, mode, zoneIdMap);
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
      `${TAG}   ${row.name}: ${mode}, ${WEIGHT_SLABS.length} slabs, ` +
        `WITHIN_CITY 0.5kg fwd=₹${s0.forward}/rto=₹${s0.rto}, COD ₹${COD_CHARGES}+${COD_PERCENT}%`,
    );
  }

  logger.info(`${TAG} Done — upserted ${upserts} sample pricing row(s) for Shiprocket`);
  await disconnectDB();
}

seed().catch((err) => {
  logger.error(`${TAG} Seed failed`, err);
  process.exit(1);
});
