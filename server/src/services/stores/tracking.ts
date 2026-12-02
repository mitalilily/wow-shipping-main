import { eq } from "drizzle-orm";

import { db } from "../../config/db.js";
import { storeOrders } from "../../db/schema.js";
import { brand } from "../../config/brand.js";
import logger from "../../config/logger.js";
import { sellerCourierName } from "../../utils/sellerFacing.js";
import { parseCourierTimestamp } from "../../utils/courierTime.js";
import { adapterFor, getIntegrationById } from "./integration.js";
import type { TrackingUpdate } from "./types.js";

const TAG = "[StoreTracking]";

/**
 * Shipment → store write-back (Phase 11).
 *
 * The core order/shipment services call `notifyStoreOfShipment(order, status)`
 * and nothing else: no platform check, no adapter import, no knowledge that
 * Shopify has fulfillments and WooCommerce has order meta. If an order didn't
 * come from a store, this returns immediately.
 */

/** Minimal shape of an order row this module needs. */
export interface ShipmentOrderLike {
  id: string;
  awb: string | null;
  status: string;
  courierId: string | null;
  serviceProvider: string | null;
}

/** Buyer-facing tracking page for an AWB. */
export function buyerTrackingUrl(awb: string): string {
  return `${brand.appUrl.replace(/\/+$/, "")}/track?awb=${encodeURIComponent(awb)}`;
}

/**
 * Statuses worth telling the store about. Everything in between is visible on
 * our tracking page, and re-writing a fulfillment on every scan just spams the
 * merchant's timeline (and the buyer's inbox on Shopify).
 */
const PUSHABLE_STATUSES = new Set([
  "booked",
  "pickup_initiated",
  "shipped",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "ndr",
  "rto_initiated",
  "rto_in_transit",
  "rto_delivered",
  "lost",
  "cancelled",
]);

export interface StoreTrackingContext {
  eventTimestamp?: string | number | Date;
  message?: string;
  location?: string;
  notifyCustomer?: boolean;
}

function asDate(value: StoreTrackingContext["eventTimestamp"]): Date | undefined {
  return parseCourierTimestamp(value) ?? undefined;
}

export async function notifyStoreOfShipment(
  order: ShipmentOrderLike,
  status: string,
  context: StoreTrackingContext = {},
): Promise<void> {
  if (!PUSHABLE_STATUSES.has(status)) return;

  const links = await db.query.storeOrders.findMany({
    where: eq(storeOrders.orderId, order.id),
  });
  if (links.length === 0) return; // Not a storefront order — nothing to do.

  // Each real internal status transition reaches the storefront. The webhook
  // processor only calls this when the order changes status, so later progress
  // such as in_transit or delivered must not be blocked by the booked AWB push.
  if (!order.awb && status !== "cancelled") return;

  // Seller/buyer-facing name only: couriers.name, never the aggregator slug.
  const courierName = (await sellerCourierName(order.courierId)) ?? "Courier";

  const update: TrackingUpdate = {
    trackingNumber: order.awb ?? "",
    trackingCompany: courierName,
    trackingUrl: order.awb ? buyerTrackingUrl(order.awb) : undefined,
    status,
    shippedAt: new Date(),
    eventTimestamp: asDate(context.eventTimestamp),
    eventMessage: context.message,
    eventLocation: context.location,
    notifyCustomer: context.notifyCustomer,
  };

  for (const link of links) {
    const integration = await getIntegrationById(link.integrationId);
    if (!integration || integration.status === "disconnected") {
      logger.info(`${TAG} Skipping push for order ${order.id} link ${link.id} — store not connected`);
      continue;
    }

    try {
      await adapterFor(integration).updateTracking(link.externalOrderId, update);
      await db
        .update(storeOrders)
        .set({
          trackingPushedAt: status === "cancelled" ? link.trackingPushedAt : new Date(),
          trackingPushError: null,
          updatedAt: new Date(),
        })
        .where(eq(storeOrders.id, link.id));
      logger.info(
        `${TAG} Pushed ${status} (AWB ${order.awb}) to ${integration.platform} order ${link.externalOrderId}`,
      );
    } catch (err) {
      const message = (err as Error).message ?? "Tracking push failed";
      await db
        .update(storeOrders)
        .set({ trackingPushError: message.slice(0, 500), updatedAt: new Date() })
        .where(eq(storeOrders.id, link.id));
      logger.warn(
        `${TAG} Failed to push ${status} for order ${order.id} to ${integration.platform} — ${message}`,
      );
    }
  }
}

/**
 * Fire-and-forget wrapper for the booking/tracking hot paths — a store being
 * slow or offline must never fail or delay a courier booking.
 */
export function notifyStoreOfShipmentAsync(
  order: ShipmentOrderLike,
  status: string,
  context: StoreTrackingContext = {},
): void {
  void notifyStoreOfShipment(order, status, context).catch((err) => {
    logger.warn(`${TAG} Unhandled push error for order ${order.id} — ${(err as Error).message}`);
  });
}

/** Retry pushes that failed (cron). Bounded so one bad store can't hog a run. */
export async function retryFailedTrackingPushes(limit = 25): Promise<number> {
  const pending = await db.query.storeOrders.findMany({
    where: (t, { and, isNotNull }) =>
      and(isNotNull(t.trackingPushError), isNotNull(t.orderId)),
    limit,
  });

  let done = 0;
  for (const link of pending) {
    const order = await db.query.orders.findFirst({
      where: (t, { eq: e }) => e(t.id, link.orderId!),
      columns: { id: true, awb: true, status: true, courierId: true, serviceProvider: true },
    });
    if (!order?.awb) continue;
    await notifyStoreOfShipment(order as ShipmentOrderLike, order.status);
    done++;
  }
  return done;
}
