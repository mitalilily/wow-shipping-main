import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { locations, b2cZones, b2cPricing, courierBrands, couriers } from "../db/schema.js";
import { determineB2CZone } from "../utils/determineB2CZone.js";
import { checkServiceability } from "./serviceability.js";
import logger from "../config/logger.js";
import { brandFor } from "../config/courierBrands.js";
import { courierDisplayName, resolveCourierLogo } from "./courier.js";
import { AppError } from "../utils/AppError.js";
import { configuredB2cRate, liveB2cRate } from "./configuredB2cRate.js";

const TAG = "[CourierAvailability]";

export class CourierAvailabilityError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "CourierAvailabilityError";
  }
}

export interface AvailableCourierParams {
  origin: string;
  destination: string;
  weight: number; // in grams
  length?: number; // cm
  breadth?: number; // cm
  height?: number; // cm
  paymentType: "prepaid" | "cod";
  orderAmount?: number;
  codAmount?: number;
  orderType?: "B2B" | "B2C";
  plan?: string;
  packages?: Array<{ weight: number; length: number; breadth: number; height: number }>;
}

export interface CourierRate {
  forward: number;
  rto: number;
  codCharges: number;
  otherCharges: number;
  freightCharge: number;
  totalCharge: number;
}

export interface AvailableCourier {
  courierId: string;
  requiresInvoicePdf?: boolean;
  name: string;
  /** `service_providers.id` of the account that will fulfil this rate. */
  serviceProviderId: string;
  /** Integration slug (e.g. "xpressbees"). */
  serviceProvider: string;
  /** Account display name (e.g. "Expressbees-2"). */
  serviceProviderDisplayName: string;
  /** Courier brand this service belongs to (e.g. "Delhivery"), null if unmapped. */
  brandName: string | null;
  logo: string | null;
  mode: "air" | "surface";
  zone: { code: string; name: string };
  chargeableWeight: number; // grams
  minWeight: number; // grams (slab size)
  rate: CourierRate;
  tag?: "economy" | "fastest";
}

function calculateChargeableWeight(
  actualWeightG: number,
  length?: number,
  breadth?: number,
  height?: number,
): number {
  const volumetricG =
    length && breadth && height ? (length * breadth * height) / 5 : 0;
  // Match final booking/audit's whole-gram chargeable weight exactly.
  return Math.ceil(Math.max(actualWeightG, volumetricG));
}

function calculateCodCharges(
  paymentType: "prepaid" | "cod",
  codChargesFlat: number,
  codPercent: number,
  orderAmount: number,
): number {
  if (paymentType !== "cod") return 0;
  return codChargesFlat + (codPercent / 100) * orderAmount;
}

/**
 * Logs a readable, boxed summary — for each aggregator account (Shiprocket,
 * Shipex) that returned a live serviceable-courier list — comparing that list
 * against the couriers and pricing we've configured for the account:
 *
 *   • total couriers we have (enabled)
 *   • total pricing we've set
 *   • how many the aggregator says are serviceable right now
 *   • of ours, how many are serviceable, and of those how many are priced
 *
 * Plus the raw serviceable list, and our couriers bucketed into
 * priced / serviceable-but-unpriced / not-serviceable. Best-effort: never
 * throws into the main rate-calc flow.
 */
async function logAggregatorServiceabilitySummary(opts: {
  plan: string;
  zoneCode: string;
  accountById: Map<string, { id: string; name: string; slug: string }>;
  byAccountId: Map<string, { serviceable: boolean; serviceableCouriers?: string[] }>;
  allCourierRows: { id: string; name: string; metaData: unknown }[];
}): Promise<void> {
  const { plan, zoneCode, accountById, byAccountId, allCourierRows } = opts;
  try {
    // Aggregator accounts = those whose serviceability result carried a
    // per-courier list (that's what distinguishes them from single-courier
    // providers, which only report a boolean).
    const aggregatorIds = [...byAccountId.entries()]
      .filter(([, r]) => Array.isArray(r.serviceableCouriers))
      .map(([id]) => id);
    if (aggregatorIds.length === 0) return;

    const courierAccountId = (c: { metaData: unknown }): string | null => {
      const meta = (c.metaData ?? {}) as Record<string, unknown>;
      return typeof meta.serviceProviderId === "string" ? meta.serviceProviderId : null;
    };

    // Which of our couriers have pricing set (any zone) on this plan — one
    // query covering every aggregator account.
    const ourCourierIds = allCourierRows
      .filter((c) => aggregatorIds.includes(courierAccountId(c) ?? ""))
      .map((c) => c.id);
    const pricedIds = new Set<string>();
    if (ourCourierIds.length > 0) {
      const rows = await db
        .select({ courierId: b2cPricing.courierId })
        .from(b2cPricing)
        .where(and(inArray(b2cPricing.courierId, ourCourierIds), eq(b2cPricing.plan, plan)));
      for (const r of rows) pricedIds.add(r.courierId);
    }

    const pad = (label: string, dots = 34) =>
      `${label} ${".".repeat(Math.max(3, dots - label.length))}`;
    const joinNames = (names: string[], mark = "") =>
      names.length ? names.map((n) => `${mark}${n}`).join(mark ? "   " : ", ") : "—";
    const RULE = "─".repeat(62);

    for (const accountId of aggregatorIds) {
      const account = accountById.get(accountId);
      if (!account) continue;
      const result = byAccountId.get(accountId)!;

      const srServiceable = result.serviceableCouriers ?? [];
      const srSet = new Set(srServiceable.map((n) => n.toLowerCase()));

      const ourCouriers = allCourierRows.filter((c) => courierAccountId(c) === accountId);
      const ourPriced = ourCouriers.filter((c) => pricedIds.has(c.id));
      const ourServiceable = ourCouriers.filter((c) => srSet.has(c.name.toLowerCase()));
      const servPriced = ourServiceable.filter((c) => pricedIds.has(c.id));
      const servUnpriced = ourServiceable.filter((c) => !pricedIds.has(c.id));
      const notServiceable = ourCouriers.filter((c) => !srSet.has(c.name.toLowerCase()));

      const lines = [
        `${TAG} ${account.name} serviceability summary (plan=${plan}, zone=${zoneCode})`,
        `  ┌${RULE}`,
        `  │  ${pad("Couriers we have (enabled)")} ${ourCouriers.length}`,
        `  │  ${pad("Pricing we've set")} ${ourPriced.length}`,
        `  │  ${pad(`Serviceable now (${account.name})`)} ${srServiceable.length}`,
        `  │  ${pad("  └ of ours, serviceable")} ${ourServiceable.length}`,
        `  │  ${pad("  └ of ours, serviceable & priced")} ${servPriced.length}`,
        `  ├─ Serviceable couriers ${account.name} returned (${srServiceable.length}):`,
        `  │     ${joinNames(srServiceable)}`,
        `  ├─ Ours · serviceable · priced (${servPriced.length}):`,
        `  │     ${joinNames(servPriced.map((c) => c.name), "✔ ")}`,
        `  ├─ Ours · serviceable · NO pricing (${servUnpriced.length}):`,
        `  │     ${joinNames(servUnpriced.map((c) => c.name), "⚠ ")}`,
        `  ├─ Ours · NOT serviceable on this route (${notServiceable.length}):`,
        `  │     ${joinNames(notServiceable.map((c) => c.name), "✖ ")}`,
        `  └${RULE}`,
      ];
      logger.info(lines.join("\n"));
    }
  } catch (err) {
    logger.warn(`${TAG} Could not build serviceability summary — ${(err as Error).message}`);
  }
}

export async function fetchAvailableCouriers(
  params: AvailableCourierParams,
): Promise<AvailableCourier[]> {
  const start = Date.now();
  const {
    origin,
    destination,
    weight,
    length,
    breadth,
    height,
    paymentType,
    orderAmount = 0,
    plan = "basic",
  } = params;
  const packageWeight = params.packages?.length
    ? Math.ceil(params.packages.reduce((sum, box) => sum + box.weight * 1000, 0))
    : weight;

  logger.info(
    `${TAG} Fetching couriers — ${origin} → ${destination} (${weight}g, ${paymentType}${orderAmount ? `, ₹${orderAmount}` : ""})`,
  );

  // 1. Look up origin and destination locations
  const [originLoc, destLoc] = await Promise.all([
    db.query.locations.findFirst({
      where: and(eq(locations.pincode, origin), eq(locations.isActive, true)),
    }),
    db.query.locations.findFirst({
      where: and(eq(locations.pincode, destination), eq(locations.isActive, true)),
    }),
  ]);

  if (!originLoc) {
    logger.warn(`${TAG} Origin pincode ${origin} not found in coverage`);
    throw new CourierAvailabilityError(400, `Origin pincode ${origin} not found in our coverage`);
  }
  if (!destLoc) {
    logger.warn(`${TAG} Destination pincode ${destination} not found in coverage`);
    throw new CourierAvailabilityError(400, `Destination pincode ${destination} not found in our coverage`);
  }

  // 2. Determine zone — adapt rows to the shape determineB2CZone expects.
  const zoneInput = (loc: { city: string | null; state: string | null; tags: string[] | null }) => ({
    city: loc.city ?? "",
    state: loc.state ?? "",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tags: (loc.tags ?? []) as any,
  });
  const zoneCode = determineB2CZone(zoneInput(originLoc), zoneInput(destLoc));
  const zone = await db.query.b2cZones.findFirst({
    where: and(eq(b2cZones.code, zoneCode), eq(b2cZones.isActive, true)),
  });

  if (!zone) {
    logger.warn(`${TAG} Zone ${zoneCode} is not active`);
    throw new CourierAvailabilityError(400, `Zone ${zoneCode} is not active`);
  }

  logger.info(`${TAG} Zone resolved — ${zoneCode} (${zone.name})`);

  // 3. Serviceability per account
  const { byAccountId, accounts } = await checkServiceability({
    origin,
    destination,
    weight: packageWeight,
    length,
    breadth,
    height,
    paymentType,
    orderAmount,
    codAmount: params.codAmount,
    orderType: params.orderType,
    packages: params.packages,
  });

  // 4. Build per-account lookup maps for the accounts that passed
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  // For aggregator-style providers that return a serviceableCouriers list,
  // capture which courier names are allowed per account.
  const serviceableCouriersByAccount = new Map<string, Set<string>>();
  const serviceableAccountIds = new Set<string>();

  for (const account of accounts) {
    const result = byAccountId.get(account.id);
    if (!result || !result.serviceable) continue;
    serviceableAccountIds.add(account.id);
    if (result.serviceableCouriers?.length) {
      serviceableCouriersByAccount.set(
        account.id,
        new Set(result.serviceableCouriers.map((n) => n.toLowerCase())),
      );
    }
  }

  logger.info(
    `${TAG} Serviceable accounts: ${
      [...serviceableAccountIds].map((id) => accountById.get(id)?.name ?? id).join(", ") || "none"
    }`,
  );

  // 5. Calculate chargeable weight
  const chargeableWeight = params.packages?.length
    ? Math.ceil(params.packages.reduce((sum, box) => sum + Math.max(box.weight * 1000, box.length * box.breadth * box.height / 5), 0))
    : calculateChargeableWeight(weight, length, breadth, height);
  logger.info(`${TAG} Chargeable weight: ${Math.ceil(chargeableWeight)}g (actual: ${weight}g)`);

  // Filter by businessType jsonb array when orderType is specified.
  const businessTypeKey = params.orderType ? params.orderType.toLowerCase() : undefined;

  // Pull every enabled courier so we can match against accounts via metaData.
  const courierConditions = [eq(couriers.isEnabled, true)];
  if (businessTypeKey) {
    courierConditions.push(
      sql`${couriers.businessType} ? ${businessTypeKey}` as unknown as ReturnType<typeof eq>,
    );
  }

  const allCourierRows = await db
    .select({
      id: couriers.id,
      name: couriers.name,
      serviceProvider: couriers.serviceProvider,
      logo: couriers.logo,
      brandName: courierBrands.name,
      brandLogo: courierBrands.logoUrl,
      metaData: couriers.metaData,
    })
    .from(couriers)
    .leftJoin(courierBrands, eq(courierBrands.id, couriers.brandId))
    .where(and(...courierConditions));

  // 6. Bind each courier to its specific account (via metaData.serviceProviderId).
  // Couriers without a binding are skipped with a warning — admin needs to set it.
  type BoundCourier = {
    id: string;
    name: string;
    serviceProvider: string;
    logo: string | null;
    brandName: string | null;
    brandLogo: string | null;
    accountId: string;
    remoteServiceId: unknown;
    allowedByName: boolean;
  };

  const boundCouriers: BoundCourier[] = [];
  for (const c of allCourierRows) {
    const meta = (c.metaData ?? {}) as Record<string, unknown>;
    const boundAccountId = typeof meta.serviceProviderId === "string" ? meta.serviceProviderId : null;

    if (!boundAccountId) {
      logger.warn(
        `${TAG} Courier "${c.name}" (slug=${c.serviceProvider}) has no metaData.serviceProviderId — skipping. Edit the courier in admin to bind it to a service-provider account.`,
      );
      continue;
    }

    const account = accountById.get(boundAccountId);
    if (!account) {
      logger.warn(
        `${TAG} Courier "${c.name}" bound to inactive/missing account ${boundAccountId} — skipping.`,
      );
      continue;
    }

    if (!serviceableAccountIds.has(boundAccountId)) {
      continue; // account not serviceable for this route
    }

    // For aggregator providers, also enforce per-courier-name filter.
    const allowedNames = serviceableCouriersByAccount.get(boundAccountId);
    if (account.slug !== "shipmozo" && allowedNames && !allowedNames.has(c.name.toLowerCase())) {
      logger.warn(
        `${TAG} ${c.name} (${account.name}) dropped — not in aggregator's serviceable list [${[...allowedNames].join(", ")}]`,
      );
      continue;
    }

    boundCouriers.push({
      id: c.id,
      name: c.name,
      serviceProvider: c.serviceProvider,
      logo: c.logo,
      brandName: c.brandName,
      brandLogo: c.brandLogo,
      accountId: boundAccountId,
      remoteServiceId: meta.courierId,
      allowedByName: !allowedNames || allowedNames.has(c.name.toLowerCase()),
    });
  }

  logger.info(
    `${TAG} Couriers passing account filter: ${boundCouriers.length} [${boundCouriers.map((c) => `${c.name}@${accountById.get(c.accountId)?.name}`).join(", ") || "—"}]`,
  );

  if (boundCouriers.length === 0) {
    logger.warn(`${TAG} No couriers passed pre-pricing filters — pricing lookup will be empty`);
  }

  // 7. Pricing lookup — zone match happens in-memory since zoneRates is jsonb.
  const pricingDocs = boundCouriers.length > 0
    ? await db
        .select()
        .from(b2cPricing)
        .where(
          and(
            inArray(b2cPricing.courierId, boundCouriers.map((c) => c.id)),
            eq(b2cPricing.plan, plan),
          ),
        )
    : [];

  logger.info(
    `${TAG} Found ${pricingDocs.length} pricing entries for zone ${zoneCode} (plan=${plan}, couriers=${boundCouriers.length})`,
  );

  // 7b. Presentable per-aggregator serviceability summary.
  // Aggregators (Shiprocket, Shipex) return a *live* list of courier services
  // they can fulfil for this route. Log a readable breakdown of that list vs.
  // the couriers/pricing we've configured for the account, so ops can see at a
  // glance how much of the aggregator's serviceable set we've actually priced.
  await logAggregatorServiceabilitySummary({
    plan,
    zoneCode,
    accountById,
    byAccountId,
    allCourierRows,
  });

  // 8. Build results
  const courierMap = new Map(boundCouriers.map((c) => [c.id, c]));
  const results: AvailableCourier[] = [];

  for (const pricing of pricingDocs) {
    const courier = courierMap.get(pricing.courierId);
    if (!courier) continue;
    const account = accountById.get(courier.accountId);
    if (!account) continue;

    const usesLive = pricing.liveMarginPercent != null;
    if (!usesLive && !courier.allowedByName) continue;
    if (usesLive) {
      const exactDimensions = [length, breadth, height].every(
        dimension => dimension != null && Number.isFinite(dimension) && dimension > 0,
      );
      if (account.slug !== "shipmozo" || params.orderType === "B2B" || !exactDimensions) continue;
      const manual = configuredB2cRate(pricing, zone, chargeableWeight, paymentType, orderAmount);
      const rate = liveB2cRate(pricing.liveMarginPercent!, byAccountId.get(account.id)?.liveQuotes, courier.remoteServiceId, manual?.rate.rto,
        pricing.liveRtoSameAsForward ? pricing.liveMarginPercent! : pricing.liveRtoMarginPercent ?? 0);
      if (!rate) continue;
      results.push({
        courierId: courier.id, name: courierDisplayName(courier), serviceProviderId: account.id, serviceProvider: account.slug,
        serviceProviderDisplayName: brandFor(account.slug).name, brandName: courier.brandName,
        logo: resolveCourierLogo(courier.logo, courier.brandLogo, courier.name), mode: (pricing.mode as "air" | "surface" | null) ?? "surface",
        zone: { code: zone.code, name: zone.name }, chargeableWeight, minWeight: 0, rate,
      });
      continue;
    }

    const zoneRates = pricing.zoneRates ?? [];
    const zoneRate = zoneRates.find((zr) => zr.zone === zone.id || zr.zone === zone.code);
    if (!zoneRate) continue;

    const weightSlabs = pricing.weightSlabs ?? [];
    const configured = configuredB2cRate(pricing, zone, chargeableWeight, paymentType, orderAmount);
    const slabIdx = configured?.weightPricing.index ?? -1;
    if (slabIdx === -1) {
      logger.warn(
        `${TAG} Skipping ${courier.name} — chargeable weight ${chargeableWeight}g out of slab range`,
      );
      continue;
    }
    const slab = weightSlabs[slabIdx];
    const slabRate = zoneRate.slabRates?.[slabIdx];
    if (!slabRate) {
      logger.warn(
        `${TAG} Skipping ${courier.name} — slab rate missing for slab ${slabIdx + 1}`,
      );
      continue;
    }

    if (!configured) continue;
    const { freightCharge, codCharges, otherCharges, totalCharge } = configured.rate;

    if (totalCharge <= 0) {
      logger.warn(`${TAG} Skipping ${courier.name} — zero/negative total charge (fwd=${slabRate.forward}, slab=${slab.minWeight}-${slab.maxWeight ?? "∞"})`);
      continue;
    }

    const provider = brandFor(account.slug);
    results.push({
      courierId: courier.id,
      name: courierDisplayName(courier),
      serviceProviderId: account.id,
      serviceProvider: account.slug,
      serviceProviderDisplayName: provider.name,
      brandName: courier.brandName,
      logo: resolveCourierLogo(courier.logo, courier.brandLogo, courier.name),
      mode: (pricing.mode as "air" | "surface" | null) ?? "surface",
      zone: { code: zone.code, name: zone.name },
      chargeableWeight: Math.ceil(chargeableWeight),
      minWeight: slab.minWeight,
      rate: {
        forward: configured.rate.forward,
        rto: configured.rate.rto,
        codCharges,
        otherCharges,
        freightCharge,
        totalCharge,
      },
    });
  }

  // 9. Sort by total charge (economy first)
  results.sort((a, b) => a.rate.totalCharge - b.rate.totalCharge);

  // 10. Tag economy and fastest
  if (results.length > 0) {
    results[0].tag = "economy";
    const expressCourier = results.find((c) => c.mode === "air");
    if (expressCourier && expressCourier !== results[0]) {
      expressCourier.tag = "fastest";
    }
  }

  logger.info(
    `${TAG} Done — ${results.length} courier(s) available${results.length > 0 ? ` [cheapest: ${results[0].name}@${results[0].serviceProviderDisplayName} ₹${results[0].rate.totalCharge}]` : ""} (${Date.now() - start}ms)`,
  );

  return results;
}
