import { and, eq, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { db } from "../config/db.js";
import { b2cPricing, b2cZones, couriers, locations, users } from "../db/schema.js";
import { determineB2CZone } from "../utils/determineB2CZone.js";
import { AppError } from "../utils/AppError.js";
import { configuredB2cRate, liveB2cRate } from "./configuredB2cRate.js";
import { createProvider, loadAccountById } from "./providers/index.js";
import { fetchB2bAvailableCouriers } from "./b2bRateCalculation.js";
import type { CreateOrderInput } from "./orderCreation.js";

export function assertBookingQuote(quoted: CreateOrderInput["rate"], actual: CreateOrderInput["rate"]) {
  const keys = ["forward", "rto", "freightCharge", "codCharges", "otherCharges", "totalCharge"] as const;
  if (!quoted || quoted.zone?.replaceAll("→", "->") !== actual.zone.replaceAll("→", "->") || keys.some(k => !Number.isFinite(Number(quoted[k])) || Math.round(Number(quoted[k]) * 100) !== Math.round(actual[k] * 100))) {
    throw new AppError(409, "Shipping rates have changed or the selected rate is invalid. Refresh courier rates and review the amount before booking.");
  }
}

export function bookingRateScope(input: CreateOrderInput, origin: string) {
  return createHash("sha256").update(JSON.stringify([input.courierId, input.pickupAddressId, origin, input.pincode, input.orderType, input.paymentType,
    input.weight, input.length, input.breadth, input.height, input.orderAmount, input.packages ?? null])).digest("hex");
}

export async function authoritativeBookingRate(input: CreateOrderInput, origin: string): Promise<CreateOrderInput["rate"]> {
  const pinned = (await db.execute(sql`SELECT metadata->'walletReservation' AS hold FROM booking_attempts WHERE user_id=${input.userId}
    AND seller_order_id=${input.orderId} AND metadata->'walletReservation'->>'state'='held' AND status NOT IN ('failed','succeeded') LIMIT 1`)).rows[0] as any;
  // A retry of the same reserved shipment honors its original server quote,
  // not a plan/card edited while the courier response was pending.
  if (pinned?.hold?.scope === bookingRateScope(input, origin) && pinned.hold.rate) {
    assertBookingQuote(input.rate, pinned.hold.rate); return pinned.hold.rate;
  }
  const seller = await db.query.users.findFirst({ where: eq(users.id, input.userId), columns: { plan: true } });
  if (!seller) throw new AppError(404, "Seller not found");
  const plan = seller.plan ?? "basic";
  if (input.orderType === "B2B") {
    const packages = input.packages!.flatMap(p => Array.from({ length: p.quantity ?? 1 }, () => ({ weight: p.weight, length: p.length, breadth: p.breadth, height: p.height })));
    const available = await fetchB2bAvailableCouriers({ origin, destination: input.pincode, packages, paymentType: input.paymentType, orderAmount: input.orderAmount, plan });
    const choice = available.find(c => c.courierId === input.courierId);
    if (!choice) throw new AppError(400, "Courier is not available on the seller's assigned B2B plan for this shipment");
    const rate = choice.rate;
    const actual = { forward: rate.baseFreight, rto: rate.rtoRate, freightCharge: rate.baseFreight,
      codCharges: rate.overheads.filter(o => /cod/i.test(o.code)).reduce((s, o) => s + o.amount, 0),
      otherCharges: rate.overheads.filter(o => !/cod/i.test(o.code)).reduce((s, o) => s + o.amount, 0), totalCharge: rate.total,
      zone: `${choice.zone.originCode}->${choice.zone.destinationCode}` };
    assertBookingQuote(input.rate, actual); return actual;
  }
  const [from, to, pricing] = await Promise.all([
    db.query.locations.findFirst({ where: and(eq(locations.pincode, origin), eq(locations.isActive, true)) }),
    db.query.locations.findFirst({ where: and(eq(locations.pincode, input.pincode), eq(locations.isActive, true)) }),
    db.query.b2cPricing.findFirst({ where: and(eq(b2cPricing.courierId, input.courierId), eq(b2cPricing.plan, plan)) }),
  ]);
  if (!from || !to || !pricing) throw new AppError(400, "Courier/route has no rate card on the seller's assigned plan. Refresh courier rates.");
  const location = (r: typeof from) => ({ city: r.city ?? "", state: r.state ?? "", tags: (r.tags ?? []) as any });
  const code = determineB2CZone(location(from), location(to));
  const zone = await db.query.b2cZones.findFirst({ where: and(eq(b2cZones.code, code), eq(b2cZones.isActive, true)) });
  const expandedPackages = input.packages?.flatMap(p => Array.from({ length: p.quantity ?? 1 }, () => ({
    weight: p.weight, length: p.length, breadth: p.breadth, height: p.height,
  })));
  const weight = expandedPackages?.length
    ? Math.ceil(expandedPackages.reduce((sum, p) => sum + Math.max(p.weight * 1000, p.length * p.breadth * p.height / 5), 0))
    : Math.ceil(Math.max(input.weight, input.length * input.breadth * input.height / 5));
  const configured = zone && configuredB2cRate(pricing, zone, weight, input.paymentType, input.orderAmount);
  if (!zone) throw new AppError(400, "No configured courier rate for this zone/weight on the assigned plan");
  let rate = configured?.rate;
  if (pricing.liveMarginPercent != null) {
    const courier = await db.query.couriers.findFirst({
      where: and(eq(couriers.id, input.courierId), eq(couriers.isEnabled, true), eq(couriers.serviceProvider, "shipmozo"),
        sql`${couriers.businessType} ? 'b2c'`),
    });
    const meta = courier?.metaData as { serviceProviderId?: string; courierId?: string } | undefined;
    const account = meta?.serviceProviderId ? await loadAccountById(meta.serviceProviderId) : null;
    const provider = account?.slug === "shipmozo" ? createProvider(account) : null;
    const quote = await provider?.checkServiceability({
      origin, destination: input.pincode, weight: input.weight, length: input.length,
      breadth: input.breadth, height: input.height, paymentType: input.paymentType,
      orderAmount: input.orderAmount, codAmount: input.codAmount, orderType: "B2C",
      packages: expandedPackages,
    });
    rate = (quote?.serviceable
      ? liveB2cRate(pricing.liveMarginPercent, quote.liveQuotes, meta?.courierId, configured?.rate.rto,
        pricing.liveRtoSameAsForward ? pricing.liveMarginPercent : pricing.liveRtoMarginPercent ?? 0)
      : null) ?? undefined;
    if (!rate) throw new AppError(409, "The courier no longer has a live rate for this shipment. Refresh courier rates.");
  }
  if (!rate) throw new AppError(400, "No configured courier rate for this zone/weight on the assigned plan");
  const actual = { ...rate, zone: zone.code };
  assertBookingQuote(input.rate, actual);
  return actual;
}
