import { and, eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, trackingEvents, ndrEvents, rtoEvents, wallets } from "../db/schema.js";
import { createWalletTransaction, TransactionType, refundCancellationFreightOnce } from "./wallet.js";
import { dispatchWebhookEvent } from "./webhook.js";
import { notifyAsync } from "./notificationService.js";
import {
  resolveOrderStatus,
  statusToWebhookEvent,
  isPickupSchedulingScan,
} from "../config/courierStatusMap.js";
import { createCodRemittance, holdCodRemittanceForDeliveryCorrection } from "./codRemittance.js";
import { getCourierNameMap } from "./courier.js";
import { sellerCourierName } from "../utils/sellerFacing.js";
import { notifyStoreOfShipmentAsync } from "./stores/tracking.js";
import { parseCourierTimestamp } from "../utils/courierTime.js";
import { preserveOriginalRateInMetadata, zeroCancelledRateSnapshot } from "../utils/rateSnapshot.js";
import logger from "../config/logger.js";
import { mergeOrderMetadata } from "../utils/orderMetadata.js";
import { courierExceptionFor, isCourierException, storedCourierException } from "../utils/courierException.js";

const TAG = "[WebhookProcessor]";

type OrderRow = typeof orders.$inferSelect;
// Internal status union — mirrors the old OrderStatus type.
type OrderStatus = string;
const TERMINAL_STATUSES = new Set(["delivered", "cancelled", "rto_delivered", "lost"]);
const DELIVERY_CORRECTION_STATUSES = new Set(["ndr", "rto_initiated", "rto_in_transit", "rto_delivered", "lost"]);
type ProcessingResult = { processed: boolean; orderId?: string; newStatus?: string };
const shiprocketUpdates = new Map<string, Promise<ProcessingResult>>();

// ── Normalized webhook payload ──

export interface NormalizedWebhookPayload {
  awb: string;
  provider: string;
  courierStatus: string;
  courierStatusCode?: string;
  remark?: string;
  location?: string;
  eventTimestamp?: string | number;
  chargedWeight?: number;
  rawPayload: Record<string, unknown>;
}

// ── Helpers for jsonb-stored fields ──

function readRate(o: OrderRow): { freightCharge: number; rto: number; totalCharge: number } {
  const r = (o.rateSnapshot ?? {}) as Record<string, number | undefined>;
  return {
    freightCharge: Number(r.freightCharge ?? 0),
    rto: Number(r.rto ?? 0),
    totalCharge: Number(r.totalCharge ?? 0),
  };
}

function readMetaFlag(o: OrderRow, key: string): unknown {
  const m = (o.metadata ?? {}) as Record<string, unknown>;
  return m[key];
}

// ── Main processor ──

export async function processWebhookEvent(
  payload: NormalizedWebhookPayload,
  source: "webhook" | "polling" = "webhook",
): Promise<ProcessingResult> {
  if (payload.provider !== "shiprocket") return processWebhookEventSerial(payload, source);
  // The poller and webhook handler can receive the same AWB concurrently. Read
  // the row only when this AWB's previous update has finished; otherwise both
  // could pass the duplicate check using the same old status snapshot.
  const previous = shiprocketUpdates.get(payload.awb) ?? Promise.resolve();
  const pending = previous.catch(() => undefined).then(() => processWebhookEventSerial(payload, source));
  shiprocketUpdates.set(payload.awb, pending);
  try {
    return await pending;
  } finally {
    if (shiprocketUpdates.get(payload.awb) === pending) shiprocketUpdates.delete(payload.awb);
  }
}

async function processWebhookEventSerial(
  payload: NormalizedWebhookPayload,
  source: "webhook" | "polling",
): Promise<ProcessingResult> {
  const { awb, provider, courierStatus, courierStatusCode, remark, location, eventTimestamp, rawPayload } = payload;

  const startMs = Date.now();

  // 1. Find order
  const order = await db.query.orders.findFirst({ where: eq(orders.awb, awb) });
  if (!order) {
    logger.warn(`${TAG} Order not found for AWB=${awb} provider=${provider} courierStatus="${courierStatus}" — stale webhook?`, {
      awb, provider, courierStatus, source,
    });
    return { processed: false };
  }

  const orderId = order.id;
  const logCtx = { awb, orderId: order.orderId, provider, courierStatus, courierStatusCode, source };
  const scanAt = parseCourierTimestamp(eventTimestamp);

  // 2. Resolve status
  let resolvedStatus = resolveOrderStatus(order.serviceProvider ?? "", courierStatus, remark || "", courierStatusCode);
  if (!resolvedStatus) {
    const exception = courierExceptionFor(provider, courierStatus, remark, location, eventTimestamp, rawPayload);
    if (exception && !TERMINAL_STATUSES.has(order.status)) {
      const evidence = readMetaFlag(order, "statusDateEvidence") as Record<string, { at?: string; source?: string }> | undefined;
      const lastAt = Math.max(0, parseCourierTimestamp(readMetaFlag(order, "courierStatusScanAt"))?.getTime() ?? 0,
        ...Object.values(evidence ?? {}).filter(e => e?.source === "courier").map(e => parseCourierTimestamp(e.at)?.getTime() ?? 0));
      if (!scanAt || scanAt.getTime() >= lastAt) {
        await db.update(orders).set({ courierStatus: exception.statusText.slice(0, 64),
          metadata: mergeOrderMetadata({ courierException: exception, ...(scanAt ? { courierStatusScanAt: scanAt.toISOString() } : {}) }),
          updatedAt: new Date() }).where(eq(orders.id, order.id));
      }
      await logTrackingEvent(order, courierStatus, courierStatusCode, remark, location, eventTimestamp, rawPayload, source, "courier_exception");
      return { processed: true, orderId, newStatus: order.status };
    }
    logger.info(`${TAG} Unmapped courier status — logging event only`, {
      ...logCtx, remark: remark?.slice(0, 200), location,
    });
    await logTrackingEvent(order, courierStatus, courierStatusCode, remark, location, eventTimestamp, rawPayload, source);
    return { processed: true, orderId };
  }

  // A delayed Shiprocket callback must not rewind the last applied courier
  // state. Compare actual scan times, not status ranks (NDR/OFD reattempts and
  // return legs legitimately move between different states).
  if (provider === "shiprocket") {
    const evidence = readMetaFlag(order, "statusDateEvidence") as Record<string, { at?: string; source?: string }> | undefined;
    const [recorded] = await db.select({ at: sql<Date | string | null>`max(${trackingEvents.eventTimestamp})` })
      .from(trackingEvents).where(and(eq(trackingEvents.orderId, order.id), eq(trackingEvents.statusCode, order.status)));
    const latestAppliedAt = Math.max(0,
      parseCourierTimestamp(readMetaFlag(order, "courierStatusScanAt") as string | undefined)?.getTime() ?? 0,
      parseCourierTimestamp(recorded?.at)?.getTime() ?? 0,
      ...Object.values(evidence ?? {}).filter((entry) => entry?.source === "courier")
        .map((entry) => parseCourierTimestamp(entry?.at)?.getTime() ?? 0));
    if (scanAt && scanAt.getTime() < latestAppliedAt) {
      await logTrackingEvent(order, courierStatus, courierStatusCode, remark, location, eventTimestamp, rawPayload, source, resolvedStatus);
      logger.info(`${TAG} Historical Shiprocket scan retained without replaying status for AWB=${awb}`, logCtx);
      return { processed: true, orderId, newStatus: order.status };
    }
  }

  // Once a shipment has entered the return leg, a bare/ambiguous OFD scan must
  // never move it back into the forward OFD bucket. Some courier APIs reuse
  // the same "Out for Delivery" text for the return-to-seller leg and omit the
  // return marker from later scans.
  if (
    ["rto_initiated", "rto_in_transit", "rto_delivered"].includes(order.status) &&
    resolvedStatus === "out_for_delivery"
  ) {
    logger.warn(`${TAG} Preserving RTO leg for ambiguous OFD scan on AWB=${awb}`, {
      ...logCtx,
      previousStatus: order.status,
      forcedStatus: "rto_in_transit",
    });
    resolvedStatus = "rto_in_transit";
  }

  // 3. Duplicate check — skip if already in this status (prevent double processing)
  if (order.status === resolvedStatus) {
    if (provider === "shiprocket" && (scanAt || storedCourierException(order.metadata))) {
      // Advance only the stale-callback watermark. Do not redate the original
      // status transition used by dated tabs or send another notification.
      await db.update(orders).set({ courierStatus: courierStatus.slice(0, 64),
        metadata: mergeOrderMetadata({ courierException: null, ...(scanAt ? { courierStatusScanAt: scanAt.toISOString() } : {}) }) })
        .where(and(eq(orders.id, order.id), scanAt ? sql`coalesce(${orders.metadata}->>'courierStatusScanAt','') <= ${scanAt.toISOString()}` : undefined));
    }
    logger.info(`${TAG} Duplicate — AWB=${awb} already "${resolvedStatus}", event logged`, logCtx);
    await logTrackingEvent(order, courierStatus, courierStatusCode, remark, location, eventTimestamp, rawPayload, source, resolvedStatus);
    return { processed: true, orderId, newStatus: resolvedStatus };
  }

  // 3b. Cancelled is terminal. Late courier chatter (a pickup/in-transit scan
  //     queued before the cancel reached them) must not reopen the order —
  //     otherwise it shows as cancellable again and a second cancel is possible.
  if (order.status === "cancelled") {
    logger.info(`${TAG} Ignoring "${resolvedStatus}" for cancelled AWB=${awb} — event logged only`, logCtx);
    await logTrackingEvent(order, courierStatus, courierStatusCode, remark, location, eventTimestamp, rawPayload, source, order.status);
    return { processed: true, orderId, newStatus: order.status };
  }

  const correctionAt = parseCourierTimestamp(eventTimestamp);
  const isDeliveryCorrection =
    order.status === "delivered" &&
    DELIVERY_CORRECTION_STATUSES.has(resolvedStatus) &&
    Boolean(correctionAt && (!order.deliveredAt || correctionAt > order.deliveredAt));

  if (TERMINAL_STATUSES.has(order.status) && order.status !== resolvedStatus && !isDeliveryCorrection) {
    logger.info(`${TAG} Ignoring older "${resolvedStatus}" for terminal AWB=${awb} already "${order.status}" - event logged only`, logCtx);
    await logTrackingEvent(order, courierStatus, courierStatusCode, remark, location, eventTimestamp, rawPayload, source, resolvedStatus);
    return { processed: true, orderId, newStatus: order.status };
  }

  if (isDeliveryCorrection) {
    logger.warn(`${TAG} Applying later courier correction for AWB=${awb}`, {
      ...logCtx,
      previousStatus: order.status,
      newStatus: resolvedStatus,
      correctionAt: correctionAt?.toISOString(),
    });
  }

  // 3c. Manifesting is the seller's call, never the courier's.
  //     Aggregators raise a pickup for a whole courier + pickup location, so
  //     manifesting ONE order makes every other ready shipment at that location
  //     report "Pickup Generated"/"Out For Pickup" on the next poll. Acting on
  //     that would move orders the seller never selected into pickup_initiated —
  //     notifying them, firing the merchant webhook and making the order
  //     billable for a despatch they never handed over.
  //     Only our own manifest action starts that leg; it stamps
  //     metadata.pickupRequestedAt. A real collection scan ("Picked Up",
  //     "In Transit", …) is not a scheduling scan and still advances the order.
  if (
    resolvedStatus === "pickup_initiated" &&
    isPickupSchedulingScan(courierStatus) &&
    !readMetaFlag(order, "pickupRequestedAt")
  ) {
    logger.info(
      `${TAG} Ignoring courier pickup-scheduling scan "${courierStatus}" for un-manifested AWB=${awb} — event logged only`,
      logCtx,
    );
    await logTrackingEvent(order, courierStatus, courierStatusCode, remark, location, eventTimestamp, rawPayload, source, order.status);
    return { processed: true, orderId, newStatus: order.status };
  }

  // 4. Build update object — the schema only has a subset of the legacy
  //    columns directly; everything else flows into `metadata` (jsonb).
  const updateFields: Record<string, unknown> = {
    status: resolvedStatus,
    courierStatus: courierStatus.slice(0, 64),
  };
  const metadataPatch: Record<string, unknown> = {};
  if (provider === "shiprocket") metadataPatch.courierException = null;
  if (provider === "shiprocket" && scanAt) metadataPatch.courierStatusScanAt = scanAt.toISOString();
  // Record actual status transitions, not every poll of an unchanged status.
  // If the courier omits its scan time, retain an explicitly local observation
  // rather than silently treating order.updatedAt as an event timestamp.
  const statusScanAt = parseCourierTimestamp(eventTimestamp);
  const statusDateEvidence = { [resolvedStatus]: { at: (statusScanAt ?? new Date()).toISOString(), source: statusScanAt ? "courier" : "observed_transition" } };

  if (isDeliveryCorrection) {
    updateFields.deliveredAt = null;
    metadataPatch.deliveryCorrection = {
      previousStatus: order.status,
      correctedStatus: resolvedStatus,
      correctedAt: correctionAt?.toISOString() ?? new Date().toISOString(),
      courierStatus,
      reason: remark || courierStatus,
      source,
    };
  }

  // 5. Handle special statuses
  await handleSpecialStatus(order, resolvedStatus, payload, updateFields, metadataPatch);

  // 6. Capture weight data if provided (no chargeableWeight column → metadata)
  if (payload.chargedWeight && payload.chargedWeight > 0) {
    metadataPatch.chargeableWeight = payload.chargedWeight;
  }

  // 7. Update order — fold metadataPatch into the row's metadata
  updateFields.metadata = sql`${mergeOrderMetadata(metadataPatch)} || jsonb_build_object('statusDateEvidence',
    coalesce(${orders.metadata}->'statusDateEvidence','{}'::jsonb) || ${JSON.stringify(statusDateEvidence)}::jsonb)`;
  updateFields.updatedAt = new Date();
  await db.update(orders).set(updateFields).where(eq(orders.id, order.id));

  // 8. Log tracking event
  await logTrackingEvent(order, courierStatus, courierStatusCode, remark, location, eventTimestamp, rawPayload, source, resolvedStatus);

  // 8b. Mirror the shipment status onto the storefront it came from (no-op for
  //     orders that weren't imported from a store).
  notifyStoreOfShipmentAsync(order, resolvedStatus, {
    eventTimestamp,
    message: [courierStatus, remark].filter(Boolean).join(" — ") || undefined,
    location: location || undefined,
  });

  // 9. Dispatch outgoing webhook to merchant
  const webhookEvent = statusToWebhookEvent(resolvedStatus);
  if (webhookEvent) {
    const delivery = (order.deliveryAddress ?? {}) as Record<string, unknown>;
    // Seller-facing: couriers.name, never the aggregator slug.
    const courierName = (await sellerCourierName(order.courierId)) ?? "";
    await dispatchWebhookEvent(order.userId, webhookEvent as never, {
      order_id: order.orderId,
      shipment_id: order.id,
      awb: order.awb,
      status: resolvedStatus,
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
      courier_status: courierStatus,
      courier_status_code: courierStatusCode ?? null,
      location: location || null,
      remark: remark || null,
      event_timestamp: eventTimestamp || new Date().toISOString(),
      label_url: order.labelUrl,
      created_at: order.createdAt.toISOString(),
    });

    notifyAsync({
      userId: order.userId,
      event: webhookEvent,
      data: {
        orderId: order.orderId,
        orderObjectId: order.id,
        awb: order.awb,
        courier: courierName,
        location: location ?? "",
        reason: remark ?? "",
        city: (delivery.city as string | undefined) ?? "",
        previousStatus: order.status,
        newStatus: resolvedStatus,
        eventTimestamp: eventTimestamp || new Date().toISOString(),
      },
    });
  }

  const durationMs = Date.now() - startMs;
  logger.info(`${TAG} AWB=${awb} status ${order.status} → ${resolvedStatus} (${durationMs}ms)`, {
    ...logCtx, previousStatus: order.status, newStatus: resolvedStatus,
    durationMs, remark: remark?.slice(0, 200), location,
  });
  return { processed: true, orderId, newStatus: resolvedStatus };
}

// ── Special status handlers ──

async function handleSpecialStatus(
  order: OrderRow,
  newStatus: OrderStatus,
  payload: NormalizedWebhookPayload,
  updateFields: Record<string, unknown>,
  metadataPatch: Record<string, unknown>,
): Promise<void> {
  const rate = readRate(order);
  // paymentMode is the schema-native field; old code referenced `paymentType`.
  const paymentMode = order.paymentMode ?? "";
  const isCod = paymentMode === "cod";

  switch (newStatus) {
    case "delivered":
      updateFields.deliveredAt = parseCourierTimestamp(payload.eventTimestamp) ?? new Date();
      // COD: auto-create remittance record for tracking
      if (isCod && !readMetaFlag(order, "codCollected")) {
        metadataPatch.codCollected = false; // will be set to true by admin
        try {
          const codAmount = Number(order.codAmount ?? 0);
          // orderType in schema is varchar lowercase (b2b/b2c); the remittance
          // service expects uppercase. Coerce here.
          const orderTypeUpper = (order.orderType ?? "b2c").toUpperCase() as "B2B" | "B2C";
          // Store the actual courier name (never the provider/aggregator slug)
          // so seller-facing COD views show the courier the seller recognises.
          const courierNames = await getCourierNameMap([order.courierId]);
          const courierName = order.courierId ? courierNames.get(order.courierId) : undefined;
          await createCodRemittance({
            userId: order.userId,
            orderId: order.id,
            orderType: orderTypeUpper,
            orderNumber: order.orderId,
            awbNumber: order.awb ?? "",
            courierPartner: courierName || "",
            codAmount,
            deliveredAt: parseCourierTimestamp(payload.eventTimestamp),
          });
        } catch (err) {
          logger.error(`${TAG} Failed to create COD remittance for AWB=${order.awb}: ${(err as Error).message}`);
        }
      }
      break;

    case "ndr":
      // ndrReason / ndrAttemptedAt don't exist as columns → metadata
      metadataPatch.ndrReason = payload.remark || payload.courierStatus;
      // The attempt happened when the courier says it did. Stamping `now`
      // dated every NDR to the poll that discovered it — up to 3h late, and
      // on the wrong day for anything attempted after 21:00.
      metadataPatch.ndrAttemptedAt = (
        parseCourierTimestamp(payload.eventTimestamp) ?? new Date()
      ).toISOString();
      // Create NDR event record
      await db.insert(ndrEvents).values({
        orderId: order.id,
        userId: order.userId,
        awb: order.awb,
        status: payload.courierStatus,
        reason: payload.remark || payload.courierStatus || "Delivery failed",
        location: payload.location,
        attemptDate: parseCourierTimestamp(payload.eventTimestamp) ?? new Date(),
        source: "webhook",
        rawPayload: payload.rawPayload,
      });
      await holdCodRemittanceForDeliveryCorrection({
        orderId: order.id,
        awb: order.awb ?? "",
        reason: payload.remark || payload.courierStatus || "Courier delivery correction",
        correctedAt: parseCourierTimestamp(payload.eventTimestamp),
      });
      break;

    case "rto_initiated":
      metadataPatch.rtoStatus = "initiated";
      // Debit wallet for RTO charges if not already billed
      if (!readMetaFlag(order, "rtoBilled") && rate.rto > 0) {
        try {
          const wallet = await db.query.wallets.findFirst({
            where: eq(wallets.userId, order.userId),
          });
          if (wallet) {
            await createWalletTransaction({
              walletId: wallet.id,
              amount: rate.rto,
              type: TransactionType.DEBIT,
              reason: "RTO Charges",
              ref: order.id,
              meta: {
                awb: order.awb,
                orderId: order.orderId,
                courier_name: (await sellerCourierName(order.courierId, order.serviceProvider)) ?? "",
                rto_charges: rate.rto,
              },
            });
            metadataPatch.rtoBilled = true;
            metadataPatch.rtoCharges = rate.rto;
          }
        } catch (err) {
          logger.error(`${TAG} Failed to debit RTO charges for AWB=${order.awb}: ${(err as Error).message}`);
        }
      }
      await db.insert(rtoEvents).values({
        orderId: order.id,
        userId: order.userId,
        awb: order.awb,
        status: payload.courierStatus,
        phase: "initiated",
        reason: payload.remark || "RTO initiated by courier",
        source: "webhook",
        rtoCharges: String(rate.rto || 0),
        rawPayload: payload.rawPayload,
      });
      await holdCodRemittanceForDeliveryCorrection({
        orderId: order.id,
        awb: order.awb ?? "",
        reason: payload.remark || payload.courierStatus || "Courier delivery correction",
        correctedAt: parseCourierTimestamp(payload.eventTimestamp),
      });
      break;

    case "rto_in_transit":
      metadataPatch.rtoStatus = "in_transit";
      await db.insert(rtoEvents).values({
        orderId: order.id,
        userId: order.userId,
        awb: order.awb,
        status: payload.courierStatus,
        phase: "in_transit",
        source: "webhook",
        rawPayload: payload.rawPayload,
      });
      await holdCodRemittanceForDeliveryCorrection({
        orderId: order.id,
        awb: order.awb ?? "",
        reason: payload.remark || payload.courierStatus || "Courier delivery correction",
        correctedAt: parseCourierTimestamp(payload.eventTimestamp),
      });
      break;

    case "rto_delivered":
      metadataPatch.rtoStatus = "delivered";
      metadataPatch.rtoReturnedAt = new Date().toISOString();
      await db.insert(rtoEvents).values({
        orderId: order.id,
        userId: order.userId,
        awb: order.awb,
        status: payload.courierStatus,
        phase: "delivered",
        source: "webhook",
        rawPayload: payload.rawPayload,
      });
      break;

    case "cancelled":
      updateFields.cancelledAt = new Date();
      updateFields.rateSnapshot = zeroCancelledRateSnapshot(order.rateSnapshot);
      Object.assign(metadataPatch, preserveOriginalRateInMetadata(order.metadata, order.rateSnapshot));
      // Refund freight to wallet — no-ops when the seller-initiated cancel
      // already refunded this order, so one cancellation is credited once.
      try {
        const refundAmount = rate.freightCharge || rate.totalCharge || 0;
        await refundCancellationFreightOnce({
          userId: order.userId,
          orderId: order.id,
          amount: refundAmount,
          meta: {
            awb: order.awb,
            orderId: order.orderId,
            courier_name: (await sellerCourierName(order.courierId, order.serviceProvider)) ?? "",
            refund_amount: refundAmount,
            source: "courier",
          },
        });
      } catch (err) {
        logger.error(`${TAG} Failed to refund freight for AWB=${order.awb}: ${(err as Error).message}`);
      }
      await holdCodRemittanceForDeliveryCorrection({
        orderId: order.id,
        awb: order.awb ?? "",
        reason: payload.remark || payload.courierStatus || "Courier delivery correction",
        correctedAt: parseCourierTimestamp(payload.eventTimestamp),
      });
      break;

    case "lost":
      // A courier's lost/damaged scan is operational information, not an
      // automatic seller refund. Compensation, when applicable, is handled
      // outside the wallet and must never be created by tracking webhooks or
      // polling (both sources may repeat the same terminal scan).
      break;

    case "shipped":
    case "pickup_initiated":
      // No `shippedAt` column in the schema — record in metadata if not set.
      if (!readMetaFlag(order, "shippedAt")) {
        metadataPatch.shippedAt = new Date().toISOString();
      }
      break;
  }
}

// ── Tracking event logger ──

async function logTrackingEvent(
  order: OrderRow,
  courierStatus: string,
  courierStatusCode: string | undefined,
  remark: string | undefined,
  location: string | undefined,
  eventTimestamp: string | number | undefined,
  rawPayload: Record<string, unknown>,
  source: "webhook" | "polling",
  displayStatusCode?: string,
): Promise<void> {
  try {
    // Dedup guard: polling re-fetches the same scan every cycle, so without this
    // a shipment sitting in one status accrues an identical row on every poll
    // (every 3h). Skip if an event for this order with the same courier scan
    // already exists. A genuinely new scan carries a new eventTimestamp (or a
    // changed status/code), so real progress is still logged.
    // Couriers stamp scans in IST wall clock with no offset; `new Date()` would
    // read those against the server's zone (for example, UTC) and shift every
    // event 5h30m. parseCourierTimestamp puts them on one clock — see
    // utils/courierTime.ts.
    const validTs = parseCourierTimestamp(eventTimestamp) ?? undefined;
    const existing = await db.query.trackingEvents.findFirst({
      where: and(
        eq(trackingEvents.orderId, order.id),
        eq(trackingEvents.statusCode, displayStatusCode || courierStatusCode || courierStatus),
        sql`coalesce(${trackingEvents.statusText}, '') = ${courierStatus ?? ""}`,
        sql`coalesce(${trackingEvents.remarks}, '') = ${remark ?? ""}`,
        sql`coalesce(${trackingEvents.location}, '') = ${location ?? ""}`,
        sql`coalesce(${trackingEvents.courierEventCode}, '') = ${courierStatusCode ?? ""}`,
        validTs
          ? eq(trackingEvents.eventTimestamp, validTs)
          : eq(trackingEvents.statusText, courierStatus),
      ),
      columns: { id: true },
    });

    if (existing) {
      logger.info(`${TAG} Skipping duplicate tracking event for AWB=${order.awb} status="${courierStatus}"`);
      return;
    }

    await db.insert(trackingEvents).values({
      orderId: order.id,
      userId: order.userId,
      awb: order.awb,
      statusCode: displayStatusCode || courierStatusCode || courierStatus,
      statusText: courierStatus,
      location,
      remarks: remark,
      source,
      rawPayload,
      courierEventCode: courierStatusCode,
      eventTimestamp: validTs,
    });
  } catch (err) {
    logger.error(`${TAG} Failed to log tracking event for AWB=${order.awb}: ${(err as Error).message}`);
  }
}

// keep sql reference (unused otherwise)
void sql;
void and;

// ── Courier-specific payload normalizers (unchanged from Mongoose version) ──

export function normalizeDelhiveryWebhook(body: Record<string, unknown>): NormalizedWebhookPayload | null {
  const shipment = body.Shipment as Record<string, unknown> | undefined;
  if (!shipment) return null;

  const status = shipment.Status as Record<string, unknown> | undefined;
  if (!status) return null;

  return {
    awb: (shipment.AWB as string) || "",
    provider: "delhivery",
    courierStatus: (status.Status as string) || "",
    courierStatusCode: (status.StatusType as string) || undefined,
    remark: (status.Instructions as string) || undefined,
    location: (status.StatusLocation as string) || undefined,
    eventTimestamp: (status.StatusDateTime as string) || undefined,
    rawPayload: body,
  };
}

export function normalizeDelhiveryB2bWebhook(body: Record<string, unknown>): NormalizedWebhookPayload | null {
  const lr =
    (body.lrn as string) ||
    (body.LRN as string) ||
    (body.lr_number as string) ||
    (body.lrNumber as string) ||
    (body.awb as string) ||
    (body.AWB as string);

  if (!lr) return null;

  const status =
    (body.status as string) ||
    (body.Status as string) ||
    (body.current_status as string) ||
    "";

  const statusType =
    (body.status_type as string) ||
    (body.StatusType as string) ||
    (body.statusType as string) ||
    undefined;

  return {
    awb: lr,
    provider: "delhivery_b2b",
    courierStatus: status,
    courierStatusCode: statusType,
    remark: (body.remarks as string) || (body.Remarks as string) || (body.instructions as string) || undefined,
    location: (body.location as string) || (body.Location as string) || undefined,
    eventTimestamp:
      (body.scan_datetime as string) ||
      (body.EventDateTime as string) ||
      (body.event_time as string) ||
      undefined,
    rawPayload: body,
  };
}

export function normalizeEkartWebhook(body: Record<string, unknown>): NormalizedWebhookPayload | null {
  const trackingId = (body.id as string) || (body.wbn as string);
  if (!trackingId) return null;

  // `ctime` arrives as epoch seconds on some Ekart accounts and millis on
  // others; hand it to parseCourierTimestamp raw rather than guessing here —
  // `new Date(seconds)` dated those scans to January 1970.
  const ctime = body.ctime as number | string | undefined;
  const eventTimestamp = ctime === "" || ctime == null ? undefined : ctime;

  return {
    awb: String(trackingId),
    provider: "ekart",
    courierStatus: (body.status as string) || "",
    remark: (body.desc as string) || undefined,
    location: (body.location as string) || undefined,
    eventTimestamp,
    rawPayload: body,
  };
}

export function normalizeXpressbeesWebhook(body: Record<string, unknown>): NormalizedWebhookPayload | null {
  const awb = (body.awb_number as string) || (body.awb as string);
  if (!awb) return null;

  return {
    awb,
    provider: "xpressbees",
    courierStatus: (body.status as string) || "",
    courierStatusCode: (body.status_code as string) || undefined,
    remark: (body.message as string) || (body.remark as string) || undefined,
    location: (body.location as string) || undefined,
    eventTimestamp: (body.event_time as string) || undefined,
    rawPayload: body,
  };
}

export function normalizeShipexTracking(
  awb: string,
  trackingData: Record<string, unknown>,
): NormalizedWebhookPayload | null {
  const tracking = trackingData.tracking as Array<Record<string, unknown>> | undefined;
  const latestEvent = tracking?.[tracking.length - 1];

  return {
    awb,
    provider: "shipexindia",
    courierStatus: (trackingData.status as string) || (latestEvent?.status as string) || "",
    remark: (latestEvent?.instructions as string) || undefined,
    location: (latestEvent?.location as string) || undefined,
    eventTimestamp: (latestEvent?.dateTime as string) || undefined,
    rawPayload: trackingData,
  };
}

export function normalizeXpressbeesTracking(
  awb: string,
  trackingData: Record<string, unknown>,
): NormalizedWebhookPayload | null {
  const root =
    (trackingData.data as Record<string, unknown> | undefined) ??
    trackingData;

  const history =
    (root.history as Array<Record<string, unknown>> | undefined) ??
    (root.tracking as Array<Record<string, unknown>> | undefined) ??
    (root.scans as Array<Record<string, unknown>> | undefined);

  const latest = history?.[history.length - 1];

  const status =
    (root.current_status as string) ||
    (root.status as string) ||
    (latest?.status as string) ||
    "";

  if (!status) return null;

  return {
    awb,
    provider: "xpressbees",
    courierStatus: status,
    courierStatusCode: (root.status_code as string) || (latest?.status_code as string) || undefined,
    remark: (latest?.message as string) || (latest?.remark as string) || undefined,
    location: (latest?.location as string) || undefined,
    eventTimestamp:
      (latest?.event_time as string) ||
      (latest?.date_time as string) ||
      (latest?.scan_datetime as string) ||
      undefined,
    rawPayload: trackingData,
  };
}

export function normalizeDelhiveryTracking(
  awb: string,
  trackingData: Record<string, unknown>,
): NormalizedWebhookPayload | null {
  const shipments = trackingData.ShipmentData as Array<Record<string, unknown>> | undefined;
  const first = shipments?.[0];
  const shipment = (first?.Shipment as Record<string, unknown> | undefined) ?? undefined;
  if (!shipment) return null;

  const status = shipment.Status as Record<string, unknown> | undefined;
  if (!status) return null;

  return {
    awb,
    provider: "delhivery",
    courierStatus: (status.Status as string) || "",
    courierStatusCode: (status.StatusType as string) || undefined,
    remark: (status.Instructions as string) || undefined,
    location: (status.StatusLocation as string) || undefined,
    eventTimestamp: (status.StatusDateTime as string) || undefined,
    rawPayload: trackingData,
  };
}

export function normalizeDelhiveryB2bTracking(
  awb: string,
  trackingData: Record<string, unknown>,
): NormalizedWebhookPayload | null {
  const root =
    (trackingData.data as Record<string, unknown> | undefined) ??
    trackingData;

  const status =
    (root.status as string) ||
    (root.current_status as string) ||
    (root.Status as string) ||
    "";

  if (!status) return null;

  const statusType =
    (root.status_type as string) ||
    (root.StatusType as string) ||
    (root.statusType as string) ||
    undefined;

  const scans = root.scans as Array<Record<string, unknown>> | undefined;
  const latest = scans?.[scans.length - 1];

  return {
    awb,
    provider: "delhivery_b2b",
    courierStatus: status,
    courierStatusCode: statusType,
    remark:
      (latest?.remarks as string) ||
      (root.remarks as string) ||
      (root.instructions as string) ||
      undefined,
    location:
      (latest?.location as string) ||
      (root.current_location as string) ||
      (root.location as string) ||
      undefined,
    eventTimestamp:
      (latest?.scan_datetime as string) ||
      (root.last_scan_datetime as string) ||
      (root.scan_datetime as string) ||
      undefined,
    rawPayload: trackingData,
  };
}

export function normalizeDtdcTracking(
  awb: string,
  trackingData: Record<string, unknown>,
): NormalizedWebhookPayload | null {
  const nestedData = trackingData.data as Record<string, unknown> | undefined;
  const header =
    (trackingData.trackHeader as Record<string, unknown> | undefined) ??
    (trackingData.TrackHeader as Record<string, unknown> | undefined) ??
    (nestedData?.trackHeader as Record<string, unknown> | undefined);

  const details =
    (trackingData.trackDetails as Array<Record<string, unknown>> | undefined) ??
    (trackingData.TrackDetails as Array<Record<string, unknown>> | undefined) ??
    (nestedData?.trackDetails as Array<Record<string, unknown>> | undefined);

  const latest = details?.[details.length - 1];
  const status =
    (latest?.strAction as string) ||
    (latest?.action as string) ||
    (latest?.status as string) ||
    (header?.strStatus as string) ||
    (header?.status as string) ||
    (trackingData.status as string) ||
    "";

  if (!status) return null;

  return {
    awb,
    provider: "dtdc",
    courierStatus: status,
    courierStatusCode:
      (latest?.strCode as string) ||
      (latest?.code as string) ||
      (header?.strStatusCode as string) ||
      undefined,
    remark:
      (latest?.sTrRemarks as string) ||
      (latest?.strRemarks as string) ||
      (latest?.remarks as string) ||
      (header?.strRemarks as string) ||
      undefined,
    location:
      (latest?.strOrigin as string) ||
      (latest?.strLocation as string) ||
      (latest?.location as string) ||
      (header?.strOrigin as string) ||
      undefined,
    eventTimestamp:
      (latest?.strActionDate as string) ||
      (latest?.strActionTime as string) ||
      (latest?.date as string) ||
      (header?.strStatusTransOn as string) ||
      undefined,
    rawPayload: trackingData,
  };
}

/**
 * Shiprocket "Track by AWB" payload normalizer.
 *
 * Shape: { tracking_data: { shipment_track: [{ current_status, ... }],
 *          shipment_track_activities: [{ date, status, activity, location,
 *          "sr-status", "sr-status-label" }] } }
 */
export function normalizeShiprocketTracking(
  awb: string,
  trackingData: Record<string, unknown>,
): NormalizedWebhookPayload | null {
  const td =
    (trackingData.tracking_data as Record<string, unknown> | undefined) ?? trackingData;

  const track = (td.shipment_track as Array<Record<string, unknown>> | undefined)?.[0];
  const activities = td.shipment_track_activities as Array<Record<string, unknown>> | undefined;
  const latest = latestShiprocketScan(activities);

  const masterStatus =
    (track?.current_status as string) ||
    (latest?.["sr-status-label"] as string) ||
    (latest?.status as string) ||
    "";
  const scanLabel = stringValue(latest?.["sr-status-label"]);
  const status = isCourierException("shiprocket", masterStatus) && scanLabel ? scanLabel : masterStatus;

  if (!status) return null;

  return {
    awb,
    provider: "shiprocket",
    courierStatus: status,
    courierStatusCode: (latest?.["sr-status"] as string) || undefined,
    remark: (latest?.activity as string) || undefined,
    location: (latest?.location as string) || undefined,
    eventTimestamp: (latest?.date as string) || undefined,
    rawPayload: trackingData,
  };
}

function stringValue(value: unknown): string | undefined {
  if (value == null) return undefined;
  const text = String(value).trim();
  return text || undefined;
}

function normalizedText(value: unknown): string {
  return stringValue(value)?.replace(/\s+/g, " ").toLowerCase() ?? "";
}

function shiprocketScanTime(scan: Record<string, unknown>): number {
  return parseCourierTimestamp(scan.date)?.getTime() ?? 0;
}

function sortShiprocketScansAsc(
  scans: Array<Record<string, unknown>> | undefined,
): Array<Record<string, unknown>> {
  return [...(scans ?? [])].sort((a, b) => shiprocketScanTime(a) - shiprocketScanTime(b));
}

function latestShiprocketScan(
  scans: Array<Record<string, unknown>> | undefined,
): Record<string, unknown> | undefined {
  return sortShiprocketScansAsc(scans).at(-1);
}

function scanMatchesShiprocketStatus(
  scan: Record<string, unknown>,
  status: string | undefined,
  code: string | undefined,
): boolean {
  const wantedStatus = normalizedText(status);
  const wantedCode = normalizedText(code);
  const label = normalizedText(scan["sr-status-label"]);
  const activity = normalizedText(scan.activity);
  const scanCode = normalizedText(scan["sr-status"]);
  return Boolean(
    (wantedStatus && (label === wantedStatus || activity === wantedStatus)) ||
      (wantedCode && scanCode === wantedCode),
  );
}

function selectShiprocketScan(
  scans: Array<Record<string, unknown>> | undefined,
  status: string | undefined,
  code: string | undefined,
): Record<string, unknown> | undefined {
  const sorted = sortShiprocketScansAsc(scans);
  const matching = sorted.filter((scan) => scanMatchesShiprocketStatus(scan, status, code));
  return matching.at(-1) ?? sorted.at(-1);
}

function payloadFromShiprocketScan(
  awb: string,
  scan: Record<string, unknown>,
  rawPayload: Record<string, unknown>,
): NormalizedWebhookPayload | null {
  const status =
    stringValue(scan["sr-status-label"]) ||
    stringValue(scan.activity) ||
    stringValue(scan.status) ||
    "";
  if (!status) return null;

  return {
    awb,
    provider: "shiprocket",
    courierStatus: status,
    courierStatusCode: stringValue(scan["sr-status"]),
    remark: stringValue(scan.activity),
    location: stringValue(scan.location),
    eventTimestamp: stringValue(scan.date),
    rawPayload,
  };
}

export function normalizeShiprocketTrackingEvents(
  awb: string,
  trackingData: Record<string, unknown>,
): NormalizedWebhookPayload[] {
  const td =
    (trackingData.tracking_data as Record<string, unknown> | undefined) ?? trackingData;
  const activities = td.shipment_track_activities as Array<Record<string, unknown>> | undefined;
  return sortShiprocketScansAsc(activities)
    .map((scan) => payloadFromShiprocketScan(awb, scan, trackingData))
    .filter((payload): payload is NormalizedWebhookPayload => Boolean(payload));
}

/**
 * Shiprocket *webhook* payload normalizer (push, not the pull "Track by AWB").
 *
 * Shiprocket POSTs a flat body to the configured callback URL, e.g.:
 *   {
 *     awb: "1234567890",
 *     current_status: "Delivered",
 *     current_status_id: 7,
 *     shipment_status: "Delivered",
 *     current_timestamp: "2026-07-11 12:31:00",
 *     order_id: "...", sr_order_id: 123, courier_name: "...", etd: "...",
 *     scans: [{ location, date, activity, "sr-status", "sr-status-label" }]
 *   }
 * The field names differ slightly across Shiprocket account versions, so we
 * accept the common aliases.
 */
export function normalizeShiprocketWebhook(
  body: Record<string, unknown>,
): NormalizedWebhookPayload | null {
  const awb = (body.awb as string) || (body.awb_code as string) || "";
  if (!awb) return null;

  const scans = body.scans as Array<Record<string, unknown>> | undefined;

  const status =
    (body.current_status as string) ||
    (body.shipment_status as string) ||
    (latestShiprocketScan(scans)?.["sr-status-label"] as string) ||
    (latestShiprocketScan(scans)?.activity as string) ||
    "";
  if (!status) return null;

  const bodyStatusCode = body.current_status_id != null ? String(body.current_status_id) : undefined;
  const matchedScan = selectShiprocketScan(scans, status, bodyStatusCode);
  const exactLabel = stringValue(matchedScan?.["sr-status-label"]);
  const currentStatus = isCourierException("shiprocket", status) && exactLabel ? exactLabel : status;
  const statusCode =
    stringValue(matchedScan?.["sr-status"]) ||
    bodyStatusCode;

  return {
    awb,
    provider: "shiprocket",
    courierStatus: currentStatus,
    courierStatusCode: statusCode,
    remark: stringValue(matchedScan?.activity),
    location: stringValue(matchedScan?.location),
    eventTimestamp:
      stringValue(matchedScan?.date) || stringValue(body.current_timestamp),
    rawPayload: body,
  };
}

export function normalizeShiprocketWebhookEvents(
  body: Record<string, unknown>,
): NormalizedWebhookPayload[] {
  const awb = (body.awb as string) || (body.awb_code as string) || "";
  if (!awb) return [];

  const scans = body.scans as Array<Record<string, unknown>> | undefined;
  const payloads = sortShiprocketScansAsc(scans)
    .map((scan) => payloadFromShiprocketScan(awb, scan, body))
    .filter((payload): payload is NormalizedWebhookPayload => Boolean(payload));

  const current = normalizeShiprocketWebhook(body);
  if (!current) return payloads;

  const currentKey = [
    normalizedText(current.courierStatus),
    normalizedText(current.courierStatusCode),
    normalizedText(current.eventTimestamp),
    normalizedText(current.location),
  ].join("|");
  const alreadyIncluded = payloads.some((payload) => [
    normalizedText(payload.courierStatus),
    normalizedText(payload.courierStatusCode),
    normalizedText(payload.eventTimestamp),
    normalizedText(payload.location),
  ].join("|") === currentKey);

  return alreadyIncluded ? payloads : [...payloads, current];
}

/** Preserve scan history, but only the callback's current state has side effects. */
export async function processShiprocketWebhook(body: Record<string, unknown>): Promise<{
  processed: boolean; processedEvents: number; orderId?: string; newStatus?: string;
}> {
  const current = normalizeShiprocketWebhook(body);
  if (!current) return { processed: false, processedEvents: 0 };

  const order = await db.query.orders.findFirst({ where: eq(orders.awb, current.awb) });
  // Apply the authoritative state before archiving, so newly archived scans
  // cannot be mistaken for evidence of a state we had already applied.
  const result = await processWebhookEvent(current, "webhook");
  if (order) {
    for (const scan of normalizeShiprocketWebhookEvents(body)) {
      const status = resolveOrderStatus(order.serviceProvider ?? "", scan.courierStatus, scan.remark || "", scan.courierStatusCode);
      await logTrackingEvent(order, scan.courierStatus, scan.courierStatusCode, scan.remark,
        scan.location, scan.eventTimestamp, scan.rawPayload, "webhook", status ?? undefined);
    }
  }
  // Never feed the historical scans into the state machine: even a previously
  // logged scan could otherwise replay wallet/NDR/store/email side effects.
  return { ...result, processedEvents: result.processed ? 1 : 0 };
}
