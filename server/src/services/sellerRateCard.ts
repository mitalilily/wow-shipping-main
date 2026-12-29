import { sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { listCouriers, type CourierListItem } from "./courier.js";
import { configuredProviderAccounts } from "./configuredProviders.js";
import { assignedInternationalCarriers } from "./international.js";

export type SellerRateCardCourier = {
  id: string;
  name: string;
  logo: string | null;
  serviceCode: string;
  shippingType: "b2c" | "b2b" | "international";
  pricingStatus: "rates_available" | "quote_on_booking" | "pricing_pending" | "quote_unavailable";
  pricingMethod?: "live";
};

/** Discovery is separate from booking eligibility. Never return account data or margins. */
export function sellerCourierCatalogue(
  couriers: CourierListItem[],
  activeAccounts: Set<string>,
  assigned: string[],
  priced: Record<SellerRateCardCourier["shippingType"], Set<string>>,
  liveB2cIds: Set<string> = new Set(),
): SellerRateCardCourier[] {
  return couriers.flatMap((courier) => {
    if (!courier.isEnabled || !activeAccounts.has(courier.serviceProviderId || "")) return [];
    return (["b2c", "b2b", "international"] as const).flatMap((shippingType) => {
      if (!courier.businessType.includes(shippingType)) return [];
      if (shippingType === "international" && !assigned.includes(courier.serviceProvider)) return [];
      const configured = priced[shippingType].has(courier.id);
      // The seller's rate card is an assigned-plan view. A catalogue entry
      // without this plan's pricing is not an assigned courier and only adds
      // noise (and suggests a service they cannot book).
      if (!configured) return [];
      const pricingStatus: SellerRateCardCourier["pricingStatus"] = shippingType !== "international"
          ? "rates_available"
          : ["shipmozo", "skynet","m5c"].includes(courier.serviceProvider)
            ? "quote_on_booking"
            : "quote_unavailable";
      return [{ id: courier.id, name: courier.name, logo: courier.logo, serviceCode: courier.id.slice(0, 8).toUpperCase(), shippingType, pricingStatus,
        ...(shippingType === "b2c" && liveB2cIds.has(courier.id) ? { pricingMethod: "live" as const } : {}),
      }];
    });
  }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export async function sellerRateCardCouriers(userId: string, plan: string, b2cIds: string[], liveB2cIds: string[] = []) {
  const [catalogue, accounts, assigned, international, b2b] = await Promise.all([
    listCouriers({ configured: true, isEnabled: true, limit: 10000 }),
    configuredProviderAccounts(),
    assignedInternationalCarriers(userId),
    db.execute(sql`SELECT r.courier_id FROM wowshipping_international_plan_couriers r
      JOIN couriers c ON c.id=r.courier_id LEFT JOIN wow_purchase_cards pc ON pc.courier_id=r.courier_id JOIN plans p ON p.slug=r.plan_slug WHERE (c.service_provider<>'m5c' OR pc.revision IS NOT NULL) AND r.plan_slug=${plan} AND p.is_active=true AND r.markup_percent IS NOT NULL`),
    db.execute(sql`SELECT DISTINCT r.courier_id FROM b2b_zone_rates r
      JOIN b2b_zones o ON o.id=r.origin_zone_id JOIN b2b_zones d ON d.id=r.destination_zone_id
      WHERE r.plan=${plan} AND r.is_active=true AND r.rate_per_kg>0 AND o.is_active=true AND d.is_active=true
      AND (r.effective_from IS NULL OR r.effective_from<=now()) AND (r.effective_to IS NULL OR r.effective_to>=now())`),
  ]);
  return sellerCourierCatalogue(catalogue.couriers,
    new Set(accounts.filter(a => a.saved && a.isActive).map(a => a.id)), assigned, {
      b2c: new Set(b2cIds),
      b2b: new Set(b2b.rows.map(r => String(r.courier_id))),
      international: new Set(international.rows.map(r => String(r.courier_id))),
    }, new Set(liveB2cIds));
}
