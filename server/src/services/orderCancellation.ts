import { and, eq, inArray } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, trackingEvents } from "../db/schema.js";
import { refundCancellationFreightOnce } from "./wallet.js";
import { dispatchWebhookEvent } from "./webhook.js";
import { createProvider, resolveAccountForOrder } from "./providers/index.js";
import { AppError } from "../utils/AppError.js";
import { sellerCourierName } from "../utils/sellerFacing.js";
import { preserveOriginalRateInMetadata, zeroCancelledRateSnapshot } from "../utils/rateSnapshot.js";
import logger from "../config/logger.js";
import { notifyAsync } from "./notificationService.js";
import { notifyStoreOfShipmentAsync } from "./stores/tracking.js";
import { mergeOrderMetadata } from "../utils/orderMetadata.js";

const TAG = "[OrderCancellation]";

type OrderRow = typeof orders.$inferSelect;
type OrderStatus = OrderRow["status"];

const CANCELLABLE_STATUSES: OrderStatus[] = [
  "created",
  "processing",
  "booked",
  "pickup_initiated",
];

export class CancellationError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "CancellationError";
  }
}

/**
 * Cancel an order:
 * 1. Validate status is cancellable
 * 2. Atomically claim the order (guards against double-cancel / double-refund)
 * 3. Call courier cancel API (if supported)
 * 4. Refund freight to wallet
 * 5. Log tracking event + dispatch webhook
 */
export async function cancelOrder(
  orderId: string,
  userId: string,
  reason?: string,
): Promise<OrderRow> {
  const existing = await db.query.orders.findFirst({
    where: and(eq(orders.id, orderId), eq(orders.userId, userId)),
  });
  if (!existing) throw new CancellationError(404, "Order not found");

  if (existing.status === "cancelled") {
    throw new CancellationError(400, "This order is already cancelled");
  }

  if (!CANCELLABLE_STATUSES.includes(existing.status as OrderStatus)) {
    throw new CancellationError(
      400,
      `Cannot cancel order in "${existing.status}" status. Cancellable statuses: ${CANCELLABLE_STATUSES.join(", ")}`,
    );
  }

  // Confirm the carrier accepted a booked-shipment cancellation before we
  // mutate local state or refund the seller. A missing/unsupported carrier API
  // must never be reported as a successful cancellation.
  if (existing.awb) {
    const account = await resolveAccountForOrder(existing);
    const provider = account ? createProvider(account, existing.orderType === "b2b" ? "B2B" : "B2C") : null;
    if (!provider) {
      throw new CancellationError(409, "The courier cancellation service is unavailable for this shipment. Contact support before retrying.");
    }
    const result = await provider.cancelOrder(existing.awb);
    if (!result.success) {
      logger.warn(`${TAG} Courier cancellation rejected for AWB=${existing.awb} (${account?.name ?? "provider account"}): ${result.error ?? "no reason returned"}`);
      throw new CancellationError(502, result.error || "The courier could not cancel this shipment. The order and wallet were not changed.");
    }
  }

  // ── Atomically claim the cancellation ──
  // This UPDATE only matches while the order is still in a cancellable status.
  // If the user clicks "Cancel" several times in quick succession, the first
  // request flips the status to "cancelled" and every subsequent request matches
  // zero rows here and bails out *before* any refund is issued. Without this,
  // concurrent requests would each pass the status check above and each credit a
  // freight refund. The refund + side effects below run only for the winner.
  const cancelledAt = new Date();
  const rateSnapshot = (existing.rateSnapshot as { totalCharge?: number } | null) ?? null;
  const refundAmount = rateSnapshot?.totalCharge ?? 0;
  const [order] = await db
    .update(orders)
    .set({
      status: "cancelled",
      cancelledAt,
      rateSnapshot: zeroCancelledRateSnapshot(existing.rateSnapshot),
      metadata: mergeOrderMetadata(preserveOriginalRateInMetadata(existing.metadata, existing.rateSnapshot)),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(orders.id, existing.id),
        eq(orders.userId, userId),
        inArray(orders.status, CANCELLABLE_STATUSES),
      ),
    )
    .returning();

  if (!order) {
    // Lost the race — another request already cancelled this order.
    throw new CancellationError(409, "This order is already being cancelled");
  }

  // Refund freight to wallet — once per order, even if the courier later
  // reports the same cancellation over a webhook.
  await refundCancellationFreightOnce({
    userId,
    orderId: order.id,
    amount: refundAmount,
    meta: {
      awb: order.awb,
      orderId: order.orderId,
      courier_name: (await sellerCourierName(order.courierId, order.serviceProvider)) ?? "",
      refund_amount: refundAmount,
      cancel_reason: reason,
      source: "seller",
    },
  });

  // Log tracking event
  await db.insert(trackingEvents).values({
    orderId: order.id,
    userId: order.userId,
    awb: order.awb,
    statusCode: "cancelled",
    statusText: "Order Cancelled",
    remarks: reason || "Cancelled by user",
    source: "system",
    // Stamped explicitly so this event sorts against courier scans by the
    // same clock — the timeline orders on event_timestamp first.
    eventTimestamp: new Date(),
  });

  // Dispatch outgoing webhook — courier_partner is the seller's courier
  // (couriers.name), never the aggregator account we booked through.
  await dispatchWebhookEvent(userId, "order.cancelled", {
    order_id: order.orderId,
    shipment_id: order.id,
    awb: order.awb,
    status: "cancelled",
    previous_status: order.status,
    order_type: order.orderType,
    payment_type: order.paymentMode,
    order_amount: Number(order.declaredValue ?? 0),
    cod_amount: Number(order.codAmount ?? 0),
    weight_grams: Number(order.weight ?? 0) * 1000,
    service_provider: order.serviceProvider,
    courier_id: order.courierId,
    courier_name: (await sellerCourierName(order.courierId)) ?? "",
    destination: order.deliveryAddress,
    cancelled_at: cancelledAt.toISOString(),
    reason,
    event_timestamp: cancelledAt.toISOString(),
    created_at: order.createdAt.toISOString(),
  });

  notifyAsync({
    userId,
    event: "order.cancelled",
    data: {
      orderId: order.orderId,
      orderObjectId: order.id,
      awb: order.awb,
      reason: reason ?? "Cancelled by user",
    },
  });

  // Tell the storefront this order came from, if any. Never cancels the
  // merchant's order for them — the adapter decides what "cancelled" means.
  notifyStoreOfShipmentAsync(order, "cancelled");

  logger.info(`${TAG} Order ${order.orderId} (AWB=${order.awb}) cancelled`);
  return order;
}
