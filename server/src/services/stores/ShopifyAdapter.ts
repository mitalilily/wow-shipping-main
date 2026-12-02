import { BaseStoreAdapter } from "./BaseStoreAdapter.js";
import logger from "../../config/logger.js";
import { shopifyConfig } from "../../config/shopify.js";
import {
  StoreIntegrationError,
  type GetOrdersParams,
  type GetOrdersResult,
  type NormalizedLineItem,
  type NormalizedOrder,
  type RegisteredWebhook,
  type StoreAdapter,
  type StoreInfo,
  type StorePlatform,
  type TrackingUpdate,
} from "./types.js";

/**
 * Shopify Admin REST API adapter.
 *
 * Authentication is OAuth (see services/stores/shopifyOAuth.ts) — never an API
 * key pair. This class only ever uses the resulting access token, and drops
 * straight to `reauth_required` when Shopify rejects it (uninstalled app,
 * revoked token, changed scopes).
 */

/** Topics the integration cannot work without — a failure here fails connect. */
export const SHOPIFY_REQUIRED_TOPICS = [
  "orders/create",
  "orders/updated",
  "orders/cancelled",
  "app/uninstalled",
] as const;

/** Nice-to-have topics; unsupported ones on older API versions are skipped. */
export const SHOPIFY_OPTIONAL_TOPICS = [
  "orders/fulfilled",
  "orders/paid",
  "app/scopes_update",
] as const;

interface ShopifyAddress {
  first_name?: string;
  last_name?: string;
  name?: string;
  company?: string;
  address1?: string;
  address2?: string;
  city?: string;
  province?: string;
  country?: string;
  zip?: string;
  phone?: string;
}

interface ShopifyLineItem {
  title?: string;
  name?: string;
  sku?: string;
  variant_title?: string | null;
  variant_id?: number | string | null;
  product_id?: number | string | null;
  variant_options?: string[] | null;
  option1?: string | null;
  option2?: string | null;
  option3?: string | null;
  properties?: Array<{ name?: string; value?: unknown }> | null;
  quantity?: number;
  price?: string | number;
  grams?: number;
}

export interface ShopifyOrder {
  id?: number | string;
  name?: string;
  order_number?: number | string;
  currency?: string;
  created_at?: string;
  updated_at?: string;
  cancelled_at?: string | null;
  financial_status?: string;
  total_outstanding?: string | number | null;
  fulfillment_status?: string | null;
  total_price?: string;
  subtotal_price?: string;
  total_tax?: string;
  total_discounts?: string;
  gateway?: string;
  payment_gateway_names?: string[];
  customer?: { first_name?: string; last_name?: string; email?: string; phone?: string };
  email?: string;
  phone?: string;
  shipping_address?: ShopifyAddress;
  billing_address?: ShopifyAddress;
  line_items?: ShopifyLineItem[];
  shipping_lines?: Array<{ price?: string }>;
}

function cleanOptional(value: unknown): string | undefined {
  const text = String(value ?? "").trim();
  if (!text || text.toLowerCase() === "default title") return undefined;
  return text;
}

function cleanProperties(
  properties: ShopifyLineItem["properties"],
): Array<{ name: string; value: string }> | undefined {
  const cleaned = (properties ?? [])
    .map((prop) => ({
      name: cleanOptional(prop?.name),
      value: cleanOptional(prop?.value),
    }))
    .filter((prop): prop is { name: string; value: string } => Boolean(prop.name && prop.value));
  return cleaned.length ? cleaned : undefined;
}

function propertyByName(properties: Array<{ name: string; value: string }> | undefined, names: string[]) {
  if (!properties?.length) return undefined;
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  return properties.find((prop) => wanted.has(prop.name.replace(/^_+/, "").toLowerCase()))?.value;
}

function inferVariantDetails(li: ShopifyLineItem): Pick<
  NormalizedLineItem,
  "size" | "color" | "variantTitle" | "variantOptions" | "properties"
> {
  const properties = cleanProperties(li.properties);
  const variantTitle = cleanOptional(li.variant_title);
  const explicitOptions = [li.option1, li.option2, li.option3].map(cleanOptional).filter(Boolean) as string[];
  const variantOptions = (li.variant_options ?? []).map(cleanOptional).filter(Boolean) as string[];
  const options = variantOptions.length ? variantOptions : explicitOptions;

  let size = propertyByName(properties, ["size"]);
  let color = propertyByName(properties, ["color", "colour"]);

  if (!size && options.length === 1) size = options[0];
  if (!size && !color && variantTitle) {
    const parts = variantTitle.split("/").map((part) => cleanOptional(part)).filter(Boolean) as string[];
    if (parts.length === 1) size = parts[0];
    if (parts.length >= 2) {
      color = parts[0];
      size = parts[parts.length - 1];
    }
  }

  const details: Partial<NormalizedLineItem> = {};
  if (size) details.size = size;
  if (color) details.color = color;
  if (variantTitle) details.variantTitle = variantTitle;
  if (options.length) details.variantOptions = options;
  if (properties) details.properties = properties;
  return details;
}

export class ShopifyAdapter extends BaseStoreAdapter implements StoreAdapter {
  readonly platform: StorePlatform = "shopify";
  // Webhook/poll/retry paths construct different adapter instances. Serialize
  // writes for the same storefront order in this worker so their authoritative
  // Shopify history checks cannot race and emit duplicate milestone events.
  private static readonly trackingWrites = new Map<string, Promise<void>>();

  /** `<store>.myshopify.com` — the only host the Admin API answers on. */
  get shopDomain(): string {
    return (
      this.ctx.credentials.shopDomain ||
      this.ctx.storeUrl.replace(/^https?:\/\//, "").replace(/\/.*$/, "")
    );
  }

  private get apiVersion(): string {
    return (this.ctx.storeInfo.apiVersion as string) || shopifyConfig.apiVersion;
  }

  private get accessToken(): string {
    const token = this.ctx.credentials.accessToken;
    if (!token) {
      throw new StoreIntegrationError(
        422,
        "auth_expired",
        "This Shopify store has no access token stored. Reconnect the store.",
      );
    }
    return token;
  }

  /**
   * Tokens from the client credentials grant expire after 24 hours, so the
   * token is resolved per call rather than read once at construction. For OAuth
   * and legacy custom-app tokens the resolver returns the stored value
   * unchanged, so this costs nothing there.
   */
  private async currentAccessToken(): Promise<string> {
    if (!this.ctx.refreshAccessToken) return this.accessToken;
    const token = await this.ctx.refreshAccessToken();
    if (token) this.ctx.credentials.accessToken = token;
    return this.accessToken;
  }

  private async call<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    opts: { params?: Record<string, unknown>; data?: unknown; absoluteUrl?: string } = {},
    retryCount = 0,
  ) {
    const accessToken = await this.currentAccessToken();
    try {
      return await this.request<T>({
        method,
        url: opts.absoluteUrl ?? `https://${this.shopDomain}/admin/api/${this.apiVersion}${path}`,
        headers: {
          "X-Shopify-Access-Token": accessToken,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        params: opts.params,
        data: opts.data,
      });
    } catch (err) {
      if (
        err instanceof StoreIntegrationError &&
        err.storeStatus === 429 &&
        retryCount < 3
      ) {
        await new Promise((resolve) => setTimeout(resolve, 1500 * (retryCount + 1)));
        return this.call<T>(method, path, opts, retryCount + 1);
      }
      /**
       * Shopify answers 401 for a revoked or uninstalled app — a reauth
       * situation, worded differently from "bad password". But it answers 403
       * for a *permission* problem (a missing scope, or protected customer data
       * that hasn't been approved), and that explanation is far more useful than
       * anything we could substitute. Keep the store's own words whenever it
       * gave us any; only a silent rejection becomes "reconnect".
       */
      if (err instanceof StoreIntegrationError && err.code === "invalid_credentials") {
        if (err.storeStatus === 403) throw err;
        throw new StoreIntegrationError(
          422,
          "auth_expired",
          "Shopify rejected our access token. Reconnect the store to re-authorize.",
        );
      }
      throw err;
    }
  }

  // ── Connection lifecycle ──

  async connect(): Promise<StoreInfo> {
    return this.validateConnection();
  }

  async validateConnection(): Promise<StoreInfo> {
    const { data } = await this.call<{
      shop?: { id?: number; name?: string; email?: string; currency?: string; iana_timezone?: string; myshopify_domain?: string };
    }>("GET", "/shop.json");
    const shop = data?.shop ?? {};
    return {
      externalId: shop.id != null ? String(shop.id) : undefined,
      name: shop.name ?? this.shopDomain,
      domain: shop.myshopify_domain ?? this.shopDomain,
      email: shop.email,
      currency: shop.currency,
      timezone: shop.iana_timezone,
    };
  }

  async disconnect(): Promise<void> {
    await this.removeWebhooks();
  }

  // ── Webhooks ──

  async registerWebhooks(): Promise<RegisteredWebhook[]> {
    const registered: RegisteredWebhook[] = [];

    for (const topic of SHOPIFY_REQUIRED_TOPICS) {
      const created = await this.createWebhook(topic);
      if (!created) {
        // `${topic} was rejected` alone sends people hunting; Shopify names the
        // missing permission, and for order topics that is nearly always
        // protected customer data, which has its own approval step.
        const detail = this.lastWebhookError
          ? ` ${this.lastWebhookError}`
          : "";
        throw new StoreIntegrationError(
          502,
          "webhook_registration_failed",
          `Shopify would not let us subscribe to "${topic}".${detail}`,
        );
      }
      registered.push(created);
    }

    for (const topic of SHOPIFY_OPTIONAL_TOPICS) {
      const created = await this.createWebhook(topic);
      if (created) registered.push(created);
    }

    return registered;
  }

  /** Why the last subscription attempt failed, for the message we throw. */
  private lastWebhookError: string | null = null;

  private async createWebhook(topic: string): Promise<RegisteredWebhook | null> {
    try {
      const { data } = await this.call<{ webhook?: { id?: number } }>("POST", "/webhooks.json", {
        data: { webhook: { topic, address: this.ctx.webhookUrl, format: "json" } },
      });
      const id = data?.webhook?.id;
      return id != null ? { id: String(id), topic, deliveryUrl: this.ctx.webhookUrl } : null;
    } catch (err) {
      this.lastWebhookError = (err as Error).message;
      logger.warn(`${this.tag} Webhook registration failed for ${topic} — ${(err as Error).message}`);
      return null;
    }
  }

  async removeWebhooks(ids?: string[]): Promise<void> {
    const targets = ids ?? this.ctx.webhookIds ?? [];
    for (const id of targets) {
      try {
        await this.call("DELETE", `/webhooks/${id}.json`);
      } catch (err) {
        logger.warn(`${this.tag} Could not delete webhook ${id} — ${(err as Error).message}`);
      }
    }
  }

  // ── Orders ──

  async getOrders(params: GetOrdersParams): Promise<GetOrdersResult> {
    const limit = Math.min(params.limit ?? 50, 250);

    // Shopify cursor pages are "opaque next URLs": once you follow one you may
    // not resend the filters, so we carry the whole URL as the cursor.
    const isCursor = Boolean(params.cursor?.startsWith("http"));
    const query: Record<string, unknown> | undefined = isCursor
      ? undefined
      : {
          status: "any",
          limit,
          order: params.createdAfter ? "created_at asc" : "updated_at asc",
          ...(params.updatedAfter ? { updated_at_min: params.updatedAfter.toISOString() } : {}),
          ...(params.createdAfter ? { created_at_min: params.createdAfter.toISOString() } : {}),
          ...(params.unfulfilledOnly ? { fulfillment_status: "unfulfilled" } : {}),
        };

    const { data, headers } = await this.call<{ orders?: ShopifyOrder[] }>("GET", "/orders.json", {
      params: query,
      absoluteUrl: isCursor ? params.cursor : undefined,
    });

    const list = data?.orders ?? [];
    const nextCursor = parseNextLink(headers.link ?? headers.Link);

    return {
      orders: list.map((o) => this.normalizeOrder(o as unknown as Record<string, unknown>)),
      nextCursor,
      hasMore: Boolean(nextCursor),
    };
  }

  async getOrder(externalOrderId: string): Promise<NormalizedOrder | null> {
    try {
      const { data } = await this.call<{ order?: ShopifyOrder }>(
        "GET",
        `/orders/${externalOrderId}.json`,
      );
      if (!data?.order) return null;
      return this.normalizeOrder(data.order as unknown as Record<string, unknown>);
    } catch (err) {
      if (err instanceof StoreIntegrationError && err.code === "store_unreachable") return null;
      throw err;
    }
  }

  async updateOrder(externalOrderId: string, patch: Record<string, unknown>): Promise<void> {
    await this.call("PUT", `/orders/${externalOrderId}.json`, {
      data: { order: { id: Number(externalOrderId) || externalOrderId, ...patch } },
    });
  }

  /**
   * Tracking goes back as a *fulfillment* — the only thing that shows in the
   * buyer's order status page and triggers Shopify's shipping notifications.
   *
   * Current Admin API: fulfillments are created against fulfillment orders
   * (`POST /fulfillments.json` with `line_items_by_fulfillment_order`), and an
   * already-fulfilled order takes `POST /fulfillments/{id}/update_tracking.json`
   * instead. We try the first, fall back to the second.
   */
  private shopifyEventFor(update: TrackingUpdate): {
    status:
      | "confirmed"
      | "picked_up"
      | "in_transit"
      | "out_for_delivery"
      | "delivered"
      | "attempted_delivery"
      | "failure";
    message: string;
  } | null {
    const labels: Record<string, string> = {
      booked: "Booked",
      pickup_initiated: "Pickup initiated",
      shipped: "Shipped",
      in_transit: "In transit",
      out_for_delivery: "Out for delivery",
      delivered: "Delivered",
      ndr: "NDR",
      rto_initiated: "RTO initiated",
      rto_in_transit: "RTO in transit",
      rto_delivered: "RTO delivered",
      lost: "Lost",
    };
    const label = labels[update.status];
    if (!label) return null;

    let status:
      | "confirmed"
      | "picked_up"
      | "in_transit"
      | "out_for_delivery"
      | "delivered"
      | "attempted_delivery"
      | "failure";
    switch (update.status) {
      case "booked":
        status = "confirmed";
        break;
      case "pickup_initiated":
        status = "picked_up";
        break;
      case "out_for_delivery":
        status = "out_for_delivery";
        break;
      case "delivered":
      case "rto_delivered":
        status = "delivered";
        break;
      case "ndr":
        status = "attempted_delivery";
        break;
      case "lost":
        status = "failure";
        break;
      default:
        status = "in_transit";
    }

    return {
      status,
      message: `WOW Shipping: ${[label, update.eventMessage].filter(Boolean).join(" — ")}`,
    };
  }

  private async pushFulfillmentEvent(
    fulfillmentId: number | string,
    update: TrackingUpdate,
  ): Promise<void> {
    const event = this.shopifyEventFor(update);
    if (!event) return;

    const fulfillmentGid = `gid://shopify/Fulfillment/${fulfillmentId}`;

    // Courier webhooks and polling can report the same terminal scan. Shopify
    // accepts repeated fulfillment events, but duplicates confuse the merchant
    // timeline. Check Shopify's authoritative event history before creating one.
    const existing = await this.call<{
      data?: {
        fulfillment?: {
          deliveredAt?: string | null;
          events?: { nodes?: Array<{ status?: string; happenedAt?: string }> };
        } | null;
      };
      errors?: Array<{ message?: string }>;
    }>("POST", "", {
      absoluteUrl: `https://${this.shopDomain}/admin/api/${this.apiVersion}/graphql.json`,
      data: {
        query: `query FulfillmentEventList($id: ID!) {
          fulfillment(id: $id) {
            deliveredAt
            events(first: 50) { nodes { status happenedAt } }
          }
        }`,
        variables: { id: fulfillmentGid },
      },
    });
    const lookupErrors = existing.data?.errors ?? [];
    const fulfillment = existing.data?.data?.fulfillment;
    if (lookupErrors.length || !fulfillment) {
      const message = lookupErrors.map((error) => error.message).filter(Boolean).join("; ")
        || "Shopify did not return the fulfillment event history.";
      throw new StoreIntegrationError(502, "sync_failed", `Shopify fulfillment event check failed: ${message}`);
    }

    const expectedAt = (update.eventTimestamp ?? update.shippedAt ?? new Date()).getTime();
    const alreadyRecorded = event.status === "delivered"
      ? Boolean(fulfillment.deliveredAt) || (fulfillment.events?.nodes ?? []).some((node) => node.status === "DELIVERED")
      : (fulfillment.events?.nodes ?? []).some((node) =>
        node.status === event.status.toUpperCase()
        && node.happenedAt != null
        && Math.abs(new Date(node.happenedAt).getTime() - expectedAt) < 1000,
      );
    if (alreadyRecorded) return;

    const response = await this.call<{
      data?: {
        fulfillmentEventCreate?: {
          userErrors?: Array<{ field?: string[]; message?: string }>;
          fulfillmentEvent?: { id?: string };
        };
      };
      errors?: Array<{ message?: string }>;
    }>("POST", "", {
      absoluteUrl: `https://${this.shopDomain}/admin/api/${this.apiVersion}/graphql.json`,
      data: {
        query: `mutation fulfillmentEventCreate($fulfillmentEvent: FulfillmentEventInput!) {
          fulfillmentEventCreate(fulfillmentEvent: $fulfillmentEvent) {
            fulfillmentEvent { id status message }
            userErrors { field message }
          }
        }`,
        variables: {
          fulfillmentEvent: {
            fulfillmentId: fulfillmentGid,
            status: event.status.toUpperCase(),
            happenedAt: (update.eventTimestamp ?? update.shippedAt ?? new Date()).toISOString(),
            message: event.message,
            ...(update.eventLocation ? { city: update.eventLocation } : {}),
          },
        },
      },
    });

    const graphErrors = response.data?.errors ?? [];
    const userErrors = response.data?.data?.fulfillmentEventCreate?.userErrors ?? [];
    if (graphErrors.length || userErrors.length || !response.data?.data?.fulfillmentEventCreate?.fulfillmentEvent) {
      const message = [...graphErrors, ...userErrors]
        .map((error) => error.message)
        .filter(Boolean)
        .join("; ") || "Shopify did not create the fulfillment event.";
      throw new StoreIntegrationError(502, "sync_failed", `Shopify fulfillment event failed: ${message}`);
    }
  }

  async updateTracking(externalOrderId: string, update: TrackingUpdate): Promise<void> {
    const key = `${this.shopDomain}:${externalOrderId}`;
    const previous = ShopifyAdapter.trackingWrites.get(key) ?? Promise.resolve();
    const pending = previous.catch(() => undefined).then(() => this.updateTrackingSerial(externalOrderId, update));
    ShopifyAdapter.trackingWrites.set(key, pending);
    try {
      await pending;
    } finally {
      if (ShopifyAdapter.trackingWrites.get(key) === pending) ShopifyAdapter.trackingWrites.delete(key);
    }
  }

  private async updateTrackingSerial(externalOrderId: string, update: TrackingUpdate): Promise<void> {
    if (update.status === "cancelled") {
      // Never cancel the merchant's order for them — leave a note instead.
      await this.updateOrder(externalOrderId, {
        note: `Shipment cancelled — AWB ${update.trackingNumber} (${update.trackingCompany})`,
      });
      return;
    }

    const trackingInfo = {
      number: update.trackingNumber,
      company: update.trackingCompany,
      ...(update.trackingUrl ? { url: update.trackingUrl } : {}),
    };

    const { data } = await this.call<{
      fulfillment_orders?: Array<{ id?: number; status?: string; request_status?: string }>;
    }>("GET", `/orders/${externalOrderId}/fulfillment_orders.json`);

    const openOrders = (data?.fulfillment_orders ?? []).filter(
      (fo) => fo.status === "open" || fo.status === "in_progress" || fo.status === "scheduled",
    );

    if (openOrders.length > 0) {
      const { data: created } = await this.call<{ fulfillment?: { id?: number | string } }>("POST", "/fulfillments.json", {
        data: {
          fulfillment: {
            line_items_by_fulfillment_order: openOrders.map((fo) => ({
              fulfillment_order_id: fo.id,
            })),
            tracking_info: trackingInfo,
            notify_customer: update.notifyCustomer ?? this.ctx.settings.notifyCustomer !== false,
          },
        },
      });
      if (created?.fulfillment?.id) {
        await this.pushFulfillmentEvent(created.fulfillment.id, update);
      }
      return;
    }

    // Already fulfilled — patch the tracking on the newest fulfillment.
    const { data: fulfilled } = await this.call<{
      fulfillments?: Array<{
        id?: number;
        tracking_number?: string | null;
        tracking_company?: string | null;
        tracking_url?: string | null;
      }>;
    }>(
      "GET",
      `/orders/${externalOrderId}/fulfillments.json`,
    );
    const latest = (fulfilled?.fulfillments ?? []).at(-1);
    if (!latest?.id) {
      logger.warn(
        `${this.tag} No fulfillment order or fulfillment on Shopify order ${externalOrderId} — tracking not pushed`,
      );
      throw new StoreIntegrationError(
        409,
        "sync_failed",
        "Shopify has nothing left to fulfil on this order, so tracking could not be attached.",
      );
    }

    // Status progress is a fulfillment EVENT, not a change of AWB. Reposting
    // unchanged tracking with notify_customer=true sends another shipping email
    // before the event dedupe below can run. Repairs/retries must also be silent.
    const sameTracking = latest.tracking_number === trackingInfo.number
      && latest.tracking_company === trackingInfo.company
      && (!trackingInfo.url || latest.tracking_url === trackingInfo.url);
    if (!sameTracking) {
      await this.call("POST", `/fulfillments/${latest.id}/update_tracking.json`, {
        data: {
          fulfillment: {
            notify_customer: false,
            tracking_info: trackingInfo,
          },
        },
      });
    }
    await this.pushFulfillmentEvent(latest.id, update);
  }

  // ── Normalization ──

  normalizeOrder(raw: Record<string, unknown>): NormalizedOrder {
    const o = raw as ShopifyOrder;
    const S = BaseStoreAdapter.str;
    const N = BaseStoreAdapter.num;

    const lineItems: NormalizedLineItem[] = (o.line_items ?? []).map((li) => {
      const item: NormalizedLineItem = {
        name: S(li.title) || S(li.name) || "Item",
        ...inferVariantDetails(li),
        quantity: Math.max(1, Math.floor(N(li.quantity) || 1)),
        unitPrice: N(li.price),
      };
      const sku = cleanOptional(li.sku);
      const variantId = cleanOptional(li.variant_id);
      const productId = cleanOptional(li.product_id);
      if (sku) item.sku = sku;
      if (variantId) item.variantId = variantId;
      if (productId) item.productId = productId;
      if (li.grams != null) item.weightGrams = N(li.grams);
      return item;
    });

    const weightGrams = (o.line_items ?? []).reduce(
      (sum, li) => sum + N(li.grams) * Math.max(1, Math.floor(N(li.quantity) || 1)),
      0,
    );

    const ship = o.shipping_address;
    const bill = o.billing_address;
    const customerName = BaseStoreAdapter.fullName(
      o.customer?.first_name,
      o.customer?.last_name,
      ship?.name ?? bill?.name,
    );

    const shippingAddress = ship
      ? BaseStoreAdapter.address({
          name: BaseStoreAdapter.fullName(ship.first_name, ship.last_name, ship.name) || customerName,
          phone: ship.phone ?? o.phone ?? o.customer?.phone,
          email: o.email ?? o.customer?.email,
          line1: ship.address1,
          line2: ship.address2,
          city: ship.city,
          state: ship.province,
          country: ship.country,
          pincode: ship.zip,
          company: ship.company,
        })
      : null;

    const billingAddress = bill
      ? BaseStoreAdapter.address({
          name: BaseStoreAdapter.fullName(bill.first_name, bill.last_name, bill.name) || customerName,
          phone: bill.phone ?? o.phone ?? o.customer?.phone,
          email: o.email ?? o.customer?.email,
          line1: bill.address1,
          line2: bill.address2,
          city: bill.city,
          state: bill.province,
          country: bill.country,
          pincode: bill.zip,
          company: bill.company,
        })
      : null;

    const financialStatus = S(o.financial_status).toLowerCase();
    const isPartiallyPaid = financialStatus === "partially_paid";
    const totalOutstanding = N(o.total_outstanding);
    const isCod = isPartiallyPaid || BaseStoreAdapter.looksLikeCod(o.gateway, (o.payment_gateway_names ?? []).join(" "));
    const shippingAmount = (o.shipping_lines ?? []).reduce((sum, l) => sum + N(l.price), 0);

    return {
      externalPlatform: "shopify",
      externalOrderId: S(o.id),
      integrationId: this.ctx.id,
      orderNumber: S(o.name) || S(o.order_number) || S(o.id),
      customer: {
        name: customerName || "Customer",
        email: S(o.email ?? o.customer?.email) || undefined,
        phone: BaseStoreAdapter.phone(o.phone ?? o.customer?.phone) || undefined,
      },
      shippingAddress: shippingAddress ?? billingAddress,
      billingAddress,
      lineItems,
      subtotal: N(o.subtotal_price),
      shippingAmount,
      discountAmount: N(o.total_discounts),
      taxAmount: N(o.total_tax),
      totalAmount: N(o.total_price),
      currency: S(o.currency) || "INR",
      paymentStatus: financialStatus || "pending",
      fulfillmentStatus: S(o.fulfillment_status) || "unfulfilled",
      orderStatus: o.cancelled_at ? "cancelled" : S(o.financial_status) || "open",
      paymentMode: isCod ? "cod" : "prepaid",
      collectableAmount: isCod
        ? (isPartiallyPaid && o.total_outstanding != null
          ? Math.max(0, totalOutstanding)
          : N(o.total_price))
        : 0,
      weightGrams: weightGrams > 0 ? weightGrams : undefined,
      cancelled: Boolean(o.cancelled_at),
      createdAt: BaseStoreAdapter.toDate(o.created_at),
      updatedAt: BaseStoreAdapter.toDate(o.updated_at ?? o.created_at),
      raw,
    };
  }
}

/**
 * Pull the `rel="next"` URL out of a Shopify `Link` header. Exported for tests
 * — cursor pagination silently stopping after one page is the classic way an
 * initial sync imports 50 of 4,000 orders and nobody notices.
 */
export function parseNextLink(linkHeader?: string): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="?next"?/i);
    if (match) return match[1];
  }
  return null;
}
