import { and, count, desc, eq, inArray, gte, or, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { b2cPricing, b2cZones, couriers, plans, serviceProviders } from "../db/schema.js";
import type { Pagination } from "../types/index.js";
import { AppError } from "../utils/AppError.js";
import { additionalTermsError, type AdditionalWeightTerms } from "../utils/b2cWeightRate.js";
import { nonNegativeDecimal } from "../utils/nonNegativeDecimal.js";

export class B2cPricingError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "B2cPricingError";
  }
}

type B2cPricingRow = typeof b2cPricing.$inferSelect;
type CourierRow = typeof couriers.$inferSelect;
type B2cZoneRow = typeof b2cZones.$inferSelect;

/**
 * Shape returned to consumers — mirrors the legacy populated Mongoose document:
 *   - `courier` is replaced with `{ id, _id, name, serviceProvider }`
 *   - each `zoneRates[].zone` is replaced with `{ id, _id, name, code }`
 *
 * We emit BOTH `id` and `_id` on the nested objects: the admin UI reads `id`
 * (matching every other endpoint), while `_id` is kept for any legacy consumer.
 * Emitting only `_id` here silently broke zone labels — the UI keyed on
 * `zone.id` (undefined), so every row collapsed to the last zone.
 */
type PopulatedZoneRate = AdditionalWeightTerms & {
  zone: { id: string; _id: string; name: string; code: string } | string;
  slabRates: Array<{ forward: number; rto: number; codCharges: number; codPercent: number }>;
};

export type PopulatedB2cPricing = Omit<B2cPricingRow, "zoneRates" | "courierId" | "otherCharges" | "liveMarginPercent" | "liveRtoMarginPercent"> & {
  otherCharges: number;
  liveMarginPercent: number | null;
  liveRtoMarginPercent: number | null;
  _id: string;
  courier: { id: string; _id: string; name: string; serviceProvider: string } | null;
  zoneRates: PopulatedZoneRate[];
};

export interface ListPricingResult {
  pricing: PopulatedB2cPricing[];
  pagination: Pagination;
}

export interface WeightSlabInput {
  minWeight: number;
  maxWeight: number | null;
}

export interface ZoneRateInput extends AdditionalWeightTerms {
  zone: string;
  slabRates: {
    forward: number;
    rto: number;
    codCharges: number;
    codPercent: number;
  }[];
}

/** Look up all referenced b2c zones for `populate` emulation. */
async function resolveZoneLookup(rows: B2cPricingRow[]): Promise<Map<string, B2cZoneRow>> {
  const ids = new Set<string>();
  for (const row of rows) {
    for (const zr of row.zoneRates ?? []) {
      if (typeof zr?.zone === "string" && zr.zone) ids.add(zr.zone);
    }
  }
  if (ids.size === 0) return new Map();
  const keys = Array.from(ids);
  const zones = await db.select().from(b2cZones).where(or(
    inArray(b2cZones.id, keys.filter(value => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value))), inArray(b2cZones.code, keys)));
  return new Map(zones.flatMap(z => [z.id, z.code].map(key => [key, z] as const)));
}

function shape(
  row: B2cPricingRow,
  courier: CourierRow | undefined,
  zoneLookup: Map<string, B2cZoneRow>,
): PopulatedB2cPricing {
  const zoneRates = (row.zoneRates ?? []).map((zr) => {
    const z = typeof zr.zone === "string" ? zoneLookup.get(zr.zone) : undefined;
    return {
      ...zr,
      zone: z ? { id: z.id, _id: z.id, name: z.name, code: z.code } : zr.zone,
      slabRates: zr.slabRates ?? [],
    };
  });

  const { courierId: _courierId, zoneRates: _zoneRates, ...rest } = row;
  void _courierId;
  void _zoneRates;

  return {
    ...rest,
    otherCharges: Number(row.otherCharges ?? 0),
    liveMarginPercent: row.liveMarginPercent == null ? null : Number(row.liveMarginPercent),
    liveRtoMarginPercent: row.liveRtoMarginPercent == null ? null : Number(row.liveRtoMarginPercent),
    _id: row.id,
    courier: courier
      ? { id: courier.id, _id: courier.id, name: courier.name, serviceProvider: courier.serviceProvider }
      : null,
    zoneRates,
  };
}

export async function listPricing(opts?: {
  page?: number;
  limit?: number;
  plan?: string;
  courier?: string;
  serviceProvider?: string;
  mode?: string;
  minWeight?: number;
}): Promise<ListPricingResult> {
  const page = opts?.page ?? 1;
  const limit = opts?.limit ?? 50;
  const skip = (page - 1) * limit;

  const conditions = [] as Array<ReturnType<typeof eq>>;
  if (opts?.plan) conditions.push(eq(b2cPricing.plan, opts.plan));
  if (opts?.mode) conditions.push(eq(b2cPricing.mode, opts.mode));
  if (opts?.minWeight !== undefined) {
    conditions.push(
      gte(
        sql<number>`((${b2cPricing.weightSlabs} -> 0) ->> 'minWeight')::numeric`,
        opts.minWeight,
      ) as unknown as ReturnType<typeof eq>,
    );
  }

  if (opts?.courier) {
    conditions.push(eq(b2cPricing.courierId, opts.courier));
  } else if (opts?.serviceProvider) {
    const courierRows = await db
      .select({ id: couriers.id })
      .from(couriers)
      .where(eq(couriers.serviceProvider, opts.serviceProvider));
    const courierIds = courierRows.map((c) => c.id);
    if (courierIds.length === 0) {
      return {
        pricing: [],
        pagination: { page, limit, total: 0, totalPages: 1 },
      };
    }
    conditions.push(inArray(b2cPricing.courierId, courierIds));
  }

  const whereClause = conditions.length ? and(...conditions) : undefined;

  const [totalRow, docs] = await Promise.all([
    db.select({ value: count() }).from(b2cPricing).where(whereClause),
    db
      .select()
      .from(b2cPricing)
      .where(whereClause)
      .orderBy(desc(b2cPricing.updatedAt))
      .offset(skip)
      .limit(limit),
  ]);

  const total = totalRow[0]?.value ?? 0;

  // Resolve courier + zone references in batch.
  const courierIds = Array.from(new Set(docs.map((d) => d.courierId)));
  const courierRows = courierIds.length
    ? await db.select().from(couriers).where(inArray(couriers.id, courierIds))
    : [];
  const courierMap = new Map(courierRows.map((c) => [c.id, c]));
  const zoneLookup = await resolveZoneLookup(docs);

  return {
    pricing: docs.map((d) => shape(d, courierMap.get(d.courierId), zoneLookup)),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}

export async function getPricingByCourier(
  courierId: string,
  plan?: string,
): Promise<PopulatedB2cPricing | PopulatedB2cPricing[] | null> {
  if (plan) {
    const doc = await db.query.b2cPricing.findFirst({
      where: and(eq(b2cPricing.courierId, courierId), eq(b2cPricing.plan, plan)),
    });
    if (!doc) return null;
    const [courier] = await db.select().from(couriers).where(eq(couriers.id, doc.courierId));
    const zoneLookup = await resolveZoneLookup([doc]);
    return shape(doc, courier, zoneLookup);
  }

  const docs = await db.select().from(b2cPricing).where(eq(b2cPricing.courierId, courierId));
  if (docs.length === 0) return [];
  const [courier] = await db.select().from(couriers).where(eq(couriers.id, courierId));
  const zoneLookup = await resolveZoneLookup(docs);
  return docs.map((d) => shape(d, courier, zoneLookup));
}

export async function upsertPricing(data: {
  courierId: string;
  plan: string;
  mode: "air" | "surface";
  otherCharges: number | string;
  weightSlabs: WeightSlabInput[];
  zoneRates: ZoneRateInput[];
  pricingMethod?: "manual";
}): Promise<PopulatedB2cPricing> {
  const otherCharges = normalizedOtherCharges(data.otherCharges);
  const zoneRates = await prepareZoneRates({ ...data, otherCharges });
  const now = new Date();
  const values = {
    courierId: data.courierId,
    plan: data.plan,
    mode: data.mode,
    otherCharges: String(otherCharges),
    weightSlabs: data.weightSlabs,
    zoneRates,
    updatedAt: now,
  } satisfies typeof b2cPricing.$inferInsert;

  const [doc] = await db
    .insert(b2cPricing)
    .values(values)
    .onConflictDoUpdate({
      target: [b2cPricing.courierId, b2cPricing.plan],
      ...(data.pricingMethod === "manual" ? {} : { setWhere: sql`${b2cPricing.liveMarginPercent} IS NULL` }),
      set: {
        mode: values.mode,
        otherCharges: values.otherCharges,
        weightSlabs: values.weightSlabs,
        zoneRates: values.zoneRates,
        ...(data.pricingMethod === "manual" ? { liveMarginPercent: null } : {}),
        updatedAt: now,
      },
    })
    .returning();

  if (!doc) throw new B2cPricingError(409, "This plan uses a live quote. Select Manual rate card to replace it.");

  const [courier] = await db.select().from(couriers).where(eq(couriers.id, doc.courierId));
  const zoneLookup = await resolveZoneLookup([doc]);
  return shape(doc, courier, zoneLookup);
}

export async function saveLiveB2cPricing(data: {
  courierId: string;
  plan: string;
  mode: "air" | "surface";
  margin: number;
  rtoMargin?: number;
  rtoSameAsForward?: boolean;
}): Promise<PopulatedB2cPricing> {
  const [courier, plan] = await Promise.all([
    db.query.couriers.findFirst({
      where: and(eq(couriers.id, data.courierId), eq(couriers.isEnabled, true),
        eq(couriers.serviceProvider, "shipmozo"), sql`${couriers.businessType} ? 'b2c'`),
    }),
    db.query.plans.findFirst({ where: and(eq(plans.slug, data.plan), eq(plans.isActive, true)) }),
  ]);
  const meta = courier?.metaData as { serviceProviderId?: string; courierId?: string | number } | undefined;
  if (!courier || !meta?.serviceProviderId || !String(meta.courierId ?? "").trim())
    throw new B2cPricingError(400, "Choose a Shipmozo service linked to a domestic rate quote");
  const provider = await db.query.serviceProviders.findFirst({
    where: and(eq(serviceProviders.id, meta.serviceProviderId), eq(serviceProviders.slug, "shipmozo"), eq(serviceProviders.isActive, true)),
  });
  if (!provider || !plan) throw new B2cPricingError(400, "Select an active plan and a configured Shipmozo courier");
  const liveMarginPercent = String(data.margin);
  const liveRtoMarginPercent = String(data.rtoSameAsForward ? data.margin : data.rtoMargin ?? 0);
  const updatedAt = new Date();
  const [doc] = await db.insert(b2cPricing).values({
    courierId: courier.id, plan: plan.slug, mode: data.mode, liveMarginPercent, liveRtoMarginPercent,
    liveRtoSameAsForward: data.rtoSameAsForward !== false, updatedAt,
  }).onConflictDoUpdate({
    target: [b2cPricing.courierId, b2cPricing.plan],
    set: { mode: data.mode, liveMarginPercent, liveRtoMarginPercent, liveRtoSameAsForward: data.rtoSameAsForward !== false, updatedAt },
  }).returning();
  return shape(doc, courier, await resolveZoneLookup([doc]));
}

export async function batchUpsertPricing(data: {
  courierId: string;
  mode: "air" | "surface";
  otherCharges: number | string;
  weightSlabs: WeightSlabInput[];
  planRates: Record<string, ZoneRateInput[]>;
}): Promise<{ saved: number }> {
  const otherCharges = normalizedOtherCharges(data.otherCharges);
  const entries = Object.entries(data.planRates);
  if (!entries.length) throw new B2cPricingError(400, "At least one pricing plan is required");
  // Validate every plan before writing any; a malformed later plan must not
  // leave earlier plans updated. The actual writes are atomic as well.
  const prepared = await Promise.all(entries.map(async ([plan, zoneRates]) => ({
    courierId: data.courierId, plan, mode: data.mode,
    otherCharges: String(otherCharges), weightSlabs: data.weightSlabs,
    zoneRates: await prepareZoneRates({ ...data, otherCharges, plan, zoneRates }), updatedAt: new Date(),
  })));
  const saved = await db.transaction(async tx => {
    let count = 0;
    for (const values of prepared) {
      const rows = await tx.insert(b2cPricing).values(values).onConflictDoUpdate({
        target: [b2cPricing.courierId, b2cPricing.plan],
        setWhere: sql`${b2cPricing.liveMarginPercent} IS NULL`, set: {
          mode: values.mode, otherCharges: values.otherCharges, weightSlabs: values.weightSlabs,
          zoneRates: values.zoneRates, updatedAt: values.updatedAt,
        },
      }).returning({ id: b2cPricing.id });
      count += rows.length;
    }
    return count;
  });
  return { saved };
}

export async function deletePricing(id: string): Promise<B2cPricingRow> {
  const [doc] = await db.delete(b2cPricing).where(eq(b2cPricing.id, id)).returning();
  if (!doc) throw new B2cPricingError(404, "Pricing entry not found");
  return doc;
}

function normalizedOtherCharges(value: unknown): number {
  const normalized = nonNegativeDecimal(value);
  if (normalized === null) throw new B2cPricingError(400, "Other charges must be a valid non-negative number");
  return normalized;
}

async function prepareZoneRates(data: {
  courierId: string; plan: string; otherCharges: number; weightSlabs: WeightSlabInput[]; zoneRates: ZoneRateInput[];
}): Promise<ZoneRateInput[]> {
  const fail = (message: string): never => { throw new B2cPricingError(400, message); };
  if (!Number.isFinite(data.otherCharges) || data.otherCharges < 0) fail("Other charges must be non-negative");
  const slabs = data.weightSlabs;
  if (!Array.isArray(slabs) || !slabs.length) fail("At least one weight slab is required");
  for (const [i, s] of slabs.entries()) {
    if (!s || !Number.isFinite(s.minWeight) || s.minWeight < 0 ||
      (s.maxWeight !== null && (!Number.isFinite(s.maxWeight) || s.maxWeight <= s.minWeight)) ||
      (i > 0 && (slabs[i - 1].maxWeight === null || s.minWeight !== slabs[i - 1].maxWeight))) fail(`Invalid or non-contiguous weight slab ${i + 1}`);
  }
  if (!Array.isArray(data.zoneRates) || !data.zoneRates.length) fail("At least one zone rate is required");
  const existing = await db.query.b2cPricing.findFirst({ where: and(eq(b2cPricing.courierId, data.courierId), eq(b2cPricing.plan, data.plan)) });
  const zoneLookup = existing ? await resolveZoneLookup([existing]) : new Map<string, B2cZoneRow>();
  const seen = new Set<string>();
  return data.zoneRates.map(zr => {
    if (!zr || typeof zr.zone !== "string" || !zr.zone || seen.has(zr.zone)) fail("Zone rates must have unique zone IDs");
    seen.add(zr.zone);
    if (!Array.isArray(zr.slabRates) || zr.slabRates.length !== slabs.length) fail(`Zone rate must have ${slabs.length} slab rate(s)`);
    for (const rate of zr.slabRates) {
      if (!rate || [rate.forward, rate.rto, rate.codCharges, rate.codPercent].some(v => typeof v !== "number" || !Number.isFinite(v) || v < 0) || rate.codPercent > 100) fail("Slab rates must be finite non-negative numbers; COD percent must be 0–100");
    }
    const old = existing?.zoneRates?.find(z => z.zone === zr.zone || zoneLookup.get(z.zone)?.id === zr.zone);
    // Older clients/CSV files do not know these fields. Preserve rather than
    // silently erase saved tail pricing; explicit null on all three disables it.
    const terms = Object.fromEntries((["additionalWeight", "additionalRate", "additionalRtoRate"] as const)
      .map(key => [key, zr[key] === undefined ? old?.[key] : zr[key]]));
    const error = additionalTermsError(slabs, terms);
    if (error) fail(`Plan ${data.plan}, zone ${zr.zone}: ${error}`);
    return { ...zr, ...terms };
  });
}
