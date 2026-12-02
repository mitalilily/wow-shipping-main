import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import axios from "axios";

process.env.JWT_SECRET ??= "test-jwt-secret-for-store-integrations";
process.env.STORE_CREDENTIALS_KEY ??= crypto.randomBytes(32).toString("hex");

const { WooCommerceAdapter } = await import("../services/stores/WooCommerceAdapter.js");
const { ShopifyAdapter, parseNextLink } = await import("../services/stores/ShopifyAdapter.js");
const { createStoreAdapter } = await import("../services/stores/registry.js");
const { mintAccessToken } = await import("../services/stores/shopifyClientCredentials.js");
const { StoreIntegrationError } = await import("../services/stores/types.js");
import type { StoreContext } from "../services/stores/types.js";

/* ───────────────────────────── Harness ─────────────────────────────── */

interface StubCall {
  method?: string;
  url?: string;
  params?: Record<string, unknown>;
  data?: unknown;
  headers?: Record<string, string>;
}

interface StubResponse {
  status?: number;
  data?: unknown;
  headers?: Record<string, string>;
  throws?: Error;
}

const realRequest = axios.request.bind(axios);

/**
 * Replace axios.request with a scripted responder. Adapters are the only thing
 * in the store layer that talks to the network, so this is the whole seam.
 */
function stubHttp(handler: (call: StubCall) => StubResponse): { calls: StubCall[] } {
  const calls: StubCall[] = [];
  (axios as unknown as { request: unknown }).request = async (config: StubCall) => {
    calls.push(config);
    const res = handler(config);
    if (res.throws) throw res.throws;
    return { status: res.status ?? 200, data: res.data ?? {}, headers: res.headers ?? {} };
  };
  return { calls };
}

test.afterEach(() => {
  (axios as unknown as { request: unknown }).request = realRequest;
});

function wooContext(overrides: Partial<StoreContext> = {}): StoreContext {
  return {
    id: "int-woo-1",
    userId: "seller-1",
    platform: "woocommerce",
    name: "My Store",
    storeUrl: "https://mystore.com",
    credentials: { consumerKey: "ck_test", consumerSecret: "cs_test", webhookSecret: "whs_test" },
    settings: {},
    storeInfo: {},
    webhookIds: [],
    webhookUrl: "https://api.example.test/api/store-webhooks/woocommerce/int-woo-1",
    ...overrides,
  };
}

function shopifyContext(overrides: Partial<StoreContext> = {}): StoreContext {
  return {
    id: "int-shop-1",
    userId: "seller-1",
    platform: "shopify",
    name: "My Shopify Store",
    storeUrl: "https://my-store.myshopify.com",
    credentials: { accessToken: "shpat_token", shopDomain: "my-store.myshopify.com" },
    settings: {},
    storeInfo: { apiVersion: "2024-10" },
    webhookIds: [],
    webhookUrl: "https://api.example.test/api/store-webhooks/shopify/int-shop-1",
    ...overrides,
  };
}

const WOO_ORDER = {
  id: 10452,
  number: "10452",
  status: "processing",
  currency: "INR",
  date_created_gmt: "2026-08-01T10:00:00",
  date_modified_gmt: "2026-08-02T11:30:00",
  date_paid_gmt: null,
  discount_total: "50.00",
  shipping_total: "40.00",
  total_tax: "18.00",
  total: "1058.00",
  payment_method: "cod",
  payment_method_title: "Cash on delivery",
  billing: {
    first_name: "Asha",
    last_name: "Verma",
    address_1: "12 MG Road",
    city: "Bengaluru",
    state: "KA",
    postcode: "560001",
    country: "IN",
    email: "asha@example.com",
    phone: "+91 98450 12345",
  },
  shipping: {
    first_name: "Asha",
    last_name: "Verma",
    address_1: "12 MG Road",
    address_2: "Flat 4",
    city: "Bengaluru",
    state: "KA",
    postcode: "560001",
    country: "IN",
  },
  line_items: [
    { name: "Kurta", sku: "KUR-1", quantity: 2, price: 500, subtotal: "1000.00" },
  ],
};

const SHOPIFY_ORDER = {
  id: 5001,
  name: "#1002",
  order_number: 1002,
  currency: "INR",
  created_at: "2026-08-01T10:00:00+05:30",
  updated_at: "2026-08-02T11:30:00+05:30",
  cancelled_at: null,
  financial_status: "pending",
  fulfillment_status: null,
  total_price: "1058.00",
  subtotal_price: "1000.00",
  total_tax: "18.00",
  total_discounts: "50.00",
  gateway: "Cash on Delivery (COD)",
  payment_gateway_names: ["Cash on Delivery (COD)"],
  email: "asha@example.com",
  phone: "+919845012345",
  customer: { first_name: "Asha", last_name: "Verma", email: "asha@example.com" },
  shipping_address: {
    first_name: "Asha",
    last_name: "Verma",
    address1: "12 MG Road",
    address2: "Flat 4",
    city: "Bengaluru",
    province: "Karnataka",
    country: "India",
    zip: "560001",
    phone: "+919845012345",
  },
  billing_address: {
    first_name: "Asha",
    last_name: "Verma",
    address1: "12 MG Road",
    city: "Bengaluru",
    province: "Karnataka",
    country: "India",
    zip: "560001",
  },
  line_items: [{ title: "Kurta", sku: "KUR-1", quantity: 2, price: "500.00", grams: 400 }],
  shipping_lines: [{ price: "40.00" }],
};

/* ───────────────────────── Registry / contract ─────────────────────── */

test("the registry resolves each platform to its adapter", () => {
  assert.equal(createStoreAdapter(wooContext()).platform, "woocommerce");
  assert.equal(createStoreAdapter(shopifyContext()).platform, "shopify");
  assert.throws(
    () => createStoreAdapter({ ...wooContext(), platform: "magento" as never }),
    /No integration is available/,
  );
});

/* ──────────────────────── WooCommerce adapter ──────────────────────── */

test("WooCommerce: valid connection reads credentials and store profile", async () => {
  const { calls } = stubHttp((call) => {
    if (call.url?.endsWith("/wp-json")) return { data: { name: "My Store" } };
    if (call.url?.includes("/settings/general")) {
      return { data: [{ id: "woocommerce_currency", value: "INR" }] };
    }
    return { data: [] };
  });

  const info = await new WooCommerceAdapter(wooContext()).connect();

  assert.equal(info.name, "My Store");
  assert.equal(info.currency, "INR");
  // Credentials go in the Authorization header over HTTPS, never the query string.
  const ordersCall = calls.find((c) => c.url?.includes("/orders"));
  assert.match(ordersCall?.headers?.Authorization ?? "", /^Basic /);
  assert.equal(ordersCall?.params?.consumer_secret, undefined);
});

test("WooCommerce: invalid credentials surface as invalid_credentials", async () => {
  stubHttp(() => ({ status: 401, data: { message: "Sorry, you cannot list resources." } }));

  await assert.rejects(
    () => new WooCommerceAdapter(wooContext()).validateConnection(),
    (err: unknown) => {
      assert.ok(err instanceof StoreIntegrationError);
      const e = err as InstanceType<typeof StoreIntegrationError>;
      assert.equal(e.code, "invalid_credentials");
      // 422, never 401: our own 401 means the seller's session is gone, and the
      // panel logs them out when it sees one. A store rejecting its credentials
      // must not cost them the session they are sitting in.
      assert.equal(e.status, 422);
      return true;
    },
  );
});

test("WooCommerce: an unreachable store is reported as unreachable, not as bad credentials", async () => {
  stubHttp(() => ({ throws: Object.assign(new Error("getaddrinfo ENOTFOUND"), { isAxiosError: true }) }));

  await assert.rejects(
    () => new WooCommerceAdapter(wooContext()).validateConnection(),
    (err: unknown) => {
      assert.equal((err as InstanceType<typeof StoreIntegrationError>).code, "store_unreachable");
      return true;
    },
  );
});

test("WooCommerce: plain-HTTP dev stores fall back to query credentials", async () => {
  const { calls } = stubHttp(() => ({ data: [] }));
  await new WooCommerceAdapter(
    wooContext({ storeUrl: "http://localhost:8080" }),
  ).getOrders({ page: 1 });

  assert.equal(calls[0].params?.consumer_key, "ck_test");
  assert.equal(calls[0].headers?.Authorization, undefined);
});

test("WooCommerce: registers every required webhook topic with the secret", async () => {
  let id = 100;
  const { calls } = stubHttp(() => ({ data: { id: id++ } }));

  const registered = await new WooCommerceAdapter(wooContext()).registerWebhooks();

  assert.equal(registered.length, 6);
  assert.deepEqual(
    registered.map((w) => w.topic),
    ["order.created", "order.updated", "order.deleted", "product.created", "product.updated", "product.deleted"],
  );
  const body = calls[0].data as Record<string, unknown>;
  assert.equal(body.delivery_url, wooContext().webhookUrl);
  assert.equal(body.secret, "whs_test");
  assert.equal(body.status, "active");
});

test("WooCommerce: a rejected webhook fails the connection with a fixable message", async () => {
  stubHttp(() => ({ status: 403, data: { message: "read-only key" } }));

  await assert.rejects(
    () => new WooCommerceAdapter(wooContext()).registerWebhooks(),
    (err: unknown) => {
      assert.equal(
        (err as InstanceType<typeof StoreIntegrationError>).code,
        "webhook_registration_failed",
      );
      return true;
    },
  );
});

test("WooCommerce: disconnect deletes the webhooks we registered", async () => {
  const { calls } = stubHttp(() => ({ data: {} }));
  await new WooCommerceAdapter(wooContext({ webhookIds: ["101", "102"] })).disconnect();

  const deletes = calls.filter((c) => c.method === "DELETE");
  assert.equal(deletes.length, 2);
  assert.ok(deletes[0].url?.endsWith("/webhooks/101"));
  assert.equal(deletes[0].params?.force, true);
});

test("WooCommerce: a store that has gone offline can still be disconnected locally", async () => {
  stubHttp(() => ({ throws: new Error("ECONNREFUSED") }));
  // Must not throw — the seller has to be able to disconnect a dead store.
  await new WooCommerceAdapter(wooContext({ webhookIds: ["101"] })).disconnect();
});

test("WooCommerce: paginates until the last page", async () => {
  const pages: Record<number, unknown[]> = { 1: [WOO_ORDER, WOO_ORDER], 2: [WOO_ORDER] };
  stubHttp((call) => ({
    data: pages[Number(call.params?.page ?? 1)] ?? [],
    headers: { "x-wp-totalpages": "2" },
  }));

  const adapter = new WooCommerceAdapter(wooContext());
  const first = await adapter.getOrders({ page: 1, limit: 2 });
  assert.equal(first.orders.length, 2);
  assert.equal(first.hasMore, true);
  assert.equal(first.nextCursor, "2");

  const second = await adapter.getOrders({ page: 2, limit: 2 });
  assert.equal(second.hasMore, false);
  assert.equal(second.nextCursor, null);
});

test("WooCommerce: incremental sync asks only for orders modified since the watermark", async () => {
  const { calls } = stubHttp(() => ({ data: [], headers: { "x-wp-totalpages": "1" } }));
  const since = new Date("2026-08-01T00:00:00Z");
  await new WooCommerceAdapter(wooContext()).getOrders({ updatedAfter: since, page: 1 });

  assert.equal(calls[0].params?.modified_after, "2026-08-01T00:00:00");
  assert.equal(calls[0].params?.dates_are_gmt, true);
});

test("WooCommerce: normalizes an order into the platform-independent shape", () => {
  const order = new WooCommerceAdapter(wooContext()).normalizeOrder(WOO_ORDER);

  assert.equal(order.externalPlatform, "woocommerce");
  assert.equal(order.externalOrderId, "10452");
  assert.equal(order.orderNumber, "10452");
  assert.equal(order.paymentMode, "cod");
  assert.equal(order.paymentStatus, "pending");
  assert.equal(order.totalAmount, 1058);
  assert.equal(order.subtotal, 1000);
  assert.equal(order.shippingAmount, 40);
  assert.equal(order.discountAmount, 50);
  assert.equal(order.cancelled, false);
  assert.equal(order.customer.name, "Asha Verma");
  // Phone is stripped to the 10 digits our order flow expects.
  assert.equal(order.shippingAddress?.phone, "9845012345");
  assert.equal(order.shippingAddress?.addressLine2, "Flat 4");
  assert.equal(order.shippingAddress?.pincode, "560001");
  assert.deepEqual(order.lineItems, [
    { name: "Kurta", sku: "KUR-1", quantity: 2, unitPrice: 500 },
  ]);
  assert.equal(order.updatedAt.toISOString(), "2026-08-02T11:30:00.000Z");
});

test("WooCommerce: prepaid gateways are not mistaken for COD", () => {
  const adapter = new WooCommerceAdapter(wooContext());
  const prepaid = adapter.normalizeOrder({
    ...WOO_ORDER,
    payment_method: "razorpay",
    payment_method_title: "Razorpay",
    date_paid_gmt: "2026-08-01T10:05:00",
  });
  assert.equal(prepaid.paymentMode, "prepaid");
  assert.equal(prepaid.paymentStatus, "paid");
});

test("WooCommerce: cancelled/refunded orders are flagged as cancelled", () => {
  const adapter = new WooCommerceAdapter(wooContext());
  for (const status of ["cancelled", "refunded", "failed", "trash"]) {
    assert.equal(adapter.normalizeOrder({ ...WOO_ORDER, status }).cancelled, true, status);
  }
  assert.equal(adapter.normalizeOrder({ ...WOO_ORDER, status: "on-hold" }).cancelled, false);
});

test("WooCommerce: tracking is written to order meta and an order note", async () => {
  const { calls } = stubHttp(() => ({ data: {} }));

  await new WooCommerceAdapter(wooContext()).updateTracking("10452", {
    trackingNumber: "AWB123",
    trackingCompany: "Delhivery Surface",
    trackingUrl: "https://app.example.test/track?awb=AWB123",
    status: "booked",
  });

  const put = calls.find((c) => c.method === "PUT");
  const meta = (put?.data as { meta_data: Array<{ key: string; value: string }> }).meta_data;
  assert.equal(meta.find((m) => m.key === "_tracking_number")?.value, "AWB123");
  assert.equal(meta.find((m) => m.key === "_tracking_provider")?.value, "Delhivery Surface");
  // A booked shipment must not silently complete the merchant's order.
  assert.equal((put?.data as { status?: string }).status, undefined);

  const note = calls.find((c) => c.url?.endsWith("/notes"));
  assert.match((note?.data as { note: string }).note, /AWB123/);
});

/* ────────────────────────── Shopify adapter ────────────────────────── */

test("Shopify: validateConnection reads the shop profile with the access token", async () => {
  const { calls } = stubHttp(() => ({
    data: { shop: { id: 99, name: "My Shopify Store", currency: "INR", myshopify_domain: "my-store.myshopify.com" } },
  }));

  const info = await new ShopifyAdapter(shopifyContext()).validateConnection();

  assert.equal(info.name, "My Shopify Store");
  assert.equal(info.externalId, "99");
  assert.equal(calls[0].headers?.["X-Shopify-Access-Token"], "shpat_token");
  // The token must never travel in the URL or query string.
  assert.ok(!calls[0].url?.includes("shpat_token"));
});

test("Shopify: a rejected token becomes auth_expired, not invalid_credentials", async () => {
  stubHttp(() => ({ status: 401, data: { errors: "[API] Invalid API key or access token" } }));

  await assert.rejects(
    () => new ShopifyAdapter(shopifyContext()).validateConnection(),
    (err: unknown) => {
      const e = err as InstanceType<typeof StoreIntegrationError>;
      assert.equal(e.code, "auth_expired");
      assert.equal(e.status, 422, "Shopify's 401 must not surface as our 401");
      return true;
    },
  );
});

test("Shopify: registers the required topics and tolerates unsupported optional ones", async () => {
  let id = 200;
  const { calls } = stubHttp((call) => {
    const topic = (call.data as { webhook?: { topic?: string } })?.webhook?.topic;
    if (topic === "app/scopes_update") return { status: 422, data: { errors: "invalid topic" } };
    return { data: { webhook: { id: id++ } } };
  });

  const registered = await new ShopifyAdapter(shopifyContext()).registerWebhooks();
  const topics = registered.map((w) => w.topic);

  for (const required of ["orders/create", "orders/updated", "orders/cancelled", "app/uninstalled"]) {
    assert.ok(topics.includes(required), `missing ${required}`);
  }
  assert.ok(!topics.includes("app/scopes_update"));
  assert.equal((calls[0].data as { webhook: { address: string } }).webhook.address, shopifyContext().webhookUrl);
});

test("Shopify: a rejected required topic fails the connection, saying why", async () => {
  // Shopify's actual refusal for order topics when protected customer data
  // hasn't been approved — the reason has to survive into our error, or the
  // seller is told only that "something was rejected".
  stubHttp(() => ({
    status: 403,
    data: {
      errors:
        "You do not have permission to create or update webhooks with orders/create topic. This topic contains protected customer data.",
    },
  }));

  await assert.rejects(
    () => new ShopifyAdapter(shopifyContext()).registerWebhooks(),
    (err: unknown) => {
      const e = err as InstanceType<typeof StoreIntegrationError>;
      assert.equal(e.code, "webhook_registration_failed");
      assert.match(e.message, /orders\/create/);
      assert.match(e.message, /protected customer data/);
      return true;
    },
  );
});

test("Shopify: cursor pagination follows the Link header", async () => {
  const next = "https://my-store.myshopify.com/admin/api/2024-10/orders.json?page_info=abc&limit=50";
  const { calls } = stubHttp((call) => {
    const headers: Record<string, string> = call.url?.includes("page_info=abc")
      ? {}
      : { link: `<${next}>; rel="next"` };
    return { data: { orders: [SHOPIFY_ORDER] }, headers };
  });

  const adapter = new ShopifyAdapter(shopifyContext());
  const first = await adapter.getOrders({ updatedAfter: new Date("2026-08-01T00:00:00Z"), limit: 50 });
  assert.equal(first.hasMore, true);
  assert.equal(first.nextCursor, next);
  assert.equal(calls[0].params?.updated_at_min, "2026-08-01T00:00:00.000Z");

  const second = await adapter.getOrders({ cursor: first.nextCursor!, limit: 50 });
  assert.equal(second.hasMore, false);
  // Cursor pages must be requested by URL with no extra filters attached.
  assert.equal(calls[1].url, next);
  assert.equal(calls[1].params, undefined);
});

test("Shopify: initial reconciliation uses created date and unfulfilled filter", async () => {
  const { calls } = stubHttp(() => ({ data: { orders: [] }, headers: {} }));
  const adapter = new ShopifyAdapter(shopifyContext());
  await adapter.getOrders({
    createdAfter: new Date("2026-09-08T00:00:00Z"),
    unfulfilledOnly: true,
    limit: 50,
  });

  assert.equal(calls[0].params?.created_at_min, "2026-09-08T00:00:00.000Z");
  assert.equal(calls[0].params?.fulfillment_status, "unfulfilled");
  assert.equal(calls[0].params?.order, "created_at asc");
  assert.equal(calls[0].params?.updated_at_min, undefined);
});

test("parseNextLink only returns the rel=next URL", () => {
  const header =
    '<https://shop/admin/api/2024-10/orders.json?page_info=prev>; rel="previous", ' +
    '<https://shop/admin/api/2024-10/orders.json?page_info=next>; rel="next"';
  assert.equal(parseNextLink(header), "https://shop/admin/api/2024-10/orders.json?page_info=next");
  assert.equal(parseNextLink('<https://shop/x>; rel="previous"'), null);
  assert.equal(parseNextLink(undefined), null);
});

test("Shopify: normalizes an order into the same shape as WooCommerce", () => {
  const order = new ShopifyAdapter(shopifyContext()).normalizeOrder(SHOPIFY_ORDER);

  assert.equal(order.externalPlatform, "shopify");
  assert.equal(order.externalOrderId, "5001");
  assert.equal(order.orderNumber, "#1002");
  assert.equal(order.paymentMode, "cod");
  assert.equal(order.totalAmount, 1058);
  assert.equal(order.shippingAmount, 40);
  assert.equal(order.discountAmount, 50);
  assert.equal(order.weightGrams, 800);
  assert.equal(order.cancelled, false);
  assert.equal(order.shippingAddress?.phone, "9845012345");
  assert.equal(order.shippingAddress?.state, "Karnataka");
  assert.deepEqual(order.lineItems[0], {
    name: "Kurta",
    sku: "KUR-1",
    quantity: 2,
    unitPrice: 500,
    weightGrams: 400,
  });
});

test("Shopify: a cancelled order is flagged, and card payments are prepaid", () => {
  const adapter = new ShopifyAdapter(shopifyContext());
  const cancelled = adapter.normalizeOrder({
    ...SHOPIFY_ORDER,
    cancelled_at: "2026-08-03T09:00:00+05:30",
    gateway: "shopify_payments",
    payment_gateway_names: ["shopify_payments"],
  });
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.orderStatus, "cancelled");
  assert.equal(cancelled.paymentMode, "prepaid");
});

test("Shopify: partially paid orders are always COD", () => {
  const adapter = new ShopifyAdapter(shopifyContext());
  const partiallyPaid = adapter.normalizeOrder({
    ...SHOPIFY_ORDER,
    financial_status: "partially_paid",
    total_outstanding: "800.00",
    gateway: "Gokwik PPCOD",
    payment_gateway_names: ["Gokwik PPCOD"],
  });
  assert.equal(partiallyPaid.paymentStatus, "partially_paid");
  assert.equal(partiallyPaid.paymentMode, "cod");
  assert.equal(partiallyPaid.totalAmount, 1058);
  assert.equal(partiallyPaid.collectableAmount, 800);
});

test("Shopify: tracking creates a fulfillment against the open fulfillment order", async () => {
  const { calls } = stubHttp((call) => {
    if (call.url?.endsWith("/graphql.json")) {
      if (String((call.data as { query?: string })?.query ?? "").includes("FulfillmentEventList")) {
        return { data: { data: { fulfillment: { deliveredAt: null, events: { nodes: [] } } } } };
      }
      return { data: { data: { fulfillmentEventCreate: { fulfillmentEvent: { id: "gid://shopify/FulfillmentEvent/1" }, userErrors: [] } } } };
    }
    if (call.url?.includes("/fulfillment_orders.json")) {
      return { data: { fulfillment_orders: [{ id: 777, status: "open" }] } };
    }
    return { data: { fulfillment: { id: 888 } } };
  });

  await new ShopifyAdapter(shopifyContext()).updateTracking("5001", {
    trackingNumber: "AWB123",
    trackingCompany: "Delhivery Surface",
    trackingUrl: "https://app.example.test/track?awb=AWB123",
    status: "booked",
  });

  const create = calls.find((c) => c.url?.endsWith("/fulfillments.json"));
  const body = (create?.data as { fulfillment: Record<string, unknown> }).fulfillment;
  assert.deepEqual(body.line_items_by_fulfillment_order, [{ fulfillment_order_id: 777 }]);
  assert.deepEqual(body.tracking_info, {
    number: "AWB123",
    company: "Delhivery Surface",
    url: "https://app.example.test/track?awb=AWB123",
  });
  assert.equal(body.notify_customer, true, "normal first shipment confirmation remains enabled");
});

test("Shopify: an already-fulfilled order gets its tracking updated instead", async () => {
  const { calls } = stubHttp((call) => {
    if (call.url?.endsWith("/graphql.json")) {
      if (String((call.data as { query?: string })?.query ?? "").includes("FulfillmentEventList")) {
        return { data: { data: { fulfillment: { deliveredAt: null, events: { nodes: [] } } } } };
      }
      return { data: { data: { fulfillmentEventCreate: { fulfillmentEvent: { id: "gid://shopify/FulfillmentEvent/1" }, userErrors: [] } } } };
    }
    if (call.url?.includes("/fulfillment_orders.json")) {
      return { data: { fulfillment_orders: [{ id: 777, status: "closed" }] } };
    }
    if (call.url?.endsWith("/fulfillments.json")) return { data: { fulfillments: [{ id: 888 }] } };
    return { data: {} };
  });

  await new ShopifyAdapter(shopifyContext()).updateTracking("5001", {
    trackingNumber: "AWB999",
    trackingCompany: "Delhivery Surface",
    status: "in_transit",
  });

  assert.ok(calls.some((c) => c.url?.endsWith("/fulfillments/888/update_tracking.json")));
  const tracking = calls.find((c) => c.url?.endsWith("/update_tracking.json"));
  assert.equal((tracking?.data as any).fulfillment.notify_customer, false,
    "status updates must never resend the shipping confirmation email");
});

test("Shopify: unchanged tracking is not reposted, but genuine status events still sync", async () => {
  const { calls } = stubHttp((call) => {
    if (call.url?.endsWith("/fulfillment_orders.json")) return { data: { fulfillment_orders: [] } };
    if (call.url?.endsWith("/fulfillments.json")) return { data: { fulfillments: [{
      id: 888, tracking_number: "AWB999", tracking_company: "Delhivery Surface", tracking_url: "https://track.test/AWB999",
    }] } };
    if (String((call.data as any)?.query).includes("FulfillmentEventList")) {
      return { data: { data: { fulfillment: { events: { nodes: [] } } } } };
    }
    return { data: { data: { fulfillmentEventCreate: { fulfillmentEvent: { id: "event-1" }, userErrors: [] } } } };
  });
  await new ShopifyAdapter(shopifyContext({ settings: { notifyCustomer: true } })).updateTracking("5001", {
    trackingNumber: "AWB999", trackingCompany: "Delhivery Surface", trackingUrl: "https://track.test/AWB999",
    status: "out_for_delivery", eventTimestamp: new Date("2026-11-29T05:11:35Z"), notifyCustomer: true,
  });
  assert.ok(!calls.some((c) => c.url?.endsWith("/update_tracking.json")));
  assert.ok(calls.some((c) => String((c.data as any)?.query).includes("mutation fulfillmentEventCreate")));
});

test("Shopify: changed tracking is repaired silently even with an explicit notification override", async () => {
  const { calls } = stubHttp((call) => {
    if (call.url?.endsWith("/fulfillment_orders.json")) return { data: { fulfillment_orders: [] } };
    if (call.url?.endsWith("/fulfillments.json")) return { data: { fulfillments: [{ id: 888, tracking_number: "OLD" }] } };
    if (String((call.data as any)?.query).includes("FulfillmentEventList")) {
      return { data: { data: { fulfillment: { events: { nodes: [{ status: "DELIVERED" }] }, deliveredAt: "2026-11-29T11:00:00Z" } } } };
    }
    return { data: {} };
  });
  await new ShopifyAdapter(shopifyContext({ settings: { notifyCustomer: true } })).updateTracking("5001", {
    trackingNumber: "NEW", trackingCompany: "Delhivery Surface", status: "delivered", notifyCustomer: true,
  });
  const update = calls.find((c) => c.url?.endsWith("/update_tracking.json"));
  assert.equal((update?.data as any).fulfillment.notify_customer, false);
  assert.equal((update?.data as any).fulfillment.tracking_info.number, "NEW");
  assert.ok(!calls.some((c) => String((c.data as any)?.query).includes("mutation fulfillmentEventCreate")));
});

test("Shopify: concurrent adapters serialize the same order and emit one milestone event", async () => {
  const events: Array<{ status: string; happenedAt: string }> = [];
  const { calls } = stubHttp((call) => {
    if (call.url?.endsWith("/fulfillment_orders.json")) return { data: { fulfillment_orders: [] } };
    if (call.url?.endsWith("/fulfillments.json")) return { data: { fulfillments: [{
      id: 888, tracking_number: "AWB999", tracking_company: "Courier",
    }] } };
    if (String((call.data as any)?.query).includes("FulfillmentEventList")) {
      return { data: { data: { fulfillment: { events: { nodes: [...events] } } } } };
    }
    const event = (call.data as any).variables.fulfillmentEvent;
    events.push({ status: event.status, happenedAt: event.happenedAt });
    return { data: { data: { fulfillmentEventCreate: { fulfillmentEvent: { id: "event-1" }, userErrors: [] } } } };
  });
  const update = { trackingNumber: "AWB999", trackingCompany: "Courier", status: "out_for_delivery",
    eventTimestamp: new Date("2026-11-29T05:11:35Z") };
  await Promise.all(Array.from({ length: 5 }, () => new ShopifyAdapter(shopifyContext()).updateTracking("5001", update)));
  assert.equal(events.length, 1);
  assert.ok(!calls.some((c) => c.url?.endsWith("/update_tracking.json")));
});

test("Shopify: an existing Delivered event is not duplicated", async () => {
  const { calls } = stubHttp((call) => {
    if (call.url?.endsWith("/graphql.json")) {
      return {
        data: {
          data: {
            fulfillment: {
              deliveredAt: "2026-11-02T04:35:02Z",
              events: { nodes: [{ status: "DELIVERED", happenedAt: "2026-11-02T04:35:02Z" }] },
            },
          },
        },
      };
    }
    if (call.url?.includes("/fulfillment_orders.json")) {
      return { data: { fulfillment_orders: [{ id: 777, status: "closed" }] } };
    }
    if (call.url?.endsWith("/fulfillments.json")) return { data: { fulfillments: [{ id: 888 }] } };
    return { data: {} };
  });

  await new ShopifyAdapter(shopifyContext()).updateTracking("5001", {
    trackingNumber: "AWB999",
    trackingCompany: "Delhivery Surface",
    status: "delivered",
    eventTimestamp: new Date("2026-11-02T04:35:02Z"),
    notifyCustomer: false,
  });

  const graphCalls = calls.filter((call) => call.url?.endsWith("/graphql.json"));
  assert.equal(graphCalls.length, 1);
  assert.match(String((graphCalls[0]?.data as { query?: string })?.query), /FulfillmentEventList/);
  const trackingCall = calls.find((call) => call.url?.endsWith("/fulfillments/888/update_tracking.json"));
  assert.equal((trackingCall?.data as { fulfillment?: { notify_customer?: boolean } })?.fulfillment?.notify_customer, false);
});

test("Shopify: a cancelled shipment leaves a note, it never cancels the merchant's order", async () => {
  const { calls } = stubHttp(() => ({ data: {} }));

  await new ShopifyAdapter(shopifyContext()).updateTracking("5001", {
    trackingNumber: "AWB123",
    trackingCompany: "Delhivery Surface",
    status: "cancelled",
  });

  assert.ok(!calls.some((c) => c.url?.includes("/cancel.json")));
  const put = calls.find((c) => c.method === "PUT");
  assert.match((put?.data as { order: { note: string } }).order.note, /Shipment cancelled/);
});

test("Shopify: a missing access token is a reauth error, not a crash", async () => {
  await assert.rejects(
    () => new ShopifyAdapter(shopifyContext({ credentials: {} })).validateConnection(),
    (err: unknown) => {
      assert.equal((err as InstanceType<typeof StoreIntegrationError>).code, "auth_expired");
      return true;
    },
  );
});

/* ─────────────────── Shopify client credentials grant ─────────────── */

test("the grant is a form post carrying the client credentials", async () => {
  const { calls } = stubHttp(() => ({
    data: { access_token: "shpat_minted", scope: "read_orders", expires_in: 86399 },
  }));

  const minted = await mintAccessToken({
    shop: "my-store.myshopify.com",
    clientId: "client-id",
    clientSecret: "shpss_secret",
  });

  assert.equal(minted.accessToken, "shpat_minted");
  assert.ok(minted.expiresAt > Date.now() + 86_000_000);
  assert.equal(calls[0].url, "https://my-store.myshopify.com/admin/oauth/access_token");
  assert.equal(calls[0].headers?.["Content-Type"], "application/x-www-form-urlencoded");
  assert.match(String(calls[0].data), /grant_type=client_credentials/);
});

test("Shopify's own reason for refusing the grant reaches the seller", async () => {
  // The generic "check three things" message sent people hunting; Shopify names
  // the problem, so each known code maps to the single action that fixes it.
  const cases: Array<[string, RegExp]> = [
    ["app_not_installed", /isn't installed on my-store\.myshopify\.com/],
    ["invalid_client", /same app's Settings → Credentials/],
    ["invalid_grant", /same Shopify organization/],
    ["unsupported_grant_type", /Create the app in the Dev Dashboard/],
  ];

  for (const [error, expected] of cases) {
    stubHttp(() => ({ status: 400, data: { error, error_description: "…" } }));
    await assert.rejects(
      () =>
        mintAccessToken({
          shop: "my-store.myshopify.com",
          clientId: "client-id",
          clientSecret: "shpss_secret",
        }),
      (err: unknown) => {
        const e = err as InstanceType<typeof StoreIntegrationError>;
        assert.equal(e.code, "invalid_credentials");
        assert.equal(e.status, 422, "a store's refusal is not our 401");
        assert.match(e.message, expected, error);
        return true;
      },
    );
  }
});

test("an unknown grant error falls back to Shopify's description", async () => {
  stubHttp(() => ({
    status: 400,
    data: { error: "something_new", error_description: "Shop is frozen." },
  }));

  await assert.rejects(
    () =>
      mintAccessToken({ shop: "my-store.myshopify.com", clientId: "a", clientSecret: "b" }),
    (err: unknown) => {
      assert.match((err as Error).message, /Shop is frozen\./);
      return true;
    },
  );
});
