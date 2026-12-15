import { randomUUID, createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import { postalCountries } from "../data/postalCountries.js";
import { listCouriers } from "./courier.js";
import {
  internationalMarkup,
  internationalPrice,
} from "./internationalPricing.js";

/** Use the same configured-account scope as Admin > Couriers, not a quote-result list. */
export async function internationalPricingCatalog() {
  const catalog = await listCouriers({
    configured: true,
    businessType: "international",
    limit: 500,
  });
  return catalog.couriers.map((c) => ({
    id: c.id,
    name: c.name,
    carrier: c.serviceProvider,
    accountName: c.serviceProviderDisplayName,
    enabled: c.isEnabled,
    rateSource: ["shipmozo", "skynet"].includes(c.serviceProvider)
      ? "live"
      : "manual",
  }));
}
export async function listManualInternationalRates(plan: string) {
  return (
    await db.execute(
      sql`SELECT r.*,c.name AS courier_name,c.service_provider AS carrier FROM wowshipping_international_manual_rates r JOIN couriers c ON c.id=r.courier_id WHERE r.plan_slug=${plan} ORDER BY c.name,r.country,r.shipment_type`,
    )
  ).rows;
}
export function validateManualRate(input: any) {
  if (
    !input ||
    !/^[a-f0-9-]{36}$/i.test(input.courierId || "") ||
    !postalCountries.some((c) => c.code === input.country && c.code !== "IN") ||
    !["goods", "documents"].includes(input.shipmentType)
  )
    throw new AppError(400, "Select courier, country and shipment type");
  const data: Record<string, number> = {};
  for (const field of [
    "baseWeight",
    "baseCost",
    "stepWeight",
    "stepCost",
    "maxWeight",
    "divisor",
  ]) {
    const n = input[field];
    if (
      typeof n !== "number" ||
      !Number.isFinite(n) ||
      n < (field === "stepCost" ? 0 : 0.000001) ||
      n > 10000000
    )
      throw new AppError(400, `Enter a valid ${field}`);
    data[field] = n;
  }
  if (data.maxWeight < data.baseWeight)
    throw new AppError(400, "Maximum weight must cover the base weight");
  if (
    ["baseCost", "stepCost"].some(
      (k) => Math.abs(data[k] * 100 - Math.round(data[k] * 100)) > 0.00001,
    )
  )
    throw new AppError(400, "Enter costs to two decimal places");
  return {
    baseWeight: data.baseWeight,
    baseCost: data.baseCost,
    stepWeight: data.stepWeight,
    stepCost: data.stepCost,
    maxWeight: data.maxWeight,
    divisor: data.divisor,
    courierId: input.courierId,
    country: input.country,
    shipmentType: input.shipmentType,
  };
}
export async function saveManualInternationalRate(plan: string, input: any) {
  const v = validateManualRate(input);
  const courier = (await internationalPricingCatalog()).find(
    (c) => c.id === v.courierId && c.rateSource === "manual",
  );
  if (!courier)
    throw new AppError(
      400,
      "Select a configured courier without a live quote API",
    );
  const revision = randomUUID();
  await db.transaction(async (tx) => {
    const active = (
      await tx.execute(
        sql`SELECT id FROM plans WHERE slug=${plan} AND is_active=true FOR SHARE`,
      )
    ).rows[0];
    if (!active) throw new AppError(400, "Select an active plan");
    await tx.execute(sql`INSERT INTO wowshipping_international_manual_rates(id,plan_slug,courier_id,country,shipment_type,base_weight,base_cost,step_weight,step_cost,max_weight,divisor,revision)
      VALUES(${randomUUID()}::uuid,${plan},${v.courierId}::uuid,${v.country},${v.shipmentType},${v.baseWeight},${v.baseCost},${v.stepWeight},${v.stepCost},${v.maxWeight},${v.divisor},${revision}::uuid)
      ON CONFLICT(plan_slug,courier_id,country,shipment_type) DO UPDATE SET base_weight=excluded.base_weight,base_cost=excluded.base_cost,step_weight=excluded.step_weight,step_cost=excluded.step_cost,max_weight=excluded.max_weight,divisor=excluded.divisor,revision=excluded.revision,updated_at=now()`);
  });
  return { saved: true };
}
export function calculateManualCost(rate: any, packages: any[]) {
  if (!Array.isArray(packages) || !packages.length || packages.length > 50)
    throw new AppError(400, "Complete shipment packages");
  const weight = packages.reduce((sum, box) => {
    if (
      ![box.weight, box.length, box.breadth, box.height].every(
        (n) => typeof n === "number" && Number.isFinite(n) && n > 0,
      )
    )
      throw new AppError(400, "Complete package weight and dimensions");
    return (
      sum +
      Math.max(
        box.weight,
        (box.length * box.breadth * box.height) / Number(rate.divisor),
      )
    );
  }, 0);
  if (weight > Number(rate.max_weight) + 0.0000001)
    throw new AppError(
      409,
      "No configured manual rate for this shipment weight. Contact your account manager.",
    );
  const steps = Math.max(
    0,
    Math.ceil(
      (weight - Number(rate.base_weight)) / Number(rate.step_weight) - 1e-9,
    ),
  );
  return {
    cost:
      Math.round(
        (Number(rate.base_cost) + steps * Number(rate.step_cost)) * 100,
      ) / 100,
    chargeableWeight: weight,
  };
}
export const manualQuoteFingerprint = (data: any, pickup: any, account: any) =>
  createHash("sha256")
    .update(JSON.stringify([data, pickup, account]))
    .digest("hex");

/** Never invent a purchase quote: use the account/service-specific admin rate sheet. */
export async function manualInternationalQuote(
  userId: string,
  data: any,
  accountCode: string,
  database: any = db,
  lock = false,
) {
  const policy = await internationalMarkup("m5c", userId, database, lock);
  const records = (
    await database.execute(sql`SELECT r.* FROM wowshipping_international_manual_rates r JOIN couriers c ON c.id=r.courier_id
    JOIN service_providers p ON p.id::text=c.meta_data->>'serviceProviderId' AND p.slug=c.service_provider
    WHERE r.plan_slug=${policy.plan} AND r.country=${data.country} AND r.shipment_type=${data.shipmentType}
      AND c.service_provider='m5c' AND c.is_enabled=true AND c.meta_data->>'accountCode'=${accountCode}
      AND c.meta_data->>'serviceCode'=${data.serviceCode} ${lock ? sql`FOR SHARE OF r,c,p` : sql``}`)
  ).rows;
  if (records.length !== 1)
    throw new AppError(
      409,
      "No manual country/weight rate is configured for this service on your plan. Contact your account manager.",
    );
  const rate = records[0];
  const calculated = calculateManualCost(rate, data.packages);
  return {
    price: internationalPrice(calculated.cost, policy),
    rateId: rate.id,
    revision: rate.revision,
    chargeableWeight: calculated.chargeableWeight,
  };
}
