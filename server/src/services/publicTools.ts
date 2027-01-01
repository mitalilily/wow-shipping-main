import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { courierBrands, couriers, orders, pickupAddresses, plans } from "../db/schema.js";
import { fetchAvailableCouriers } from "./courierAvailability.js";
import { resolveCourierLogo } from "./courier.js";
import { listVisibleTrackingEvents } from "./trackingEvents.js";
import { storedCourierException } from "../utils/courierException.js";
import { AppError } from "../utils/AppError.js";
import logger from "../config/logger.js";
import { lookupExternalInternationalTracking } from "./externalInternationalTracking.js";
import { publicExternalTracking } from "./publicExternalTracking.js";

const TAG = "[PublicTools]";

/* ═══════════════════════════════════════════════════════════
   PUBLIC RATE ESTIMATE

   Marketing-site visitors get the *same* numbers the platform
   charges — i.e. the B2C pricing an admin configured for the
   default plan — never a courier's own live API rate.

   Courier and service-provider identities are stripped before
   the response leaves this module: the landing page shows
   anonymous service tiers ("Surface — Economy") only.
   ═══════════════════════════════════════════════════════════ */

export interface PublicRateParams {
  origin: string;
  destination: string;
  weight: number; // grams
  length?: number;
  breadth?: number;
  height?: number;
  paymentType: "prepaid" | "cod";
  orderAmount?: number;
}

export interface PublicRateOption {
  /** Opaque, position-based id — carries no courier identity. */
  id: string;
  /** Anonymous tier name, e.g. "Economy" / "Express". */
  serviceName: string;
  mode: "air" | "surface";
  modeLabel: "Air" | "Surface";
  tag?: "cheapest" | "fastest";
  freightCharge: number;
  codCharges: number;
  otherCharges: number;
  totalCharge: number;
}

export interface PublicRateEstimate {
  zone: { code: string; name: string };
  chargeableWeight: number; // grams
  paymentType: "prepaid" | "cod";
  options: PublicRateOption[];
}

/** Anonymous tier names, cheapest-first, per mode. */
const TIER_NAMES: Record<"surface" | "air", string[]> = {
  surface: ["Economy", "Standard", "Priority", "Premium"],
  air: ["Express", "Express Plus", "Express Priority", "Express Premium"],
};

/** Most options we ever expose publicly — keeps the landing card readable. */
const MAX_PUBLIC_OPTIONS = 6;

/** Rounds to 2dp so anonymised totals don't leak float noise. */
function money(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Slug of the plan whose rate card the public sees (admin-configurable). */
export async function resolvePublicPlan(): Promise<string> {
  const defaultPlan = await db.query.plans.findFirst({
    where: and(eq(plans.isDefault, true), eq(plans.isActive, true)),
    columns: { slug: true },
  });
  if (defaultPlan?.slug) return defaultPlan.slug;

  const firstActive = await db.query.plans.findFirst({
    where: eq(plans.isActive, true),
    columns: { slug: true },
    orderBy: [asc(plans.sortOrder)],
  });
  return firstActive?.slug ?? "basic";
}

export async function estimatePublicRates(
  params: PublicRateParams,
): Promise<PublicRateEstimate> {
  const plan = await resolvePublicPlan();

  const couriers = await fetchAvailableCouriers({
    origin: params.origin,
    destination: params.destination,
    weight: params.weight,
    length: params.length,
    breadth: params.breadth,
    height: params.height,
    paymentType: params.paymentType,
    orderAmount: params.orderAmount,
    orderType: "B2C",
    plan,
  });

  if (couriers.length === 0) {
    throw new AppError(
      404,
      "No serviceable rate found for this route and package. Try a different pincode or weight.",
    );
  }

  // Collapse duplicate price points (several couriers often land on the same
  // slab rate) so the public list reads as service tiers, not a courier list.
  const seen = new Set<string>();
  const deduped = couriers.filter((c) => {
    const key = `${c.mode}:${money(c.rate.totalCharge)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const perModeCount: Record<string, number> = { surface: 0, air: 0 };
  const options: PublicRateOption[] = deduped
    .slice(0, MAX_PUBLIC_OPTIONS)
    .map((c, idx) => {
      const mode = c.mode === "air" ? "air" : "surface";
      const tierIdx = perModeCount[mode]++;
      const names = TIER_NAMES[mode];
      const serviceName = names[tierIdx] ?? `${names[0]} ${tierIdx + 1}`;
      return {
        id: `opt-${idx + 1}`,
        serviceName,
        mode,
        modeLabel: mode === "air" ? ("Air" as const) : ("Surface" as const),
        freightCharge: money(c.rate.freightCharge),
        codCharges: money(c.rate.codCharges),
        otherCharges: money(c.rate.otherCharges),
        totalCharge: money(c.rate.totalCharge),
      };
    });

  // Re-derive the badges locally — the upstream tags reference courier identity.
  if (options.length > 0) {
    options[0].tag = "cheapest";
    const fastest = options.find((o) => o.mode === "air");
    if (fastest && fastest !== options[0]) fastest.tag = "fastest";
  }

  logger.info(
    `${TAG} Rate estimate ${params.origin} → ${params.destination} — ${options.length} option(s) on plan "${plan}"`,
  );

  return {
    zone: couriers[0].zone,
    chargeableWeight: couriers[0].chargeableWeight,
    paymentType: params.paymentType,
    options,
  };
}

/* ═══════════════════════════════════════════════════════════
   PUBLIC AWB TRACKING

   Anyone holding an AWB can see where the parcel is. The
   response is deliberately thin: booked courier display identity, route
   cities, status and the scan timeline. No seller or consignee contact.
   ═══════════════════════════════════════════════════════════ */

export interface PublicTrackingEvent {
  status: string | null;
  statusText: string | null;
  location: string | null;
  remarks: string | null;
  timestamp: string | null;
}

export interface PublicTrackingResult {
  courierException: ReturnType<typeof storedCourierException>;
  awb: string;
  status: string;
  currentStatusText: string | null;
  courier: { name: string | null; logoUrl: string | null };
  origin: { city: string | null; state: string | null };
  destination: { city: string | null; state: string | null };
  bookedAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  events: PublicTrackingEvent[];
}

/** Pulls `city` / `state` out of the order's delivery-address jsonb. */
function readDeliveryCity(raw: unknown): { city: string | null; state: string | null } {
  const addr = (raw ?? {}) as Record<string, unknown>;
  return {
    city: typeof addr.city === "string" ? addr.city : null,
    state: typeof addr.state === "string" ? addr.state : null,
  };
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export async function trackPublicShipment(awbInput: string): Promise<PublicTrackingResult> {
  const awb = awbInput.trim();

  const order = await db.query.orders.findFirst({
    where: eq(orders.awb, awb),
    columns: {
      id: true,
      metadata: true,
      awb: true,
      status: true,
      courierStatus: true,
      courierId: true,
      deliveryAddress: true,
      pickupAddressId: true,
      createdAt: true,
      pickedUpAt: true,
      deliveredAt: true,
    },
  });

  if (!order || !order.awb) {
    if (/^[A-Za-z0-9_-]{8,100}$/.test(awb)) {
      const external = await lookupExternalInternationalTracking(awb);
      return publicExternalTracking(external);
    }
    logger.info(`${TAG} Tracking miss for AWB ${awb}`);
    throw new AppError(404, "No shipment found for this AWB number. Please check and try again.");
  }

  const [pickup, events] = await Promise.all([
    order.pickupAddressId
      ? db.query.pickupAddresses.findFirst({
          where: eq(pickupAddresses.id, order.pickupAddressId),
          columns: { city: true, state: true },
        })
      : Promise.resolve(undefined),
    listVisibleTrackingEvents(order.id),
  ]);

  const courier = order.courierId
    ? await db
        .select({
          name: sql<string>`coalesce(nullif(${couriers.metaData}->>'displayName',''),${couriers.name})`,
          logo: couriers.logo,
          brandLogo: courierBrands.logoUrl,
        })
        .from(couriers)
        .leftJoin(courierBrands, eq(courierBrands.id, couriers.brandId))
        .where(eq(couriers.id, order.courierId))
        .limit(1)
        .then((rows) => rows[0])
    : undefined;

  return {
    awb: order.awb,
    status: order.status,
    courierException: storedCourierException(order.metadata),
    currentStatusText: events[0]?.statusText ?? order.courierStatus ?? null,
    courier: {
      name: courier?.name ?? null,
      logoUrl: courier ? resolveCourierLogo(courier.logo, courier.brandLogo, courier.name) : null,
    },
    origin: { city: pickup?.city ?? null, state: pickup?.state ?? null },
    destination: readDeliveryCity(order.deliveryAddress),
    bookedAt: iso(order.createdAt),
    pickedUpAt: iso(order.pickedUpAt),
    deliveredAt: iso(order.deliveredAt),
    events: events.map((e) => ({
      status: e.statusCode,
      statusText: e.statusText,
      location: e.location,
      remarks: e.remarks,
      timestamp: iso(e.eventTimestamp ?? e.createdAt),
    })),
  };
}
