/**
 * B2C pricing seed for EVERY enabled courier, on every plan.
 *
 * The per-provider seeds (seed:shiprocket-pricing, seed:shiprocket-sample-pricing)
 * only price a curated handful of couriers. This one blankets the whole courier
 * table so the rate calculator always has something to quote, whichever courier
 * the aggregator returns as serviceable — which is what you want on a fresh DB
 * you're testing against.
 *
 * Rates are *representative dummies*, not negotiated cards, but they're not flat
 * either: each row is derived from
 *   zone base  ×  weight-slab multiplier  ×  air/surface factor
 *              ×  a stable per-courier variance  ×  a per-plan discount
 * so quotes differ courier-to-courier and plan-to-plan the way real ones do.
 * Same courier always gets the same numbers (variance is hashed off its name),
 * so re-running never reshuffles what you saw last time.
 *
 * Also seeds the four default plans (basic/gold/platinum/diamond) if missing,
 * since pricing rows are keyed by plan slug.
 *
 * NON-DESTRUCTIVE & re-runnable: upserts on the (courier_id, plan) unique index.
 * zoneRates reference zone *ids*, so run seed:zones first.
 *
 * Usage:
 *   npm run seed:all-pricing
 *   PRICING_PROVIDER=shiprocket npm run seed:all-pricing   # limit to one provider
 *   PRICING_PLANS=basic,gold    npm run seed:all-pricing   # limit to some plans
 */

import dotenv from "dotenv";
import { eq } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { b2cPricing, b2cZones, couriers } from "../db/schema.js";
import { seedPlans } from "../services/plan.js";
import logger from "../config/logger.js";

dotenv.config();

const TAG = "[SeedAllB2cPricing]";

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

/** Air costs more than surface; "express"/"priority" services carry a premium. */
const MODE_FACTOR = { air: 1.35, surface: 1.0 } as const;

/** Plan slug → discount factor off the basic card. */
const PLAN_FACTOR: Record<string, number> = {
  basic: 1.0,
  gold: 0.94,
  platinum: 0.88,
  diamond: 0.82,
};

/** Stable 0..1 hash of a string — keeps per-courier variance deterministic. */
function hashUnit(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

/** Air vs surface, read off the courier name / the mode Shiprocket reported. */
function resolveMode(name: string, metaMode: unknown): "air" | "surface" {
  const raw = typeof metaMode === "string" ? metaMode.toLowerCase() : "";
  if (raw.includes("air")) return "air";
  if (raw.includes("surface")) return "surface";
  return /\bair\b|express|priority|premium/i.test(name) ? "air" : "surface";
}

/** ±8% spread so two couriers on the same mode don't quote identically. */
function courierFactor(name: string, mode: "air" | "surface"): number {
  const variance = 0.92 + hashUnit(name) * 0.16;
  return MODE_FACTOR[mode] * variance;
}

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

  return { mode, otherCharges: "0", weightSlabs: WEIGHT_SLABS, zoneRates };
}

async function seed() {
  await connectDB();
  logger.info(`${TAG} Connected to Postgres`);

  // 0. Plans — pricing rows are keyed by plan slug, so make sure they exist.
  await seedPlans();

  const planSlugs = (process.env.PRICING_PLANS || Object.keys(PLAN_FACTOR).join(","))
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  for (const p of planSlugs) {
    if (PLAN_FACTOR[p] == null) throw new Error(`Unknown plan "${p}" — no discount factor defined`);
  }

  // 1. Zone code → id map (zoneRates reference zone ids).
  const zones = await db.select().from(b2cZones).where(eq(b2cZones.isActive, true));
  const zoneIdMap: Record<string, string> = {};
  for (const z of zones) zoneIdMap[z.code] = z.id;
  for (const code of ZONE_CODES) {
    if (!zoneIdMap[code]) throw new Error(`Zone "${code}" not found — run seed:zones first`);
  }

  // 2. Every enabled courier (optionally narrowed to one provider).
  const provider = process.env.PRICING_PROVIDER?.trim();
  const rows = await db
    .select({
      id: couriers.id,
      name: couriers.name,
      serviceProvider: couriers.serviceProvider,
      isEnabled: couriers.isEnabled,
      metaData: couriers.metaData,
    })
    .from(couriers)
    .where(provider ? eq(couriers.serviceProvider, provider) : undefined);

  const targets = rows.filter((c) => c.isEnabled);
  if (targets.length === 0) {
    throw new Error(
      `No enabled couriers${provider ? ` for provider "${provider}"` : ""} — run the courier seed first`,
    );
  }
  logger.info(
    `${TAG} Pricing ${targets.length} courier(s) × ${planSlugs.length} plan(s) = ${
      targets.length * planSlugs.length
    } row(s)`,
  );

  const now = new Date();
  let upserts = 0;

  for (const c of targets) {
    const meta = (c.metaData ?? {}) as Record<string, unknown>;
    const mode = resolveMode(c.name, meta.mode);
    const base = courierFactor(c.name, mode);

    for (const plan of planSlugs) {
      const payload = buildPricingPayload(base * PLAN_FACTOR[plan], mode, zoneIdMap);
      await db
        .insert(b2cPricing)
        .values({ courierId: c.id, plan, ...payload, updatedAt: now })
        .onConflictDoUpdate({
          target: [b2cPricing.courierId, b2cPricing.plan],
          set: { ...payload, updatedAt: now },
        });
      upserts++;
    }

    const sample = buildPricingPayload(base * PLAN_FACTOR[planSlugs[0]], mode, zoneIdMap);
    const s0 = sample.zoneRates[0].slabRates[0];
    const roi = sample.zoneRates[4].slabRates[0];
    logger.info(
      `${TAG}   ${c.name} [${mode}] — ${planSlugs[0]}: WITHIN_CITY 0.5kg ₹${s0.forward}, ROI 0.5kg ₹${roi.forward}`,
    );
  }

  logger.info(`${TAG} Done — upserted ${upserts} pricing row(s)`);
  await disconnectDB();
}

seed().catch((err) => {
  logger.error(`${TAG} Seed failed`, err instanceof Error ? err.message : err);
  process.exit(1);
});
