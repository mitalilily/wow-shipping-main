import { BaseStoreAdapter } from "./BaseStoreAdapter.js";
import logger from "../../config/logger.js";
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
 * WooCommerce REST API v3 adapter.
 *
 * Auth is a consumer key/secret pair the merchant generates in
 * WooCommerce → Settings → Advanced → REST API. Over HTTPS WooCommerce accepts
 * them as HTTP Basic credentials, which is what we use; for plain-HTTP dev
 * stores it only accepts them as query parameters, so we fall back to that.
 */

/** Webhook topics we register on connect (Phase 5). */
export const WOO_WEBHOOK_TOPICS = [
  "order.created",
  "order.updated",
  "order.deleted",
  "product.created",
  "product.updated",
  "product.deleted",
] as const;

interface WooAddress {
  first_name?: string;
  last_name?: string;
  company?: string;
  address_1?: string;
  address_2?: string;
  city?: string;
  state?: string;
  postcode?: string;
  country?: string;
  email?: string;
  phone?: string;
}

interface WooLineItem {
  name?: string;
  sku?: string;
  quantity?: number;
  price?: number | string;
  subtotal?: string;
  total?: string;
  total_tax?: string;
}

export interface WooOrder {
  id?: number | string;
  number?: string;
  status?: string;
  currency?: string;
  date_created_gmt?: string;
  date_modified_gmt?: string;
  date_paid_gmt?: string | null;
  discount_total?: string;
  shipping_total?: string;
  total_tax?: string;
  total?: string;
  payment_method?: string;
  payment_method_title?: string;
  billing?: WooAddress;
  shipping?: WooAddress;
  line_items?: WooLineItem[];
  customer_note?: string;
}

export class WooCommerceAdapter extends BaseStoreAdapter implements StoreAdapter {
  readonly platform: StorePlatform = "woocommerce";

  private get apiBase(): string {
    return `${this.ctx.storeUrl.replace(/\/+$/, "")}/wp-json/wc/v3`;
  }

  private get siteBase(): string {
    return this.ctx.storeUrl.replace(/\/+$/, "");
  }

  private get consumerKey(): string {
    return this.ctx.credentials.consumerKey ?? "";
  }

  private get consumerSecret(): string {
    return this.ctx.credentials.consumerSecret ?? "";
  }

  /** Basic auth over HTTPS; query-string credentials on plain HTTP (dev only). */
  private authFor(params: Record<string, unknown> = {}): {
    headers: Record<string, string>;
    params: Record<string, unknown>;
  } {
    if (!this.consumerKey || !this.consumerSecret) {
      throw new StoreIntegrationError(
        400,
        "invalid_credentials",
        this.ctx.credentialsUnreadable
          ? "This WooCommerce store's saved credentials could not be decrypted — " +
            "STORE_CREDENTIALS_KEY (or the JWT_SECRET it falls back to) has changed " +
            "since the store was connected. Reconnect the store to store them under " +
            "the current key."
          : "This WooCommerce store has no API credentials stored. Reconnect it.",
      );
    }
    if (this.siteBase.startsWith("https://")) {
      const basic = Buffer.from(`${this.consumerKey}:${this.consumerSecret}`).toString("base64");
      return { headers: { Authorization: `Basic ${basic}` }, params };
    }
    return {
      headers: {},
      params: { ...params, consumer_key: this.consumerKey, consumer_secret: this.consumerSecret },
    };
  }

  private async call<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    opts: { params?: Record<string, unknown>; data?: unknown } = {},
  ) {
    const auth = this.authFor(opts.params ?? {});
    return this.request<T>({
      method,
      url: `${this.apiBase}${path}`,
      headers: { ...auth.headers, Accept: "application/json" },
      params: auth.params,
      data: opts.data,
    });
  }

  // ── Connection lifecycle ──

  async connect(): Promise<StoreInfo> {
    return this.validateConnection();
  }

  async validateConnection(): Promise<StoreInfo> {
    // Credentials check: the narrowest read that proves the key can see orders.
    await this.call<unknown[]>("GET", "/orders", { params: { per_page: 1 } });

    // Store profile from the public WP index (no auth, always present).
    let name = this.ctx.storeUrl.replace(/^https?:\/\//, "");
    let currency: string | undefined;
    try {
      const { data } = await this.request<{ name?: string; description?: string }>({
        method: "GET",
        url: `${this.siteBase}/wp-json`,
        headers: { Accept: "application/json" },
      });
      if (data?.name) name = data.name;
    } catch (err) {
      logger.warn(`${this.tag} Could not read /wp-json store profile — ${(err as Error).message}`);
    }
    try {
      const { data } = await this.call<Array<{ id?: string; value?: string }>>(
        "GET",
        "/settings/general",
      );
      currency = data?.find((s) => s.id === "woocommerce_currency")?.value;
    } catch {
      /* read-only keys may not see settings — currency stays undefined */
    }

    return {
      name,
      domain: this.ctx.storeUrl.replace(/^https?:\/\//, ""),
      currency,
    };
  }

  async disconnect(): Promise<void> {
    await this.removeWebhooks();
  }

  // ── Webhooks ──

  async registerWebhooks(): Promise<RegisteredWebhook[]> {
    const secret = this.ctx.credentials.webhookSecret;
    if (!secret) {
      throw new StoreIntegrationError(
        500,
        "webhook_registration_failed",
        "No webhook secret was generated for this store.",
      );
    }

    const registered: RegisteredWebhook[] = [];
    for (const topic of WOO_WEBHOOK_TOPICS) {
      try {
        const { data } = await this.call<{ id?: number }>("POST", "/webhooks", {
          data: {
            name: `WOW Shipping ${topic}`,
            topic,
            delivery_url: this.ctx.webhookUrl,
            secret,
            status: "active",
          },
        });
        if (data?.id != null) {
          registered.push({ id: String(data.id), topic, deliveryUrl: this.ctx.webhookUrl });
        }
      } catch (err) {
        // One bad topic must not strand the whole connection — report which.
        logger.error(`${this.tag} Failed to register webhook ${topic} — ${(err as Error).message}`);
        throw new StoreIntegrationError(
          502,
          "webhook_registration_failed",
          `The store rejected the "${topic}" webhook. Check that the API key has Read/Write access.`,
        );
      }
    }
    return registered;
  }

  async removeWebhooks(ids?: string[]): Promise<void> {
    const targets = ids ?? this.ctx.webhookIds ?? [];
    for (const id of targets) {
      try {
        await this.call("DELETE", `/webhooks/${id}`, { params: { force: true } });
      } catch (err) {
        // The merchant may have deleted the key or the webhook already.
        logger.warn(`${this.tag} Could not delete webhook ${id} — ${(err as Error).message}`);
      }
    }
  }

  // ── Orders ──

  async getOrders(params: GetOrdersParams): Promise<GetOrdersResult> {
    const page = params.page ?? 1;
    const perPage = Math.min(params.limit ?? 50, 100);

    const query: Record<string, unknown> = {
      per_page: perPage,
      page,
      orderby: "modified",
      order: "asc",
      dates_are_gmt: true,
    };
    if (params.updatedAfter) {
      // WooCommerce compares against GMT when dates_are_gmt is set.
      query.modified_after = params.updatedAfter.toISOString().replace(/\.\d{3}Z$/, "");
    }

    const { data, headers } = await this.call<WooOrder[]>("GET", "/orders", { params: query });
    const list = Array.isArray(data) ? data : [];
    const totalPages = Number(headers["x-wp-totalpages"] ?? headers["X-WP-TotalPages"] ?? 0);
    const hasMore = totalPages > 0 ? page < totalPages : list.length === perPage;

    return {
      orders: list.map((o) => this.normalizeOrder(o as unknown as Record<string, unknown>)),
      nextCursor: hasMore ? String(page + 1) : null,
      hasMore,
    };
  }

  async getOrder(externalOrderId: string): Promise<NormalizedOrder | null> {
    try {
      const { data } = await this.call<WooOrder>("GET", `/orders/${externalOrderId}`);
      if (!data?.id) return null;
      return this.normalizeOrder(data as unknown as Record<string, unknown>);
    } catch (err) {
      if (err instanceof StoreIntegrationError && err.code === "store_unreachable") return null;
      throw err;
    }
  }

  async updateOrder(externalOrderId: string, patch: Record<string, unknown>): Promise<void> {
    await this.call("PUT", `/orders/${externalOrderId}`, { data: patch });
  }

  /**
   * WooCommerce core has no tracking field, so we write the meta keys the
   * common shipment-tracking plugins read (`_tracking_number`,
   * `_tracking_provider`, `_tracking_url`) and add an order note, which is
   * always visible in the store admin regardless of plugins.
   */
  async updateTracking(externalOrderId: string, update: TrackingUpdate): Promise<void> {
    const metaData = [
      { key: "_tracking_number", value: update.trackingNumber },
      { key: "_tracking_provider", value: update.trackingCompany },
      { key: "_tracking_url", value: update.trackingUrl ?? "" },
      { key: "_shipment_status", value: update.status },
      {
        key: "_date_shipped",
        value: String(Math.floor((update.shippedAt ?? new Date()).getTime() / 1000)),
      },
    ];

    const patch: Record<string, unknown> = { meta_data: metaData };
    const markCompleted = this.ctx.settings.markCompletedOnDelivery === true;
    if (markCompleted && update.status === "delivered") patch.status = "completed";
    if (update.status === "cancelled") patch.status = "cancelled";

    await this.call("PUT", `/orders/${externalOrderId}`, { data: patch });

    const noteLines = [
      `Shipment ${update.status.replace(/_/g, " ")} — ${update.trackingCompany}`,
      `Tracking number: ${update.trackingNumber}`,
      update.trackingUrl ? `Track: ${update.trackingUrl}` : "",
    ].filter(Boolean);

    await this.call("POST", `/orders/${externalOrderId}/notes`, {
      data: { note: noteLines.join("\n"), customer_note: true },
    });
  }

  // ── Normalization ──

  normalizeOrder(raw: Record<string, unknown>): NormalizedOrder {
    const o = raw as WooOrder;
    const S = BaseStoreAdapter.str;
    const N = BaseStoreAdapter.num;

    const lineItems: NormalizedLineItem[] = (o.line_items ?? []).map((li) => {
      const qty = Math.max(1, Math.floor(N(li.quantity) || 1));
      // `subtotal` is the pre-discount line total; `price` is already per-unit.
      const unitPrice = li.price != null ? N(li.price) : N(li.subtotal) / qty;
      return {
        name: S(li.name) || "Item",
        sku: S(li.sku) || undefined,
        quantity: qty,
        unitPrice: Number(unitPrice.toFixed(2)),
      };
    });

    const shipping = o.shipping ?? {};
    const billing = o.billing ?? {};
    const shippingName = BaseStoreAdapter.fullName(shipping.first_name, shipping.last_name);
    const billingName = BaseStoreAdapter.fullName(billing.first_name, billing.last_name);

    // WooCommerce shipping addresses carry no phone/email of their own — the
    // billing block is the only place a phone number exists on most stores.
    const shippingAddress = shippingName || shipping.address_1
      ? BaseStoreAdapter.address({
          name: shippingName || billingName,
          phone: shipping.phone || billing.phone,
          email: billing.email,
          line1: shipping.address_1,
          line2: shipping.address_2,
          city: shipping.city,
          state: shipping.state,
          country: shipping.country,
          pincode: shipping.postcode,
          company: shipping.company,
        })
      : null;

    const billingAddress = billingName || billing.address_1
      ? BaseStoreAdapter.address({
          name: billingName,
          phone: billing.phone,
          email: billing.email,
          line1: billing.address_1,
          line2: billing.address_2,
          city: billing.city,
          state: billing.state,
          country: billing.country,
          pincode: billing.postcode,
          company: billing.company,
        })
      : null;

    const status = S(o.status).toLowerCase();
    const cancelled = ["cancelled", "refunded", "failed", "trash"].includes(status);
    const subtotal = (o.line_items ?? []).reduce((sum, li) => sum + N(li.subtotal), 0);

    return {
      externalPlatform: "woocommerce",
      externalOrderId: S(o.id),
      integrationId: this.ctx.id,
      orderNumber: S(o.number) || S(o.id),
      customer: {
        name: billingName || shippingName || "Customer",
        email: S(billing.email) || undefined,
        phone: BaseStoreAdapter.phone(billing.phone) || undefined,
      },
      shippingAddress: shippingAddress ?? billingAddress,
      billingAddress,
      lineItems,
      subtotal: Number(subtotal.toFixed(2)),
      shippingAmount: N(o.shipping_total),
      discountAmount: N(o.discount_total),
      taxAmount: N(o.total_tax),
      totalAmount: N(o.total),
      currency: S(o.currency) || "INR",
      paymentStatus: o.date_paid_gmt ? "paid" : status === "refunded" ? "refunded" : "pending",
      fulfillmentStatus: status === "completed" ? "fulfilled" : "unfulfilled",
      orderStatus: status || "pending",
      paymentMode: BaseStoreAdapter.looksLikeCod(o.payment_method, o.payment_method_title)
        ? "cod"
        : "prepaid",
      cancelled,
      createdAt: BaseStoreAdapter.toDate(o.date_created_gmt ? `${o.date_created_gmt}Z` : undefined),
      updatedAt: BaseStoreAdapter.toDate(
        o.date_modified_gmt ? `${o.date_modified_gmt}Z` : o.date_created_gmt ? `${o.date_created_gmt}Z` : undefined,
      ),
      raw,
    };
  }
}
