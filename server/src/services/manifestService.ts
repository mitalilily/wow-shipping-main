import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, pickupAddresses, trackingEvents } from "../db/schema.js";
import { getOrderLabel, getOrderInvoice, generateManifest as generateManifestPdf } from "./documents/index.js";
import { dispatchWebhookEvent } from "./webhook.js";
import { notifyAsync } from "./notificationService.js";
import { createProvider, resolveAccountForOrder } from "./providers/index.js";
import { AppError } from "../utils/AppError.js";
import { courierRejectionMessage, sellerCourierName } from "../utils/sellerFacing.js";
import logger from "../config/logger.js";

const TAG = "[ManifestService]";

type OrderRow = typeof orders.$inferSelect;

export class ManifestError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "ManifestError";
  }
}

export interface ManifestResult {
  manifestUrl?: string;
  ordersProcessed: number;
  errors: Array<{ awb: string; error: string }>;
}

/**
 * Statuses a manifest may act on.
 *
 * Mirrors `canManifest()` on the client, plus `pickup_initiated` so a seller can
 * re-run a manifest whose PDF or document generation failed (the
 * `pickupRequestedAt` stamp keeps the courier pickup itself from being raised
 * twice). Everything else — drafts without an AWB, cancelled, and anything
 * already in transit or terminal — is rejected per order rather than silently
 * dragged back to `pickup_initiated`.
 */
const MANIFESTABLE_STATUSES = ["created", "processing", "booked", "pickup_initiated"];

function providerScheduledPickupAt(metadata: Record<string, unknown>): string | null {
  const seen = new Set<object>();
  const visit = (value: unknown): string | null => {
    if (!value || typeof value !== "object" || seen.has(value as object)) return null;
    seen.add(value as object);
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key === "pickup_scheduled_date" && child) return String(child);
      const nested = visit(child);
      if (nested) return nested;
    }
    return null;
  };
  return visit(metadata.providerRawResponse);
}

/**
 * Generate manifest for a list of orders.
 * This is THE key action after order creation — it does:
 * 1. Generate label (if missing)
 * 2. Generate invoice (if missing)
 * 3. Request pickup via courier API (if supported + not already requested)
 * 4. Update status → pickup_initiated (non-manual only)
 * 5. Generate manifest PDF
 */
export async function manifestOrders(
  orderIds: string[],
  userId: string,
  schedule?: { pickupDate: string; pickupTime: string },
): Promise<ManifestResult> {
  // Exactly the orders the seller selected — de-duplicated (a double-click or a
  // stale selection can repeat an id) and scoped to their own account. Nothing
  // else is ever touched: no "same courier", no "same pickup address", no
  // "everything ready at this location" widening.
  const requestedIds = [...new Set(orderIds)];
  if (requestedIds.length === 0) {
    throw new ManifestError(400, "No order IDs provided");
  }

  const rows = await db
    .select()
    .from(orders)
    .where(and(inArray(orders.id, requestedIds), eq(orders.userId, userId)));

  if (rows.length === 0) {
    throw new ManifestError(404, "No orders found");
  }

  const errors: Array<{ awb: string; error: string }> = [];
  // Keyed by order id, not AWB: AWBs are blank on manual/draft-ish rows, so an
  // AWB-keyed lookup let one failure mark every other blank-AWB order failed
  // (and vice versa) when picking what goes on the manifest PDF.
  const succeededIds: string[] = [];

  for (const order of rows) {
    try {
      await processOrderForManifest(order, schedule);
      succeededIds.push(order.id);
    } catch (err) {
      errors.push({
        awb: order.awb ?? "",
        error: (err as Error).message,
      });
      logger.error(`${TAG} Failed to manifest AWB=${order.awb}: ${(err as Error).message}`);
    }
  }

  const processedCount = succeededIds.length;

  // If every order failed, surface it as a real error response rather than a
  // 200 with ordersProcessed=0 — otherwise the client renders a success toast
  // for a manifest that never happened. Partial success (some processed, some
  // failed) still returns 200 below so the caller can show a per-order summary.
  if (processedCount === 0 && errors.length > 0) {
    throw new ManifestError(502, errors[0].error || "Manifest failed for all orders");
  }

  // Generate manifest PDF for all successfully processed orders
  let manifestUrl: string | undefined;
  try {
    if (succeededIds.length > 0) {
      // persist: this IS the manifest action — the stored key is what marks
      // these orders as manifested. A plain re-download must not do that.
      await generateManifestPdf(succeededIds, userId, { persist: true });
      // manifestResult returns { buffer, contentType } — the URL is set inside the function
      manifestUrl = `manifest-${Date.now()}`;
    }
  } catch (err) {
    logger.error(`${TAG} Failed to generate manifest PDF: ${(err as Error).message}`);
  }

  return { manifestUrl, ordersProcessed: processedCount, errors };
}

/**
 * Process a single order for manifest:
 * 1. Generate label if missing
 * 2. Generate invoice if missing
 * 3. Request pickup if supported and not yet requested
 * 4. Update status
 */
async function processOrderForManifest(order: OrderRow, schedule?: { pickupDate: string; pickupTime: string }): Promise<void> {
  const awb = order.awb ?? "";

  // Refuse anything the seller could not have meant to manifest — a cancelled
  // order, a shipment already moving, or a draft with no AWB. Without this the
  // action would happily drag such an order back to `pickup_initiated`.
  if (!MANIFESTABLE_STATUSES.includes(order.status ?? "")) {
    throw new ManifestError(
      400,
      order.status === "cancelled"
        ? "This order is cancelled and cannot be manifested"
        : `This order is already "${order.status}" and cannot be manifested`,
    );
  }
  if (!awb) {
    throw new ManifestError(400, "This order has no AWB yet — ship it before manifesting");
  }
  const isTemporaryAwb = awb.startsWith("TEMP-") || awb.startsWith("SHIP-") || awb.startsWith("MAN");

  if (!order.labelUrl && !isTemporaryAwb) {
    try {
      await getOrderLabel(order);
      logger.info(`${TAG} Label generated for AWB=${awb}`);
    } catch (err) {
      logger.warn(`${TAG} Label generation failed for AWB=${awb}: ${(err as Error).message}`);
    }
  }

  const metadata = (order.metadata as Record<string, unknown> | null) ?? {};
  const invoiceUrl = metadata.invoiceUrl as string | undefined;
  if (!invoiceUrl) {
    try {
      await getOrderInvoice(order);
      logger.info(`${TAG} Invoice generated for AWB=${awb}`);
    } catch (err) {
      logger.warn(`${TAG} Invoice generation failed for AWB=${awb}: ${(err as Error).message}`);
    }
  }

  const pickupRequestedAt = metadata.pickupRequestedAt as string | undefined;
  const scheduledPickupAt = providerScheduledPickupAt(metadata);
  if (!pickupRequestedAt && !scheduledPickupAt) {
    const account = await resolveAccountForOrder(order);
    const provider = account ? createProvider(account) : null;
    if (provider) {
      // Delhivery (and other portal-registered couriers) raise pickups against the
      // *registered warehouse name*, which we register as the pickup address nickname
      // (see pickupAddress.ts → registerPickupAddress). Without it DelhiveryProvider
      // rejects the pickup with "Missing pickup_location" and every manifest fails.
      let pickupLocation: string | undefined;
      if (order.pickupAddressId) {
        const pickup = await db.query.pickupAddresses.findFirst({
          where: eq(pickupAddresses.id, order.pickupAddressId),
          columns: { nickname: true },
        });
        pickupLocation = pickup?.nickname ?? undefined;
      }

      // Shiprocket schedules pickups by shipment_id (persisted at booking under
      // metadata.providerShipmentId). Deliberately NOT falling back to
      // providerOrderId — that is Shiprocket's order_id, a different identifier;
      // sending it would schedule against the wrong shipment. Orders booked
      // before we started saving shipment_id will fail loudly in requestPickup.
      const shipmentId = metadata.providerShipmentId as string | undefined;

      const result = await provider.requestPickup(awb, {
        pickupDate: schedule?.pickupDate ?? (metadata.preferredPickupDate as string) ?? "",
        pickupTime: schedule?.pickupTime ?? (metadata.preferredPickupTime as string) ?? "",
        pickupLocation,
        shipmentId,
      });
      if (!result.success) {
        // Abort the manifest for this order — do NOT advance to pickup_initiated
        // when the courier rejected the pickup. Otherwise our DB shows "manifested"
        // while the courier portal still has the shipment in "ready to ship".
        // The outer loop records this as an error and leaves the order in its
        // previous status so the user can retry.
        // Seller-facing: name the courier the seller booked, not the
        // aggregator account, and never repeat its raw error unsanitised.
        logger.warn(
          `${TAG} Pickup rejected by ${order.serviceProvider} for AWB=${awb}: ${result.error ?? "Unknown error"}`,
        );
        throw new ManifestError(
          502,
          await courierRejectionMessage("the pickup request", result.error, {
            courierId: order.courierId,
          }),
        );
      }
    }
  }

  // Status-conditional: the courier round-trip above takes seconds, and a
  // cancel (or a real courier scan) can land inside that window. Re-asserting
  // the manifestable set here means we advance the order we read, not whatever
  // it has since become.
  const advanced = await db
    .update(orders)
    .set({
      status: "pickup_initiated",
      manifestUrl: `manifested-${Date.now()}`,
      metadata: sql`COALESCE(${orders.metadata}, '{}'::jsonb) || ${JSON.stringify({
        pickupRequestedAt: pickupRequestedAt ?? new Date().toISOString(),
        ...(scheduledPickupAt ? { pickupScheduledAt: scheduledPickupAt } : {}),
      })}::jsonb`,
      updatedAt: new Date(),
    })
    .where(and(eq(orders.id, order.id), inArray(orders.status, MANIFESTABLE_STATUSES)))
    .returning({ id: orders.id });

  if (advanced.length === 0) {
    // Someone else moved this order while we were talking to the courier.
    // Report it instead of firing a pickup notification for a status we did
    // not actually set.
    throw new ManifestError(409, "This order changed status while it was being manifested — refresh and retry");
  }

  await db.insert(trackingEvents).values({
    orderId: order.id,
    userId: order.userId,
    awb: order.awb,
    statusCode: "pickup_initiated",
    statusText: "Manifest Generated - Pickup Initiated",
    source: "system",
    // Stamped explicitly so this event sorts against courier scans by the
    // same clock — the timeline orders on event_timestamp first.
    eventTimestamp: new Date(),
  });

  // The seller's courier, not the aggregator slug we booked through.
  const courierName = (await sellerCourierName(order.courierId)) ?? "";

  await dispatchWebhookEvent(order.userId, "order.pickup_initiated", {
    order_id: order.orderId,
    shipment_id: order.id,
    awb: order.awb,
    status: "pickup_initiated",
    previous_status: order.status,
    order_type: order.orderType,
    payment_type: order.paymentMode,
    order_amount: Number(order.declaredValue ?? 0),
    cod_amount: Number(order.codAmount ?? 0),
    weight_grams: Number(order.weight ?? 0) * 1000,
    service_provider: order.serviceProvider,
    courier_id: order.courierId,
    courier_name: courierName,
    destination: order.deliveryAddress,
    label_url: order.labelUrl,
    event_timestamp: new Date().toISOString(),
    manifested_at: new Date().toISOString(),
    created_at: order.createdAt.toISOString(),
  });

  notifyAsync({
    userId: order.userId,
    event: "order.pickup_initiated",
    data: {
      orderId: order.orderId,
      orderObjectId: order.id,
      awb: order.awb,
      courier: courierName,
      previousStatus: "booked",
      newStatus: "pickup_initiated",
      eventTimestamp: new Date().toISOString(),
    },
  });
}
