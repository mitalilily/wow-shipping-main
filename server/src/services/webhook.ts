import crypto from "crypto";
import https from "node:https";
import axios from "axios";
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { webhookDeliveries, webhooks } from "../db/schema.js";
import logger from "../config/logger.js";
import { resolveWebhookEndpoint } from "../utils/webhookEndpoint.js";

export const WEBHOOK_EVENT_CATALOG = [
  { event: "order.created", summary: "Order accepted", description: "WOW Shipping validated and stored the order." },
  { event: "order.booked", summary: "AWB assigned", description: "The courier accepted the booking and returned an AWB." },
  { event: "order.pickup_initiated", summary: "Pickup requested", description: "The shipment was manifested and pickup was raised." },
  { event: "order.shipped", summary: "Picked up", description: "The courier physically collected the shipment." },
  { event: "order.in_transit", summary: "In transit", description: "The shipment moved between courier facilities." },
  { event: "order.out_for_delivery", summary: "Out for delivery", description: "The shipment is with the delivery agent." },
  { event: "order.delivered", summary: "Delivered", description: "Terminal success. event_timestamp is the courier delivery scan time." },
  { event: "order.ndr", summary: "Delivery attempt failed (NDR)", description: "A delivery attempt failed; ndr contains the reason and next action." },
  { event: "order.rto_initiated", summary: "Return to origin started", description: "The shipment entered its return leg." },
  { event: "order.rto_in_transit", summary: "Return in transit", description: "The return shipment is moving toward the pickup address." },
  { event: "order.rto_delivered", summary: "Return delivered", description: "The shipment was returned to the seller." },
  { event: "order.cancelled", summary: "Cancelled", description: "The order was cancelled." },
  { event: "order.lost", summary: "Lost or damaged", description: "The courier reported the shipment lost, damaged, or destroyed." },
] as const;

export const WEBHOOK_EVENTS = WEBHOOK_EVENT_CATALOG.map((item) => item.event);
export type WebhookEventType = (typeof WEBHOOK_EVENT_CATALOG)[number]["event"];
export type WebhookEnvelope = {
  id: string;
  event: WebhookEventType | "webhook.ping";
  api_version: "v1";
  created_at: string;
  data: Record<string, unknown>;
};

const TAG = "[Webhook]";
export const WEBHOOK_MAX_ATTEMPTS = 5;
const RETRY_DELAY_AFTER_ATTEMPT_MS = [0, 60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
const RESPONSE_BODY_LIMIT = 4_000;
const DELIVERY_TIMEOUT_MS = 10_000;

function eventId(): string {
  return `evt_${crypto.randomUUID().replaceAll("-", "")}`;
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined || value === "" ? null : String(value);
}

function normalizeData(payload: Record<string, unknown>): Record<string, unknown> {
  const merchantOrderId = payload.order_number ?? payload.order_id ?? "";
  const shipmentId = payload.shipment_id ??
    (typeof payload.order_id === "string" && /^[0-9a-f-]{36}$/i.test(payload.order_id) ? payload.order_id : null);
  const ndr = payload.ndr ?? (payload.ndr_reason || payload.attempt_count || payload.next_action
    ? { reason: payload.ndr_reason ?? null, attempt_count: payload.attempt_count ?? null, next_action: payload.next_action ?? null }
    : null);
  const cancellation = payload.cancellation ?? (payload.cancelled_at || payload.reason
    ? { reason: payload.reason ?? null, cancelled_at: payload.cancelled_at ?? null }
    : null);

  return {
    ...payload,
    order_id: String(merchantOrderId),
    shipment_id: shipmentId,
    awb: nullableString(payload.awb ?? payload.awb_number),
    awb_number: nullableString(payload.awb ?? payload.awb_number),
    status: String(payload.status ?? ""),
    previous_status: nullableString(payload.previous_status),
    order_type: String(payload.order_type ?? "B2C").toUpperCase(),
    payment_type: nullableString(payload.payment_type),
    order_amount: Number(payload.order_amount ?? 0),
    cod_amount: Number(payload.cod_amount ?? 0),
    weight_grams: payload.weight_grams == null ? null : Number(payload.weight_grams),
    service_provider: nullableString(payload.service_provider),
    courier_partner: nullableString(payload.courier_name ?? payload.courier_partner),
    courier_id: nullableString(payload.courier_id),
    courier_name: nullableString(payload.courier_name ?? payload.courier_partner),
    destination: payload.destination ?? null,
    courier_status: nullableString(payload.courier_status),
    courier_status_code: nullableString(payload.courier_status_code),
    location: nullableString(payload.location),
    remark: nullableString(payload.remark),
    event_timestamp: String(payload.event_timestamp ?? new Date().toISOString()),
    label_url: nullableString(payload.label_url),
    tracking_url: nullableString(payload.tracking_url),
    ndr,
    cancellation,
    manifested_at: nullableString(payload.manifested_at),
    created_at: String(payload.created_at ?? new Date().toISOString()),
  };
}

export function createWebhookEnvelope(
  event: WebhookEventType | "webhook.ping",
  payload: Record<string, unknown>,
  id = eventId(),
): WebhookEnvelope {
  return { id, event, api_version: "v1", created_at: new Date().toISOString(), data: event === "webhook.ping" ? payload : normalizeData(payload) };
}

function responseText(data: unknown): string {
  return (typeof data === "string" ? data : JSON.stringify(data ?? "")).slice(0, RESPONSE_BODY_LIMIT);
}

export function signWebhookPayload(rawBody: string, secret: string, unixTime: number) {
  return {
    v1: crypto.createHmac("sha256", secret).update(`${unixTime}.${rawBody}`).digest("hex"),
    legacy: crypto.createHmac("sha256", secret).update(rawBody).digest("hex"),
  };
}

export async function attemptWebhookDelivery(deliveryId: string): Promise<typeof webhookDeliveries.$inferSelect | null> {
  const [claimed] = await db.update(webhookDeliveries).set({ status: "delivering", nextRetryAt: null, updatedAt: new Date() }).where(and(
    eq(webhookDeliveries.id, deliveryId),
    inArray(webhookDeliveries.status, ["pending", "retrying"]),
  )).returning();
  if (!claimed) return null;

  const endpoint = await db.query.webhooks.findFirst({ where: eq(webhooks.id, claimed.webhookId) });
  if (!endpoint || !endpoint.isActive) {
    const [paused] = await db.update(webhookDeliveries).set({ status: "pending", nextRetryAt: new Date(Date.now() + 60_000), updatedAt: new Date() }).where(eq(webhookDeliveries.id, deliveryId)).returning();
    return paused ?? null;
  }

  const payload = claimed.payload as WebhookEnvelope;
  const rawBody = JSON.stringify(payload);
  const unixTime = Math.floor(Date.now() / 1000);
  const attemptNumber = claimed.attempts + 1;
  const cycle = claimed.replayCount + 1;
  const startedAt = new Date();
  const startedMs = Date.now();
  const previousHistory = Array.isArray(claimed.attemptHistory) ? claimed.attemptHistory : [];

  try {
    if (!payload?.id || !payload?.event) throw new Error("Webhook payload is invalid");
    if (!endpoint.secret) throw new Error("Webhook signing secret is missing");
    const resolved = await resolveWebhookEndpoint(endpoint.url);
    if (!resolved) throw new Error("Webhook endpoint is not a publicly reachable HTTPS URL");
    // Pin the request to the addresses we just approved. A second OS lookup
    // would reopen a DNS-rebinding window between validation and connection.
    let addressIndex = 0;
    const httpsAgent = new https.Agent({
      lookup: (_hostname, options, callback) => {
        if (typeof options === "object" && options?.all) {
          callback(null, resolved.addresses as never);
          return;
        }
        const target = resolved.addresses[addressIndex++ % resolved.addresses.length];
        callback(null, target.address, target.family as 4 | 6);
      },
    });
    const { v1, legacy } = signWebhookPayload(rawBody, endpoint.secret, unixTime);
    const response = await axios.post(resolved.url, rawBody, {
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "WowShipping-Webhooks/1.0",
        "X-WowShipping-Event": claimed.event,
        "X-WowShipping-Event-Id": payload.id,
        "X-WowShipping-Delivery-Id": claimed.id,
        "X-WowShipping-Attempt": String(attemptNumber),
        "X-WowShipping-Timestamp": new Date().toISOString(),
        "X-WowShipping-Signature": `t=${unixTime},v1=${v1}`,
        "X-Webhook-Signature": legacy,
      },
      timeout: DELIVERY_TIMEOUT_MS,
      maxRedirects: 0,
      httpsAgent,
      validateStatus: () => true,
    });
    const delivered = response.status >= 200 && response.status < 300;
    const exhausted = !delivered && attemptNumber >= WEBHOOK_MAX_ATTEMPTS;
    const outcome = delivered ? "success" : exhausted ? "failed" : "retrying";
    const responseBody = responseText(response.data);
    const error = delivered ? null : `HTTP ${response.status}`;
    const [updated] = await db.update(webhookDeliveries).set({
      url: resolved.url,
      responseStatus: response.status,
      responseBody,
      attempts: attemptNumber,
      attemptHistory: [...previousHistory, {
        cycle, attempt: attemptNumber, startedAt: startedAt.toISOString(), completedAt: new Date().toISOString(),
        durationMs: Date.now() - startedMs, outcome, responseStatus: response.status, responseBody, error,
      }],
      status: outcome,
      nextRetryAt: delivered || exhausted ? null : new Date(Date.now() + RETRY_DELAY_AFTER_ATTEMPT_MS[attemptNumber]),
      error,
      updatedAt: new Date(),
    }).where(eq(webhookDeliveries.id, deliveryId)).returning();
    logger[delivered ? "info" : exhausted ? "error" : "warn"](`${TAG} ${delivered ? "Delivered" : exhausted ? "Exhausted" : "Will retry"} ${claimed.event} to ${endpoint.url} (${attemptNumber}/${WEBHOOK_MAX_ATTEMPTS}, HTTP ${response.status})`);
    return updated ?? null;
  } catch (error) {
    const exhausted = attemptNumber >= WEBHOOK_MAX_ATTEMPTS;
    const message = (error as Error).message;
    const outcome = exhausted ? "failed" : "retrying";
    const [updated] = await db.update(webhookDeliveries).set({
      responseStatus: null,
      responseBody: null,
      attempts: attemptNumber,
      attemptHistory: [...previousHistory, {
        cycle, attempt: attemptNumber, startedAt: startedAt.toISOString(), completedAt: new Date().toISOString(),
        durationMs: Date.now() - startedMs, outcome, responseStatus: null, responseBody: null,
        error: message.slice(0, 1_000),
      }],
      status: outcome,
      nextRetryAt: exhausted ? null : new Date(Date.now() + RETRY_DELAY_AFTER_ATTEMPT_MS[attemptNumber]),
      error: message.slice(0, 1_000),
      updatedAt: new Date(),
    }).where(eq(webhookDeliveries.id, deliveryId)).returning();
    logger[exhausted ? "error" : "warn"](`${TAG} Delivery error ${attemptNumber}/${WEBHOOK_MAX_ATTEMPTS}: ${message}`);
    return updated ?? null;
  }
}

async function insertDelivery(endpoint: typeof webhooks.$inferSelect, envelope: WebhookEnvelope) {
  const [delivery] = await db.insert(webhookDeliveries).values({
    webhookId: endpoint.id,
    userId: endpoint.userId,
    event: envelope.event,
    url: endpoint.url,
    payload: envelope,
    status: "pending",
    attempts: 0,
    nextRetryAt: new Date(),
  }).returning();
  return delivery;
}

export async function dispatchWebhookEvent(userId: string, event: WebhookEventType, payload: Record<string, unknown>): Promise<void> {
  try {
    const matching = await db.select().from(webhooks).where(and(eq(webhooks.userId, userId), eq(webhooks.isActive, true)));
    if (!matching.length) return;
    const envelope = createWebhookEnvelope(event, payload);
    const deliveries = await Promise.all(matching.map((endpoint) => insertDelivery(endpoint, envelope)));
    // The caller waits for the durable queue insert, never for a seller server.
    // Immediate delivery is best-effort; the minute worker owns retries.
    void Promise.allSettled(deliveries.map((delivery) => attemptWebhookDelivery(delivery.id)));
  } catch (error) {
    logger.error(`${TAG} Could not queue ${event}: ${(error as Error).message}`);
  }
}

export async function sendTestWebhook(endpoint: typeof webhooks.$inferSelect, event: WebhookEventType | "webhook.ping" = "webhook.ping") {
  const sample = event === "webhook.ping"
    ? { message: "WOW Shipping webhook endpoint test", test: true }
    : {
        order_id: "TEST-ORDER-1001", shipment_id: crypto.randomUUID(), awb: "TEST123456789",
        status: event.replace("order.", ""), previous_status: "in_transit", order_type: "B2C",
        payment_type: "prepaid", order_amount: 999, cod_amount: 0, weight_grams: 500,
        service_provider: "test", courier_name: "Test Courier",
        destination: { city: "Jaipur", state: "Rajasthan", pincode: "302001" },
        event_timestamp: new Date().toISOString(), created_at: new Date().toISOString(), test: true,
      };
  const delivery = await insertDelivery(endpoint, createWebhookEnvelope(event, sample));
  return attemptWebhookDelivery(delivery.id);
}

export async function replayWebhookDelivery(deliveryId: string, userId?: string): Promise<boolean> {
  const conditions = [eq(webhookDeliveries.id, deliveryId)];
  if (userId) conditions.push(eq(webhookDeliveries.userId, userId));
  const [queued] = await db.update(webhookDeliveries).set({
    status: "pending", attempts: 0, responseStatus: null, responseBody: null, error: null,
    replayCount: sql`${webhookDeliveries.replayCount} + 1`,
    nextRetryAt: new Date(), updatedAt: new Date(),
  }).where(and(...conditions)).returning({ id: webhookDeliveries.id });
  if (!queued) return false;
  void attemptWebhookDelivery(queued.id).catch((error) => {
    logger.error(`${TAG} Could not start replay ${queued.id}: ${(error as Error).message}`);
  });
  return true;
}

export async function processDueWebhookDeliveries(): Promise<number> {
  // A process can stop after claiming a row but before writing the result.
  // Recover those leases on the next worker run so a deploy can never strand
  // a delivery forever in "delivering".
  await db.update(webhookDeliveries).set({
    status: "retrying",
    nextRetryAt: new Date(),
    error: "Delivery worker restarted before the attempt completed",
    updatedAt: new Date(),
  }).where(and(
    eq(webhookDeliveries.status, "delivering"),
    lte(webhookDeliveries.updatedAt, new Date(Date.now() - 2 * 60_000)),
  ));
  const due = await db.select({ id: webhookDeliveries.id }).from(webhookDeliveries)
    .innerJoin(webhooks, and(eq(webhooks.id, webhookDeliveries.webhookId), eq(webhooks.isActive, true)))
    .where(and(inArray(webhookDeliveries.status, ["pending", "retrying"]), lte(webhookDeliveries.nextRetryAt, new Date())))
    .orderBy(asc(webhookDeliveries.nextRetryAt)).limit(100);
  await Promise.allSettled(due.map((row) => attemptWebhookDelivery(row.id)));
  return due.length;
}
