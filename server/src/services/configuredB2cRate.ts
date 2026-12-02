import type { b2cPricing } from "../db/schema.js";
import { resolveB2cWeightRate } from "../utils/b2cWeightRate.js";

/** Shared by the selection quote and final booking; no provider API call. */
export function configuredB2cRate(pricing: typeof b2cPricing.$inferSelect, zone: { id: string; code: string }, weight: number, payment: "cod" | "prepaid", amount: number) {
  const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const zoneRate = pricing.zoneRates?.find(z => z.zone === zone.id || z.zone === zone.code);
  const resolved = resolveB2cWeightRate(pricing.weightSlabs ?? [], zoneRate, weight);
  if (!resolved) return null;
  const { slab, rate } = resolved;
  const freightCharge = money(Number(rate.forward)), codCharges = payment === "cod" ? money(Number(rate.codCharges) + Number(rate.codPercent) / 100 * amount) : 0;
  const otherCharges = money(Number(pricing.otherCharges ?? 0)), totalCharge = money(freightCharge + codCharges + otherCharges);
  if (![freightCharge, codCharges, otherCharges, totalCharge, Number(rate.rto)].every(n => Number.isFinite(n) && n >= 0) || totalCharge <= 0) return null;
  return { minWeight: slab.minWeight, weightPricing: resolved, rate: { forward: freightCharge, rto: money(Number(rate.rto)), freightCharge, codCharges, otherCharges, totalCharge } };
}
