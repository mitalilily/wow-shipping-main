/** All weights are grams. Optional tail pricing never changes existing slabs. */
export interface WeightSlab { minWeight: number; maxWeight: number | null }
export interface SlabRate { forward: number; rto: number; codCharges: number; codPercent: number }
export interface AdditionalWeightTerms {
  additionalWeight?: number | null;
  additionalRate?: number | null;
  additionalRtoRate?: number | null;
}
export interface WeightZoneRate extends AdditionalWeightTerms { slabRates: SlabRate[] }
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function additionalTermsError(slabs: WeightSlab[], terms: AdditionalWeightTerms): string | null {
  const values = [terms.additionalWeight, terms.additionalRate, terms.additionalRtoRate];
  if (values.every(v => v == null)) return null;
  if (values.some(v => typeof v !== "number" || !Number.isFinite(v))) return "Additional weight, Forward rate and RTO rate must all be supplied (or all cleared)";
  if (terms.additionalWeight! < 1) return "Additional weight must be at least 1 gram";
  if (terms.additionalRate! < 0 || terms.additionalRtoRate! < 0) return "Additional rates must be non-negative";
  if (!slabs.length || slabs[slabs.length - 1].maxWeight == null) return "Additional pricing requires a finite last slab maximum";
  return null;
}

/** Shared by quotes, booking debits, saved RTO quotes and discrepancy billing. */
export function resolveB2cWeightRate(slabs: WeightSlab[], zone: WeightZoneRate | undefined, grams: number) {
  if (!zone || !Number.isFinite(grams) || grams <= 0) return null;
  let index = slabs.findIndex(s => grams >= s.minWeight && (s.maxWeight === null || grams <= s.maxWeight));
  let additionalUnits = 0;
  const last = slabs[slabs.length - 1];
  if (index < 0) {
    if (!last || last.maxWeight == null || grams <= last.maxWeight || additionalTermsError(slabs, zone) || zone.additionalWeight == null) return null;
    index = slabs.length - 1;
    // Remove only floating-point noise at an exact increment boundary.
    const units = (grams - last.maxWeight) / zone.additionalWeight;
    additionalUnits = Math.ceil(units - Number.EPSILON * Math.max(1, Math.abs(units)) * 4);
    if (!Number.isSafeInteger(additionalUnits) || additionalUnits < 1) return null;
  }
  const base = zone.slabRates?.[index];
  if (!base) return null;
  const forward = money(Number(base.forward) + additionalUnits * (zone.additionalRate ?? 0));
  const rto = money(Number(base.rto) + additionalUnits * (zone.additionalRtoRate ?? 0));
  if (![forward, rto, Number(base.codCharges), Number(base.codPercent)].every(n => Number.isFinite(n) && n >= 0)) return null;
  return { index, slab: slabs[index], rate: { ...base, forward, rto }, additionalUnits,
    baseForward: Number(base.forward), baseRto: Number(base.rto),
    additionalWeight: zone.additionalWeight ?? null, additionalRate: zone.additionalRate ?? null,
    additionalRtoRate: zone.additionalRtoRate ?? null,
    additionalForwardCharge: money(forward - Number(base.forward)), additionalRtoCharge: money(rto - Number(base.rto)) };
}
