import crypto from "crypto";
import { and, eq } from "drizzle-orm";

import { db } from "../../config/db.js";
import { orders, orderNotDeleted, storeIntegrations, storeOrders, storeWebhookEvents } from "../../db/schema.js";
import logger from "../../config/logger.js";
import { shopifyConfig } from "../../config/shopify.js";
import { safeCompare } from "../../utils/secretBox.js";
import { DRAFT_STATUS } from "../orderDraft.js";
import { importNormalizedOrder } from "./orderImport.js";
import {
  adapterFor,
  getIntegrationById,
  readCredentials,
  storeHost,
  type StoreIntegrationRow,
} from "./integration.js";
import { StoreIntegrationError, type StorePlatform } from "./types.js";

const TAG = "[StoreWebhook]";

/* ───────────────────────── Signature checks ───────────────────────── */

/**
 * WooCommerce signs the raw request body with the per-webhook secret:
 * base64(HMAC-SHA256(body, secret)) in `x-wc-webhook-signature`.
 */
export function verifyWooSignature(
  rawBody: Buffer | string,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature || !secret) return false;
  const digest = crypto.createHmac("sha256", secret).update(rawBody).digest("base64");
  return safeCompare(digest, signature, "base64");
}

/**
 * Shopify signs with the *app* secret (not a per-webhook secret):
 * base64(HMAC-SHA256(body, apiSecret)) in `x-shopify-hmac-sha256`.
 */
export function verifyShopifySignature(
  rawBody: Buffer | string,
  signature: string | undefined,
  apiSecret: string,
): boolean {
  if (!signature || !apiSecret) return false;
  const digest = crypto.createHmac("sha256", apiSecret).update(rawBody).digest("base64");
  return safeCompare(digest, signature, "base64");
}

/* ─────────────────────────── Ingestion ────────────────────────────── */

export interface IncomingWebhook {
  platform: StorePlatform;
  integrationId: string;
  headers: Record<string, string | string[] | undefined>;
  rawBody: Buffer | string;
  body: Record<string, unknown>;
}

export interface WebhookAck {
  /** HTTP status the receiver should return. Always 2xx once verified. */
  status: number;
  /** Short machine-readable outcome for logs/tests. */
  result: "queued" | "duplicate" | "ignored" | "ping";
  eventId?: string;
}

function header(headers: IncomingWebhook["headers"], name: string): string | undefined {
  const value = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(value)) return value[0];
  return typeof value === "string" ? value : undefined;
}

function topicOf(input: IncomingWebhook): string {
  if (input.platform === "woocommerce") {
    const topic = header(input.headers, "x-wc-webhook-topic");
    if (topic) return topic;
    const resource = header(input.headers, "x-wc-webhook-resource");
    const event = header(input.headers, "x-wc-webhook-event");
    return resource && event ? `${resource}.${event}` : "unknown";
  }
  return header(input.headers, "x-shopify-topic") ?? "unknown";
}

function deliveryIdOf(input: IncomingWebhook, topic: string): string {
  const explicit =
    input.platform === "woocommerce"
      ? header(input.headers, "x-wc-webhook-delivery-id")
      : header(input.headers, "x-shopify-webhook-id");
  if (explicit) return explicit.slice(0, 191);

  // No delivery id (some WooCommerce versions, or a replayed request): fall
  // back to a content hash so a byte-identical redelivery is still caught.
  const hash = crypto.createHash("sha256").update(input.rawBody).digest("hex");
  return `${topic}:${hash}`.slice(0, 191);
}

function externalOrderIdOf(input: IncomingWebhook): string | undefined {
  const id = input.body?.id;
  return id == null ? undefined : String(id).slice(0, 128);
}

/**
 * Verify + record an inbound webhook and hand it to background processing
 * (Phase 7/9). Nothing slow happens on this path: the store gets its 2xx as
 * soon as the event row exists.
 */
export async function receiveStoreWebhook(input: IncomingWebhook): Promise<WebhookAck> {
  const integration = await getIntegrationById(input.integrationId);
  if (!integration || integration.platform !== input.platform) {
    // Don't confirm or deny which ids exist.
    throw new StoreIntegrationError(404, "misconfigured", "Unknown webhook endpoint");
  }

  const topic = topicOf(input);

  // ── Signature ──
  if (input.platform === "woocommerce") {
    const secret = readCredentials(integration).webhookSecret ?? "";
    if (!verifyWooSignature(input.rawBody, header(input.headers, "x-wc-webhook-signature"), secret)) {
      logger.warn(`${TAG} Rejected WooCommerce ${topic} for ${integration.id} — bad signature`);
      throw new StoreIntegrationError(401, "invalid_signature", "Invalid webhook signature");
    }
  } else {
    // A store connected with its own admin-created app signs with *that* app's
    // secret, not our platform app's — so the integration's stored secret wins
    // whenever it has one. Without this every token-mode webhook would fail
    // verification and look like an attack.
    const storeSecret = readCredentials(integration).apiSecret;
    const ok = verifyShopifySignature(
      input.rawBody,
      header(input.headers, "x-shopify-hmac-sha256"),
      storeSecret || shopifyConfig.apiSecret,
    );
    if (!ok) {
      logger.warn(`${TAG} Rejected Shopify ${topic} for ${integration.id} — bad HMAC`);
      throw new StoreIntegrationError(401, "invalid_signature", "Invalid webhook signature");
    }
    const shopHeader = header(input.headers, "x-shopify-shop-domain");
    if (shopHeader && shopHeader.toLowerCase() !== storeHost(integration.storeUrl).toLowerCase()) {
      logger.warn(
        `${TAG} Shopify ${topic} for ${integration.id} came from ${shopHeader}, expected ${storeHost(integration.storeUrl)}`,
      );
      throw new StoreIntegrationError(401, "invalid_signature", "Webhook shop mismatch");
    }
  }

  // WooCommerce pings a freshly created webhook with `{ webhook_id }`.
  if (input.platform === "woocommerce" && input.body?.webhook_id && !input.body?.id) {
    return { status: 200, result: "ping" };
  }

  // A disconnected store still gets a 2xx (so the platform stops retrying) but
  // nothing is imported. `app/uninstalled` is the exception — that one has to
  // be processed even though it arrives as the connection is going away.
  if (integration.status === "disconnected" && topic !== "app/uninstalled") {
    return { status: 200, result: "ignored" };
  }

  const externalEventId = deliveryIdOf(input, topic);

  const [event] = await db
    .insert(storeWebhookEvents)
    .values({
      integrationId: integration.id,
      platform: input.platform,
      topic: topic.slice(0, 64),
      externalEventId,
      externalOrderId: externalOrderIdOf(input),
      payload: input.body,
      status: "received",
    })
    .onConflictDoNothing()
    .returning();

  if (!event) {
    logger.info(`${TAG} Duplicate ${input.platform} ${topic} delivery ${externalEventId} — ignored`);
    return { status: 200, result: "duplicate" };
  }

  // Heavy work happens after the response is on the wire.
  setImmediate(() => {
    void processStoreWebhookEvent(event.id).catch((err) => {
      logger.error(`${TAG} Processing failed for event ${event.id} — ${(err as Error).message}`);
    });
  });

  return { status: 200, result: "queued", eventId: event.id };
}

/* ─────────────────────────── Processing ───────────────────────────── */

const ORDER_UPSERT_TOPICS = new Set([
  // WooCommerce
  "order.created",
  "order.updated",
  // Shopify
  "orders/create",
  "orders/updated",
  "orders/paid",
  "orders/fulfilled",
  "orders/cancelled",
]);

const ORDER_DELETE_TOPICS = new Set(["order.deleted", "order.trashed", "orders/delete"]);

/**
 * Process one recorded event. Safe to call twice: order upserts are idempotent
 * on `(integration, external order id)` and the event row records its outcome.
 */
export async function processStoreWebhookEvent(eventId: string): Promise<void> {
  const event = await db.query.storeWebhookEvents.findFirst({
    where: eq(storeWebhookEvents.id, eventId),
  });
  if (!event) return;
  if (event.status === "processed") return;

  const integration = await getIntegrationById(event.integrationId);
  if (!integration) return;

  const payload = (event.payload ?? {}) as Record<string, unknown>;

  try {
    if (event.topic === "app/uninstalled") {
      await handleAppUninstalled(integration);
    } else if (event.topic === "app/scopes_update") {
      await db
        .update(storeIntegrations)
        .set({
          status: "reauth_required",
          lastError: "The app's permissions changed on Shopify. Reconnect to continue syncing.",
          lastErrorAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(storeIntegrations.id, integration.id));
    } else if (ORDER_DELETE_TOPICS.has(event.topic)) {
      await handleOrderDeleted(integration, String(payload.id ?? ""));
    } else if (ORDER_UPSERT_TOPICS.has(event.topic)) {
      const adapter = adapterFor(integration);
      const normalized = adapter.normalizeOrder(payload);
      // Shopify's orders/cancelled body carries cancelled_at; WooCommerce sends
      // the whole order with status "cancelled" — both normalize to `cancelled`.
      await importNormalizedOrder(integration, normalized);
    } else if (event.topic.startsWith("product.")) {
      // Products aren't part of the shipping flow yet — the subscription exists
      // so the catalogue work can consume the same event stream later.
      logger.info(`${TAG} Recorded ${event.topic} for ${integration.id} (no product sync yet)`);
    } else {
      logger.info(`${TAG} No handler for topic ${event.topic} — recorded only`);
    }

    await db
      .update(storeWebhookEvents)
      .set({
        status: "processed",
        processedAt: new Date(),
        attempts: event.attempts + 1,
        error: null,
      })
      .where(eq(storeWebhookEvents.id, event.id));
  } catch (err) {
    const message = (err as Error).message ?? "Processing failed";
    await db
      .update(storeWebhookEvents)
      .set({ status: "failed", attempts: event.attempts + 1, error: message.slice(0, 500) })
      .where(eq(storeWebhookEvents.id, event.id));
    logger.error(`${TAG} ${event.topic} failed for integration ${integration.id} — ${message}`);
  }
}

/** Shopify app removed at the store: the token is dead, so stop pretending. */
async function handleAppUninstalled(integration: StoreIntegrationRow): Promise<void> {
  await db
    .update(storeIntegrations)
    .set({
      status: "disconnected",
      credentials: null,
      webhookIds: [],
      syncStartedAt: null,
      lastError: "The app was uninstalled from this Shopify store.",
      lastErrorAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(storeIntegrations.id, integration.id));
  logger.info(`${TAG} ${integration.storeUrl} uninstalled the app — integration disconnected`);
}

/**
 * The order was deleted/trashed at the store. Only an un-booked draft is
 * withdrawn — once a courier has it, deleting the storefront record changes
 * nothing about the parcel in the network.
 */
async function handleOrderDeleted(
  integration: StoreIntegrationRow,
  externalOrderId: string,
): Promise<void> {
  if (!externalOrderId) return;
  const link = await db.query.storeOrders.findFirst({
    where: and(
      eq(storeOrders.integrationId, integration.id),
      eq(storeOrders.externalOrderId, externalOrderId),
    ),
  });
  if (!link) return;

  if (link.orderId) {
    await db
      .update(orders)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(orders.id, link.orderId), eq(orders.status, DRAFT_STATUS), orderNotDeleted));
  }
  await db
    .update(storeOrders)
    .set({ syncStatus: "deleted_at_store", updatedAt: new Date() })
    .where(eq(storeOrders.id, link.id));
}

/**
 * Retry events that failed processing (transient store/DB errors). Wired into
 * the cron manager in cron/storeSyncCron.ts.
 */
export async function retryFailedWebhookEvents(limit = 50): Promise<number> {
  const failed = await db
    .select({ id: storeWebhookEvents.id })
    .from(storeWebhookEvents)
    .where(and(eq(storeWebhookEvents.status, "failed")))
    .limit(limit);

  let retried = 0;
  for (const row of failed) {
    const event = await db.query.storeWebhookEvents.findFirst({
      where: eq(storeWebhookEvents.id, row.id),
      columns: { attempts: true },
    });
    if ((event?.attempts ?? 0) >= 5) continue;
    await processStoreWebhookEvent(row.id);
    retried++;
  }
  return retried;
}
