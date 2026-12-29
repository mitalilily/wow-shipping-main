import { AppError } from "../utils/AppError.js";
import { resolveB2cWeightRate } from "../utils/b2cWeightRate.js";

type Data = Record<string, any>;
export const money = (n: number) => Math.sign(n) * Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
const number = (value: unknown) => Number(value ?? 0);
const object = (value: unknown): Data => value && typeof value === "object" ? value as Data : {};
const review = (message: string): never => { throw new AppError(409, `Pricing review required: ${message}`); };

export function bookedChargeableWeight(order: Data, audit: Data | null): number {
  const metadata = object(order.metadata);
  const saved = number(audit?.chargeableWeightGrams ?? metadata.chargeableWeight);
  if (saved > 0) return saved / 1000;
  const dimensions = object(order.dimensions);
  const volumetric = number(dimensions.length) * number(dimensions.breadth) * number(dimensions.height) / 5000;
  return Math.max(number(order.weight) / 1000, volumetric);
}

/** Seller-side repricing from immutable booking terms. No live pricing reads. */
export function calculateWeightAdjustment(order: Data, audit: Data | null, measuredKg: number) {
  if (!audit || !audit.pricingCard || audit.captureStatus === "capture_failed" || audit.captureStatus === "missing_version") review("the booking-time rate card is unavailable; current rates cannot be substituted");
  if (!Number.isFinite(measuredKg) || measuredKg <= 0) review("the courier chargeable weight is invalid");
  const appliedKg = bookedChargeableWeight(order, audit);
  if (!Number.isFinite(appliedKg) || appliedKg <= 0) review("the original booked chargeable weight is unavailable");
  const booked = object(order.rateSnapshot ?? audit!.bookedRate);
  const original = {
    forward: money(number(booked.freightCharge ?? booked.forward)), cod: money(number(booked.codCharges)),
    other: money(number(booked.otherCharges)), total: money(number(booked.totalCharge)), rtoQuote: money(number(booked.rto)),
  };
  if (original.total <= 0 || Object.values(original).some((v) => !Number.isFinite(v) || v < 0) || Math.abs(money(original.forward + original.cod + original.other) - original.total) > 0.01) review("the saved booking debit does not reconcile with its components");
  if (audit!.bookedRate?.totalCharge != null && Math.abs(money(number(audit!.bookedRate.totalCharge)) - original.total) > 0.01) review("the booking amount differs from its immutable pricing record");
  const card = object(audit!.pricingCard);
  if (audit!.pricingMethod === "live" || card.liveMarginPercent != null)
    review("the booking used a live courier quote. Verify the carrier's revised charge before adjusting the wallet");
  let originalRatedForward = 0, revisedForward = 0, revisedCod = original.cod, revisedOther = original.other, revisedRtoQuote = original.rtoQuote;
  let slabDetails: Data = {};
  if (audit!.pricingModel === "b2c") {
    const slabs = Array.isArray(card.weightSlabs) ? card.weightSlabs : [];
    const beforeWeight = resolveB2cWeightRate(slabs, card.selectedZoneRate, appliedKg * 1000);
    const afterWeight = resolveB2cWeightRate(slabs, card.selectedZoneRate, measuredKg * 1000);
    if (!beforeWeight || !afterWeight) review("a weight is outside the saved zone/slab definitions");
    const before = beforeWeight!.rate, after = afterWeight!.rate;
    originalRatedForward = number(before.forward); revisedForward = number(after.forward);
    const codBase = number(order.declaredValue);
    const cod = (rate: Data) => String(order.paymentMode).toLowerCase() === "cod" ? money(number(rate.codCharges) + number(rate.codPercent) * codBase / 100) : 0;
    if (Math.abs(cod(before) - original.cod) > 0.01) review("the booking COD charge cannot be reproduced from the saved terms");
    revisedCod = cod(after); revisedRtoQuote = money(number(after.rto));
    slabDetails = { originalSlab: beforeWeight!.slab, revisedSlab: afterWeight!.slab,
      originalSlabIndex: beforeWeight!.index, revisedSlabIndex: afterWeight!.index,
      originalWeightPricing: beforeWeight, revisedWeightPricing: afterWeight };
  } else if (audit!.pricingModel === "b2b") {
    if (audit!.pricingMethod === "live") review("a new provider quote is required for a weight adjustment to a live B2B booking");
    const zone = object(card.zoneRate), additional = object(card.additionalCharges);
    const perKg = number(zone.ratePerKg);
    if (perKg <= 0) review("the saved B2B per-kg rate is missing");
    const billable = (kg: number) => Math.ceil(Math.max(kg, number(additional.minimumChargeableWeight)) * 2) / 2;
    const freight = (kg: number) => money(Math.max(perKg * billable(kg), number(additional.minimumChargeableAmount)));
    originalRatedForward = freight(appliedKg); revisedForward = freight(measuredKg);
    const handling = (kg: number) => number((additional.handlingCharges ?? []).find((tier: Data) => billable(kg) >= number(tier.min) && billable(kg) <= number(tier.max))?.charge);
    const fuelDelta = money(revisedForward * number(additional.fuelSurchargePercent) / 100) - money(originalRatedForward * number(additional.fuelSurchargePercent) / 100);
    revisedOther = money(original.other + fuelDelta + handling(measuredKg) - handling(appliedKg));
    revisedRtoQuote = money(number(zone.rtoRatePerKg) * billable(measuredKg));
    slabDetails = { ratePerKg: perKg, originalBillableWeight: billable(appliedKg), revisedBillableWeight: billable(measuredKg), fuelDelta: money(fuelDelta), handlingDelta: money(handling(measuredKg) - handling(appliedKg)) };
  } else review("the saved rate model is unsupported");
  if (Math.abs(money(originalRatedForward) - original.forward) > 0.01) review("the saved rate card does not reproduce the actual booking freight");
  const revised = { forward: money(revisedForward), cod: revisedCod, other: revisedOther,
    total: money(revisedForward + revisedCod + revisedOther), rtoQuote: revisedRtoQuote };
  if (Object.values(revised).some((v) => !Number.isFinite(v) || v < 0)) review("the saved card produces an invalid revised charge");
  const charge = money(revised.total - original.total);
  return { charge, excessWeight: Number((measuredKg - appliedKg).toFixed(6)), pricingBasis: {
    status: "verified", source: audit!.version === 2 ? "immutable_pricing_version" : "booking_time_pricing_snapshot",
    plan: object(audit!.sellerPlan).slug ?? null, planName: object(audit!.sellerPlan).name ?? null,
    capturedAt: audit!.capturedAt ?? null, pricingCardVersionId: audit!.pricingCardVersionId ?? null,
    zoneResolution: audit!.zoneResolution ?? "saved_booking_zone",
    pricingCardRevision: audit!.pricingCardRevision ?? null, sellerAssignmentVersionId: audit!.sellerAssignmentVersionId ?? null,
    planVersionId: audit!.planVersionId ?? null, zone: booked.zone ?? null, model: audit!.pricingModel,
    originalWeightKg: appliedKg, revisedWeightKg: measuredKg, original, revised, difference: charge,
    walletDirection: charge > 0 ? "debit" : charge < 0 ? "credit" : "none", ...slabDetails,
  } };
}
