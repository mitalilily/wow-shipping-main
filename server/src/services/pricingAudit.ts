import { and, eq, gte, lte, isNull, or } from "drizzle-orm";
import { db } from "../config/db.js";
import {
  b2bAdditionalCharges,
  b2bZoneRates,
  b2bZones,
  b2cPricing,
  b2cZones,
  plans,
  users,
} from "../db/schema.js";
import type { ProviderAccount } from "./providers/index.js";
import { archiveCommercialSnapshot, camelPayload, commercialVersionById, currentCommercialVersion } from "./commercialVersions.js";
import { resolveB2cWeightRate } from "../utils/b2cWeightRate.js";

/**
 * Immutable evidence of the commercial terms used while a shipment was
 * booked.  It lives with the order rather than pointing at a mutable rate-card
 * row, so later price-card or plan changes cannot rewrite history.
 */
export type PricingAuditSnapshot = Record<string, unknown>;

type BookingRate = {
  forward: number;
  rto: number;
  codCharges: number;
  otherCharges: number;
  freightCharge: number;
  totalCharge: number;
  zone: string;
};

function toJson<T>(value: T): T {
  // Database JSON values are plain data today.  Copying them makes that
  // contract explicit and prevents a later mutation from changing the audit
  // object before it is persisted.
  return JSON.parse(JSON.stringify(value)) as T;
}

function b2bZoneCodes(zone: string): { originCode: string; destinationCode: string } | null {
  const [originCode, destinationCode, ...extra] = zone.split("->").map((part) => part.trim());
  return originCode && destinationCode && extra.length === 0 ? { originCode, destinationCode } : null;
}

async function capturePricingAuditDefinition(input: {
  userId: string;
  courier: { id: string; name: string; serviceProvider: string };
  providerAccount: ProviderAccount;
  orderType: "B2B" | "B2C";
  rate: BookingRate;
  chargeableWeightGrams: number;
  capturedAt?: Date;
}): Promise<PricingAuditSnapshot> {
  const capturedAt = input.capturedAt ?? new Date();
  const seller = await db.query.users.findFirst({
    where: eq(users.id, input.userId),
    columns: { id: true, plan: true },
  });
  const planSlug = seller?.plan ?? "basic";
  const plan = await db.query.plans.findFirst({
    where: eq(plans.slug, planSlug),
    columns: { id: true, slug: true, name: true, updatedAt: true },
  });

  const base: PricingAuditSnapshot = {
    version: 1,
    capturedAt: capturedAt.toISOString(),
    orderType: input.orderType,
    sellerPlan: {
      id: plan?.id ?? null,
      slug: planSlug,
      name: plan?.name ?? null,
      definitionUpdatedAt: plan?.updatedAt?.toISOString() ?? null,
    },
    courier: {
      id: input.courier.id,
      name: input.courier.name,
      serviceProvider: input.courier.serviceProvider,
    },
    providerAccount: {
      id: input.providerAccount.id,
      slug: input.providerAccount.slug,
      name: input.providerAccount.name,
    },
    bookedRate: toJson(input.rate),
    chargeableWeightGrams: input.chargeableWeightGrams,
  };

  if (input.orderType === "B2C") {
    const pricing = await db.query.b2cPricing.findFirst({
      where: and(eq(b2cPricing.courierId, input.courier.id), eq(b2cPricing.plan, planSlug)),
    });
    const zone = await db.query.b2cZones.findFirst({ where: eq(b2cZones.code, input.rate.zone) });
    const selectedZoneRate = pricing?.zoneRates?.find(
      (zoneRate) => zoneRate.zone === input.rate.zone || zoneRate.zone === zone?.id,
    ) ?? null;
    const weightPricing = resolveB2cWeightRate(pricing?.weightSlabs ?? [], selectedZoneRate ?? undefined, input.chargeableWeightGrams);
    const selectedSlabIndex = weightPricing?.index ?? -1;

    return {
      ...base,
      pricingModel: "b2c",
      ...(pricing?.liveMarginPercent == null ? {} : { pricingMethod: "live" }),
      weightPricing: pricing?.liveMarginPercent == null ? weightPricing : null,
      pricingCard: pricing
        ? toJson({
            id: pricing.id,
            plan: pricing.plan,
            mode: pricing.mode,
            otherCharges: pricing.otherCharges,
            liveMarginPercent: pricing.liveMarginPercent,
            weightSlabs: pricing.weightSlabs,
            zoneRates: pricing.zoneRates,
            createdAt: pricing.createdAt.toISOString(),
            updatedAt: pricing.updatedAt.toISOString(),
            selectedZoneRate,
            selectedSlabIndex: selectedSlabIndex >= 0 ? selectedSlabIndex : null,
          })
        : null,
      captureStatus: pricing ? "complete" : "missing_b2c_pricing_card",
    };
  }

  const codes = b2bZoneCodes(input.rate.zone);
  const [originZone, destinationZone] = codes
    ? await Promise.all([
        db.query.b2bZones.findFirst({ where: eq(b2bZones.code, codes.originCode) }),
        db.query.b2bZones.findFirst({ where: eq(b2bZones.code, codes.destinationCode) }),
      ])
    : [undefined, undefined];
  const zoneRate = originZone && destinationZone
    ? await db.query.b2bZoneRates.findFirst({
        where: and(
          eq(b2bZoneRates.plan, planSlug),
          eq(b2bZoneRates.courierId, input.courier.id),
          eq(b2bZoneRates.originZoneId, originZone.id),
          eq(b2bZoneRates.destinationZoneId, destinationZone.id),
          eq(b2bZoneRates.isActive, true),
          or(isNull(b2bZoneRates.effectiveFrom), lte(b2bZoneRates.effectiveFrom, capturedAt)),
          or(isNull(b2bZoneRates.effectiveTo), gte(b2bZoneRates.effectiveTo, capturedAt)),
        ),
      })
    : undefined;
  const additionalCharges = await db.query.b2bAdditionalCharges.findFirst({
    where: and(
      eq(b2bAdditionalCharges.plan, planSlug),
      eq(b2bAdditionalCharges.courierId, input.courier.id),
      eq(b2bAdditionalCharges.isActive, true),
    ),
  });

  return {
    ...base,
    pricingModel: "b2b",
    pricingCard: toJson({
      zoneRate: zoneRate
        ? {
            ...zoneRate,
            createdAt: zoneRate.createdAt.toISOString(),
            updatedAt: zoneRate.updatedAt.toISOString(),
            effectiveFrom: zoneRate.effectiveFrom?.toISOString() ?? null,
            effectiveTo: zoneRate.effectiveTo?.toISOString() ?? null,
          }
        : null,
      additionalCharges: additionalCharges
        ? {
            ...additionalCharges,
            createdAt: additionalCharges.createdAt.toISOString(),
            updatedAt: additionalCharges.updatedAt.toISOString(),
          }
        : null,
      originZone: originZone ? { id: originZone.id, code: originZone.code, name: originZone.name } : null,
      destinationZone: destinationZone ? { id: destinationZone.id, code: destinationZone.code, name: destinationZone.name } : null,
    }),
    captureStatus: zoneRate ? "complete" : "missing_b2b_pricing_card",
  };
}

const obj = (value: unknown): Record<string, any> => value && typeof value === "object" ? value as Record<string, any> : {};
const canonical = (value: any): any => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value;

/** Save references to shared definitions; the booking retains its own amounts. */
export async function compactPricingAudit(snapshot: PricingAuditSnapshot, userId: string): Promise<PricingAuditSnapshot> {
  if (snapshot.version === 2) return snapshot;
  const card = obj(snapshot.pricingCard), plan = obj(snapshot.sellerPlan);
  if (!card.id && !obj(card.zoneRate).id || !plan.id || !snapshot.capturedAt) return snapshot;
  const capturedAt = String(snapshot.capturedAt);
  const choose = async (kind: string, id: string, payload: Record<string, any>, fields: string[]) => {
    const version = await currentCommercialVersion(kind, id);
    const normalized = version ? camelPayload(version.payload) : {};
    const wasActive = version && new Date(version.effective_at).getTime() <= new Date(capturedAt).getTime() + 1;
    if (wasActive && fields.every((key) => JSON.stringify(canonical(normalized[key] ?? null)) === JSON.stringify(canonical(payload[key] ?? null)))) return version!.id;
    return archiveCommercialSnapshot(kind, id, payload, capturedAt);
  };
  const planVersionId = await choose("plans", String(plan.id), { id: plan.id, slug: plan.slug, name: plan.name }, ["slug", "name"]);
  const sellerAssignmentVersionId = await choose("users", userId, { id: userId, plan: plan.slug }, ["plan"]);
  const b2c = snapshot.pricingModel === "b2c";
  const cardPayload = b2c ? { ...card } : obj(card.zoneRate);
  delete cardPayload.selectedZoneRate; delete cardPayload.selectedSlabIndex;
  const pricingCardVersionId = await choose(b2c ? "b2c_pricing" : "b2b_zone_rates", String(cardPayload.id), cardPayload,
    b2c ? ["plan", "mode", "otherCharges", "weightSlabs", "zoneRates", "liveMarginPercent"] : ["plan", "ratePerKg", "rtoRatePerKg", "volumetricDivisor", "originZoneId", "destinationZoneId"]);
  const additional = obj(card.additionalCharges);
  const additionalChargesVersionId = !b2c && additional.id ? await choose("b2b_additional_charges", String(additional.id), additional, Object.keys(additional).filter((key) => !["createdAt", "updatedAt"].includes(key))) : null;
  const { pricingCard: _definition, ...booking } = snapshot;
  return { ...booking, version: 2, planVersionId, sellerAssignmentVersionId, pricingCardVersionId, additionalChargesVersionId,
    pricingZone: b2c ? obj(card.selectedZoneRate).zone : null,
    originZone: !b2c ? card.originZone : null, destinationZone: !b2c ? card.destinationZone : null };
}

export async function capturePricingAuditSnapshot(input: Parameters<typeof capturePricingAuditDefinition>[0]) {
  return compactPricingAudit(await capturePricingAuditDefinition(input), input.userId);
}

/** Hydrates exclusively from immutable versions, never from today's rate card. */
export async function resolvePricingAuditSnapshot(metadata: unknown): Promise<PricingAuditSnapshot | null> {
  const linked = obj(metadata).pricingVersionLink;
  const snapshot = linked?.version === 2 ? linked as PricingAuditSnapshot : pricingAuditSnapshotFromMetadata(metadata);
  if (!snapshot) return null;
  if (snapshot.version !== 2) {
    const card = obj(snapshot.pricingCard);
    if (snapshot.pricingModel === "b2c" && !card.selectedZoneRate && Array.isArray(card.zoneRates)) {
      const zoneCode = String(obj(snapshot.bookedRate).zone ?? "");
      let selected = card.zoneRates.find((row: any) => row.zone === zoneCode);
      let zoneResolution = "saved_zone_code";
      if (!selected && zoneCode && snapshot.capturedAt) {
        const zone = await db.query.b2cZones.findFirst({ where: eq(b2cZones.code, zoneCode) });
        if (zone && zone.createdAt.getTime() <= new Date(String(snapshot.capturedAt)).getTime() && zone.updatedAt.getTime() <= new Date(String(snapshot.capturedAt)).getTime()) {
          selected = card.zoneRates.find((row: any) => row.zone === zone.id);
          zoneResolution = "zone_definition_unchanged_since_booking";
        }
      }
      if (selected) return { ...snapshot, zoneResolution, pricingCard: { ...card, selectedZoneRate: selected } };
    }
    return snapshot;
  }
  if (!snapshot.pricingCardVersionId || snapshot.captureStatus === "capture_failed") return { ...snapshot, captureStatus: "missing_version", pricingCard: null };
  const card = await commercialVersionById(String(snapshot.pricingCardVersionId));
  if (!card) return { ...snapshot, captureStatus: "missing_version", pricingCard: null };
  const payload = camelPayload(card.payload);
  if (snapshot.pricingModel === "b2c") {
    const selectedZoneRate = (payload.zoneRates ?? []).find((zone: any) => zone.zone === snapshot.pricingZone || zone.zone === obj(snapshot.bookedRate).zone);
    return { ...snapshot, pricingCardRevision: card.revision, pricingCard: { ...payload, selectedZoneRate } };
  }
  const additional = snapshot.additionalChargesVersionId ? await commercialVersionById(String(snapshot.additionalChargesVersionId)) : undefined;
  return { ...snapshot, pricingCardRevision: card.revision, pricingCard: { zoneRate: payload, additionalCharges: additional ? camelPayload(additional.payload) : null, originZone: snapshot.originZone, destinationZone: snapshot.destinationZone } };
}

export function pricingAuditSnapshotFromMetadata(metadata: unknown): PricingAuditSnapshot | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const snapshot = (metadata as Record<string, unknown>).pricingAuditSnapshot;
  return snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)
    ? snapshot as PricingAuditSnapshot
    : null;
}
