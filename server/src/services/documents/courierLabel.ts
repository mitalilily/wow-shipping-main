import { eq } from "drizzle-orm";
import { db } from "../../config/db.js";
import { courierBrands, couriers, orders } from "../../db/schema.js";
import { createProvider, resolveAccountForOrder } from "../providers/index.js";
import logger from "../../config/logger.js";

/**
 * Courier BRANDS whose label we must not draw ourselves (matched on
 * `courier_brands.slug`).
 *
 * Amazon Shipping sorts on a routing block — delivery station, sector, sort
 * zone and the four routing cells — that only Amazon's own sortation assigns.
 * Those values are never sent back to us, so a label we render carries empty
 * boxes and gets mis-sorted or refused at the hub. For these brands the
 * carrier's own PDF is the only printable label, and not having it is an error
 * rather than an invitation to print ours.
 *
 * Add a brand here, never in the label generator.
 */
const COURIER_LABEL_ONLY_BRAND_SLUGS = new Set(["amazon"]);

/**
 * Name fragments used only when a courier has NOT been mapped to a brand yet
 * (or the order was booked manually, with no courier row at all). A courier an
 * admin has explicitly mapped is judged on its brand alone — a deliberate
 * mapping must never be second-guessed by string matching.
 */
const COURIER_LABEL_ONLY_NAME_PATTERNS = ["amazon"];

const TAG = "[CourierLabel]";

type OrderRow = typeof orders.$inferSelect;

function matchesLabelOnlyName(name: string): boolean {
  const value = name.trim().toLowerCase();
  return !!value && COURIER_LABEL_ONLY_NAME_PATTERNS.some((p) => value.includes(p));
}

/**
 * Does this order have to print the carrier's own label?
 *
 * Decided on the real courier (`couriers.brand_id` → `courier_brands.slug`),
 * falling back to the courier's service name, and finally to the order's
 * `serviceProvider` — which for an aggregator-booked order names the
 * aggregator, so it only ever matches a hand-typed manual courier.
 */
export async function requiresCourierLabel(order: OrderRow): Promise<boolean> {
  if (order.serviceProvider === "shipmozo") return true;
  if (order.orderType?.toUpperCase() === "B2B" && order.serviceProvider === "shiprocket") return true;
  if (order.courierId) {
    const [courier] = await db
      .select({ name: couriers.name, brandSlug: courierBrands.slug })
      .from(couriers)
      .leftJoin(courierBrands, eq(couriers.brandId, courierBrands.id))
      .where(eq(couriers.id, order.courierId))
      .limit(1);

    if (courier?.brandSlug) return COURIER_LABEL_ONLY_BRAND_SLUGS.has(courier.brandSlug);
    if (courier?.name) return matchesLabelOnlyName(courier.name);
  }

  return matchesLabelOnlyName(order.serviceProvider ?? "");
}

/**
 * Fetch the carrier's own label PDF for a booked order.
 *
 * A URL captured at booking (`metadata.providerLabelUrl`) is the fast path;
 * otherwise the provider re-issues the label from the shipment id it stored at
 * booking (`metadata.providerShipmentId`). Any failure returns null — callers
 * must surface that rather than substituting a house label, which is the whole
 * reason this module exists.
 */
export async function fetchCourierLabel(order: OrderRow): Promise<Buffer | null> {
  if (!order.awb) return null;

  const metadata = (order.metadata as Record<string, unknown> | null) ?? {};
  const labelUrl = typeof metadata.providerLabelUrl === "string" ? metadata.providerLabelUrl : null;
  const shipmentId =
    typeof metadata.providerShipmentId === "string"
      ? metadata.providerShipmentId
      : typeof metadata.providerOrderId === "string"
        ? metadata.providerOrderId
        : null;

  const account = await resolveAccountForOrder(order);
  if (!account) {
    logger.warn(
      `${TAG} No provider account for order ${order.orderId} (AWB=${order.awb}) — cannot fetch the carrier label`,
    );
    return null;
  }

  try {
    const provider = createProvider(account, order.orderType?.toUpperCase() === "B2B" ? "B2B" : "B2C");
    if (!provider) {
      logger.warn(
        `${TAG} No integration class for "${account.slug}" — cannot fetch the carrier label for AWB=${order.awb}`,
      );
      return null;
    }
    const buffer = await provider.fetchLabelPdf(order.awb, { shipmentId, labelUrl });
    if (!buffer) {
      logger.warn(`${TAG} ${account.name} returned no label for AWB=${order.awb}`);
      return null;
    }
    return buffer;
  } catch (err) {
    logger.error(`${TAG} Fetching the carrier label for AWB=${order.awb} failed — ${(err as Error).message}`);
    return null;
  }
}

/**
 * What a seller is told when the carrier's own label can't be produced. Names
 * no aggregator — the seller panel is white-labelled.
 */
export function courierLabelUnavailableMessage(order: OrderRow): string {
  return `This shipment ships with a carrier that issues its own label, and we could not retrieve it (AWB ${order.awb}). Printing a substitute label would get the parcel mis-sorted. Please retry in a few minutes — if it keeps failing, contact support.`;
}
