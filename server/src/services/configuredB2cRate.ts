import type { ServiceabilityResult } from "../types/provider.js";
import type { b2cPricing } from "../db/schema.js";
import { resolveB2cWeightRate } from "../utils/b2cWeightRate.js";

const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Select the exact provider service within the bound account. */
export function liveB2cRate(
  margin: string | number,
  quotes: ServiceabilityResult["liveQuotes"],
  serviceId: unknown,
  savedManualRto = 0,
  rtoMargin: string | number = margin,
) {
  const percent = Number(margin);
  const rtoPercent = Number(rtoMargin);
  const matches = quotes?.filter(quote => quote.serviceId === String(serviceId ?? "")) ?? [];
  const quote = matches.length === 1 ? matches[0] : undefined;
  if (!quote || !Number.isFinite(percent) || percent < 0 || percent > 1000 || !Number.isFinite(rtoPercent) || rtoPercent < 0 || rtoPercent > 1000) return null;
  const factor = 1 + percent / 100;
  const total = money(quote.total * factor);
  const rto = quote.rto == null ? money(savedManualRto * (1 + rtoPercent / 100)) : money(quote.rto * (1 + rtoPercent / 100));
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(rto) || rto < 0) return null;
  return { forward: total, freightCharge: total, codCharges: 0, otherCharges: 0, totalCharge: total, rto };
}

/** Shared by the selection quote and final booking; no provider API call. */
export function configuredB2cRate(pricing: typeof b2cPricing.$inferSelect, zone: { id: string; code: string }, weight: number, payment: "cod" | "prepaid", amount: number) {
  const zoneRate = pricing.zoneRates?.find(z => z.zone === zone.id || z.zone === zone.code);
  const resolved = resolveB2cWeightRate(pricing.weightSlabs ?? [], zoneRate, weight);
  if (!resolved) return null;
  const { slab, rate } = resolved;
  const freightCharge = money(Number(rate.forward)), codCharges = payment === "cod" ? money(Number(rate.codCharges) + Number(rate.codPercent) / 100 * amount) : 0;
  const otherCharges = money(Number(pricing.otherCharges ?? 0)), totalCharge = money(freightCharge + codCharges + otherCharges);
  if (![freightCharge, codCharges, otherCharges, totalCharge, Number(rate.rto)].every(n => Number.isFinite(n) && n >= 0) || totalCharge <= 0) return null;
  return { minWeight: slab.minWeight, weightPricing: resolved, rate: { forward: freightCharge, rto: money(Number(rate.rto)), freightCharge, codCharges, otherCharges, totalCharge } };
}
