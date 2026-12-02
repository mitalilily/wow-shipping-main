import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import axios from "axios";

/**
 * Database-backed behaviour: idempotency, seller isolation, multi-store, and
 * the shipment → store write-back.
 *
 * Needs a scratch Postgres — NEVER the production URL from .env. Run with:
 *
 *   createdb wowshipping_store_test
 *   TEST_DATABASE_URL=postgres://localhost/wowshipping_store_test npm run db:migrate
 *   npm run test:db
 *
 * Without TEST_DATABASE_URL the whole file skips rather than silently passing.
 */

const TEST_DB = process.env.TEST_DATABASE_URL;
const skip = TEST_DB ? false : "TEST_DATABASE_URL is not set";

process.env.JWT_SECRET ??= "test-jwt-secret-for-store-integrations";
process.env.STORE_CREDENTIALS_KEY ??= crypto.randomBytes(32).toString("hex");
process.env.SHOPIFY_API_SECRET ??= "test-api-secret";
if (TEST_DB) process.env.DATABASE_URL = TEST_DB;

if (!skip) {
  // `db` is assigned inside connectDB(), so bind it *after* connecting —
  // destructuring the module at import time would capture `undefined`.
  const dbModule = await import("../config/db.js");
  const { connectDB, disconnectDB } = dbModule;
  const schema = await import("../db/schema.js");
  const { encryptJson } = await import("../utils/secretBox.js");
  const { importNormalizedOrder } = await import("../services/stores/orderImport.js");
  const { getOwnedIntegration, disconnectIntegration, listIntegrations, readCredentials, serializeIntegration } =
    await import("../services/stores/integration.js");
  const { receiveStoreWebhook } = await import("../services/stores/webhooks.js");
  const { connectShopifyWithToken } = await import("../services/stores/shopifyToken.js");
  const { ensureAccessToken } = await import("../services/stores/shopifyClientCredentials.js");
  const { notifyStoreOfShipment } = await import("../services/stores/tracking.js");
  const { StoreIntegrationError } = await import("../services/stores/types.js");
  const { WooCommerceAdapter } = await import("../services/stores/WooCommerceAdapter.js");
  const { eq, inArray } = await import("drizzle-orm");

  await connectDB();
  const db = dbModule.db;

  const { orders, storeIntegrations, storeOrders, storeWebhookEvents, users } = schema;

  const stamp = Date.now();
  const sellerA = `seller-a-${stamp}`;
  const sellerB = `seller-b-${stamp}`;
  const createdUserIds: string[] = [];

  async function makeSeller(tagName: string): Promise<string> {
    const [row] = await db
      .insert(users)
      .values({
        email: `${tagName}@example.test`,
        phone: `9${String(stamp).slice(-9)}${createdUserIds.length}`,
        name: tagName,
        role: "user",
      })
      .returning({ id: users.id });
    createdUserIds.push(row.id);
    return row.id;
  }

  async function makeIntegration(
    userId: string,
    opts: { platform?: "woocommerce" | "shopify"; storeUrl: string; webhookSecret?: string },
  ) {
    const [row] = await db
      .insert(storeIntegrations)
      .values({
        userId,
        platform: opts.platform ?? "woocommerce",
        name: opts.storeUrl,
        storeUrl: opts.storeUrl,
        status: "active",
        credentials: encryptJson({
          consumerKey: "ck_test",
          consumerSecret: "cs_test",
          webhookSecret: opts.webhookSecret ?? "whs_test",
          accessToken: "shpat_token",
          shopDomain: opts.storeUrl.replace(/^https?:\/\//, ""),
        }),
      })
      .returning();
    return row;
  }

  function normalizedOrder(integrationId: string, externalOrderId: string, over: Record<string, unknown> = {}) {
    const ctx = {
      id: integrationId,
      userId: "unused",
      platform: "woocommerce" as const,
      name: "s",
      storeUrl: "https://mystore.test",
      credentials: {},
      settings: {},
      storeInfo: {},
      webhookIds: [],
      webhookUrl: "https://api.test/hook",
    };
    return new WooCommerceAdapter(ctx).normalizeOrder({
      id: externalOrderId,
      number: `SO-${externalOrderId}`,
      status: "processing",
      currency: "INR",
      date_created_gmt: "2026-08-01T10:00:00",
      date_modified_gmt: "2026-08-02T11:30:00",
      total: "1058.00",
      payment_method: "cod",
      billing: {
        first_name: "Asha",
        last_name: "Verma",
        address_1: "12 MG Road",
        city: "Bengaluru",
        state: "KA",
        postcode: "560001",
        country: "IN",
        phone: "9845012345",
        email: "asha@example.test",
      },
      shipping: {
        first_name: "Asha",
        last_name: "Verma",
        address_1: "12 MG Road",
        city: "Bengaluru",
        state: "KA",
        postcode: "560001",
        country: "IN",
      },
      line_items: [{ name: "Kurta", sku: "KUR-1", quantity: 2, price: 500, subtotal: "1000.00" }],
      ...over,
    });
  }

  test.after(async () => {
    // Cascades clear integrations, links, events and orders.
    if (createdUserIds.length) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await disconnectDB();
  });

  /* ─────────────────────── Idempotent order import ─────────────────── */

  test("the same external order never creates two internal orders", async () => {
    const userId = await makeSeller(sellerA);
    const integration = await makeIntegration(userId, { storeUrl: `https://dupe-${stamp}.test` });

    const first = await importNormalizedOrder(integration, normalizedOrder(integration.id, "10452"));
    const second = await importNormalizedOrder(integration, normalizedOrder(integration.id, "10452"));

    assert.equal(first.action, "created");
    assert.notEqual(second.action, "created");

    const links = await db
      .select()
      .from(storeOrders)
      .where(eq(storeOrders.integrationId, integration.id));
    assert.equal(links.length, 1);

    const rows = await db.select().from(orders).where(eq(orders.userId, userId));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "ready_to_ship");
    assert.equal(rows[0].paymentMode, "cod");
    assert.equal(Number(rows[0].codAmount), 1058);
  });

  test("concurrent imports of one order (webhook racing a sync) produce one order", async () => {
    const userId = await makeSeller(`${sellerA}-race`);
    const integration = await makeIntegration(userId, { storeUrl: `https://race-${stamp}.test` });

    const results = await Promise.all([
      importNormalizedOrder(integration, normalizedOrder(integration.id, "777")),
      importNormalizedOrder(integration, normalizedOrder(integration.id, "777")),
      importNormalizedOrder(integration, normalizedOrder(integration.id, "777")),
    ]);

    assert.equal(results.filter((r) => r.action === "created").length, 1);
    const rows = await db.select().from(orders).where(eq(orders.userId, userId));
    assert.equal(rows.length, 1);
  });

  test("a store order number that clashes with an existing order is suffixed, not dropped", async () => {
    const userId = await makeSeller(`${sellerA}-clash`);
    const integration = await makeIntegration(userId, { storeUrl: `https://clash-${stamp}.test` });

    // The seller already has a manual order numbered SO-900.
    await db.insert(orders).values({ userId, orderId: "SO-900", status: "ready_to_ship" });

    const result = await importNormalizedOrder(integration, normalizedOrder(integration.id, "900"));
    assert.equal(result.action, "created");

    const rows = await db.select().from(orders).where(eq(orders.userId, userId));
    assert.equal(rows.length, 2);
    assert.ok(rows.some((r) => r.orderId === "SO-900-WOO1"));
  });

  test("an order cancelled at the store withdraws its un-booked draft", async () => {
    const userId = await makeSeller(`${sellerA}-cancel`);
    const integration = await makeIntegration(userId, { storeUrl: `https://cancel-${stamp}.test` });

    await importNormalizedOrder(integration, normalizedOrder(integration.id, "555"));
    await importNormalizedOrder(
      integration,
      normalizedOrder(integration.id, "555", { status: "cancelled", date_modified_gmt: "2026-08-03T09:00:00" }),
    );

    const rows = await db.select().from(orders).where(eq(orders.userId, userId));
    assert.equal(rows.length, 1);
    assert.ok(rows[0].deletedAt, "cancelled draft should be withdrawn");
  });

  test("a booked order is never rewritten by a later store update", async () => {
    const userId = await makeSeller(`${sellerA}-booked`);
    const integration = await makeIntegration(userId, { storeUrl: `https://booked-${stamp}.test` });

    const created = await importNormalizedOrder(integration, normalizedOrder(integration.id, "321"));
    await db
      .update(orders)
      .set({ status: "booked", awb: `AWB-${stamp}` })
      .where(eq(orders.id, created.internalOrderId!));

    const again = await importNormalizedOrder(
      integration,
      normalizedOrder(integration.id, "321", {
        date_modified_gmt: "2026-08-05T09:00:00",
        billing: { first_name: "Someone", last_name: "Else", address_1: "New address", city: "Delhi", state: "DL", postcode: "110001", country: "IN", phone: "9000000000" },
      }),
    );

    assert.equal(again.action, "skipped");
    assert.equal(again.reason, "already_booked");
    const row = await db.query.orders.findFirst({ where: eq(orders.id, created.internalOrderId!) });
    assert.equal(row?.status, "booked");
    assert.equal((row?.customer as { name?: string })?.name, "Asha Verma");
  });

  /* ───────────────────────── Seller isolation ──────────────────────── */

  test("a seller cannot read another seller's integration", async () => {
    const a = await makeSeller(`${sellerA}-iso`);
    const b = await makeSeller(`${sellerB}-iso`);
    const integrationA = await makeIntegration(a, { storeUrl: `https://iso-a-${stamp}.test` });

    await assert.rejects(
      () => getOwnedIntegration(b, integrationA.id),
      (err: unknown) => {
        assert.ok(err instanceof StoreIntegrationError);
        // 404, not 403 — we don't confirm the id exists.
        assert.equal((err as InstanceType<typeof StoreIntegrationError>).status, 404);
        return true;
      },
    );

    assert.equal((await listIntegrations(b)).length, 0);
  });

  test("a seller cannot disconnect another seller's store", async () => {
    const a = await makeSeller(`${sellerA}-iso2`);
    const b = await makeSeller(`${sellerB}-iso2`);
    const integrationA = await makeIntegration(a, { storeUrl: `https://iso2-a-${stamp}.test` });

    await assert.rejects(() => disconnectIntegration(b, integrationA.id));
    const still = await getOwnedIntegration(a, integrationA.id);
    assert.equal(still.status, "active");
  });

  /* ──────────────────────── Multi-store handling ───────────────────── */

  test("one seller can hold several stores, and disconnecting one leaves the others alone", async () => {
    const userId = await makeSeller(`${sellerA}-multi`);
    const one = await makeIntegration(userId, { storeUrl: `https://multi-1-${stamp}.test` });
    const two = await makeIntegration(userId, { storeUrl: `https://multi-2-${stamp}.test` });
    const three = await makeIntegration(userId, {
      platform: "shopify",
      storeUrl: `https://multi-3-${stamp}.myshopify.com`,
    });

    assert.equal((await listIntegrations(userId)).length, 3);

    // Disconnect the WooCommerce one; its remote teardown fails (store offline)
    // and that must not stop the local disconnect.
    const realRequest = axios.request.bind(axios);
    (axios as unknown as { request: unknown }).request = async () => {
      throw new Error("ECONNREFUSED");
    };
    try {
      await disconnectIntegration(userId, one.id);
    } finally {
      (axios as unknown as { request: unknown }).request = realRequest;
    }

    assert.equal((await getOwnedIntegration(userId, one.id)).status, "disconnected");
    assert.equal((await getOwnedIntegration(userId, one.id)).credentials, null);
    assert.equal((await getOwnedIntegration(userId, two.id)).status, "active");
    assert.equal((await getOwnedIntegration(userId, three.id)).status, "active");
  });

  /* ─────────────────────── Webhook idempotency ─────────────────────── */

  test("a redelivered webhook is recognised and not re-imported", async () => {
    const userId = await makeSeller(`${sellerA}-hook`);
    const integration = await makeIntegration(userId, {
      storeUrl: `https://hook-${stamp}.test`,
      webhookSecret: "hook-secret",
    });

    const payload = {
      id: 24680,
      number: "24680",
      status: "processing",
      currency: "INR",
      total: "500.00",
      payment_method: "cod",
      date_created_gmt: "2026-08-01T10:00:00",
      date_modified_gmt: "2026-08-01T10:00:00",
      billing: { first_name: "Asha", last_name: "V", address_1: "12 MG Road", city: "Bengaluru", state: "KA", postcode: "560001", country: "IN", phone: "9845012345" },
      shipping: { first_name: "Asha", last_name: "V", address_1: "12 MG Road", city: "Bengaluru", state: "KA", postcode: "560001", country: "IN" },
      line_items: [{ name: "Kurta", quantity: 1, price: 500, subtotal: "500.00" }],
    };
    const rawBody = JSON.stringify(payload);
    const signature = crypto.createHmac("sha256", "hook-secret").update(rawBody).digest("base64");
    const headers = {
      "x-wc-webhook-topic": "order.created",
      "x-wc-webhook-delivery-id": `delivery-${stamp}`,
      "x-wc-webhook-signature": signature,
    };

    const first = await receiveStoreWebhook({
      platform: "woocommerce",
      integrationId: integration.id,
      headers,
      rawBody,
      body: payload,
    });
    const second = await receiveStoreWebhook({
      platform: "woocommerce",
      integrationId: integration.id,
      headers,
      rawBody,
      body: payload,
    });

    assert.equal(first.result, "queued");
    assert.equal(second.result, "duplicate");

    const events = await db
      .select()
      .from(storeWebhookEvents)
      .where(eq(storeWebhookEvents.integrationId, integration.id));
    assert.equal(events.length, 1);

    // The queued event is processed on the next tick — let it land.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const rows = await db.select().from(orders).where(eq(orders.userId, userId));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].orderId, "24680");
  });

  test("a webhook with a bad signature is rejected before anything is recorded", async () => {
    const userId = await makeSeller(`${sellerA}-badsig`);
    const integration = await makeIntegration(userId, {
      storeUrl: `https://badsig-${stamp}.test`,
      webhookSecret: "hook-secret",
    });

    await assert.rejects(
      () =>
        receiveStoreWebhook({
          platform: "woocommerce",
          integrationId: integration.id,
          headers: {
            "x-wc-webhook-topic": "order.created",
            "x-wc-webhook-delivery-id": "forged",
            "x-wc-webhook-signature": "ZmFrZQ==",
          },
          rawBody: JSON.stringify({ id: 1 }),
          body: { id: 1 },
        }),
      (err: unknown) => {
        assert.equal((err as InstanceType<typeof StoreIntegrationError>).code, "invalid_signature");
        return true;
      },
    );

    const events = await db
      .select()
      .from(storeWebhookEvents)
      .where(eq(storeWebhookEvents.integrationId, integration.id));
    assert.equal(events.length, 0);
  });

  test("a webhook for an unknown integration id is a 404", async () => {
    await assert.rejects(
      () =>
        receiveStoreWebhook({
          platform: "woocommerce",
          integrationId: "11111111-2222-3333-4444-555555555555",
          headers: {},
          rawBody: "{}",
          body: {},
        }),
      (err: unknown) => {
        assert.equal((err as InstanceType<typeof StoreIntegrationError>).status, 404);
        return true;
      },
    );
  });


  /* ─────────────────── Shopify connect by access token ─────────────── */

  test("client credentials are exchanged for a token, and the secret is kept for webhooks", async () => {
    const userId = await makeSeller(`${sellerA}-cc`);
    const shop = `cc-${stamp}.myshopify.com`;

    const realRequest = axios.request.bind(axios);
    const calls: Array<{ url?: string; data?: unknown; headers?: Record<string, string> }> = [];
    (axios as unknown as { request: unknown }).request = async (config: {
      url?: string;
      data?: unknown;
      headers?: Record<string, string>;
    }) => {
      calls.push(config);
      if (config.url?.endsWith("/admin/oauth/access_token")) {
        return {
          status: 200,
          data: { access_token: "shpat_minted", scope: "read_orders", expires_in: 86399 },
          headers: {},
        };
      }
      if (config.url?.includes("/shop.json")) {
        return { status: 200, data: { shop: { id: 11, name: "CC Store" } }, headers: {} };
      }
      return { status: 200, data: { webhook: { id: 9100 } }, headers: {} };
    };

    let integration;
    try {
      integration = await connectShopifyWithToken({
        userId,
        shop,
        clientId: "0a3c7117dddb95137cbd0bf510cb6fa0",
        clientSecret: "shpss_thesecret",
      });
    } finally {
      (axios as unknown as { request: unknown }).request = realRequest;
    }

    assert.equal(integration.status, "active");

    // The grant is a form post, and it happens before anything else is tried.
    const grant = calls[0];
    assert.equal(grant.url, `https://${shop}/admin/oauth/access_token`);
    assert.match(String(grant.data), /grant_type=client_credentials/);
    assert.match(String(grant.data), /client_secret=shpss_thesecret/);

    // The minted token is what talks to the Admin API.
    const shopCall = calls.find((c) => c.url?.includes("/shop.json"));
    assert.equal(shopCall?.headers?.["X-Shopify-Access-Token"], "shpat_minted");

    const stored = await db.query.storeIntegrations.findFirst({
      where: eq(storeIntegrations.id, integration.id),
    });
    const creds = readCredentials(stored!);
    assert.equal(creds.authMode, "client_credentials");
    assert.equal(creds.clientSecret, "shpss_thesecret");
    // Webhooks are signed with the client secret, so it doubles as apiSecret.
    assert.equal(creds.apiSecret, "shpss_thesecret");
    assert.ok(Number(creds.tokenExpiresAt) > Date.now(), "expiry must be stored for refresh");
    assert.ok(!stored?.credentials?.includes("shpss_thesecret"), "credentials must be encrypted");
  });

  test("an expired token is re-minted before the next call", async () => {
    const userId = await makeSeller(`${sellerA}-refresh`);
    const shop = `refresh-${stamp}.myshopify.com`;
    const [row] = await db
      .insert(storeIntegrations)
      .values({
        userId,
        platform: "shopify",
        name: shop,
        storeUrl: `https://${shop}`,
        status: "active",
        credentials: encryptJson({
          shopDomain: shop,
          clientId: "client-id",
          clientSecret: "shpss_secret",
          accessToken: "shpat_stale",
          // Expired an hour ago.
          tokenExpiresAt: String(Date.now() - 3_600_000),
          authMode: "client_credentials",
        }),
      })
      .returning();

    const realRequest = axios.request.bind(axios);
    const calls: string[] = [];
    (axios as unknown as { request: unknown }).request = async (config: { url?: string }) => {
      calls.push(config.url ?? "");
      if (config.url?.endsWith("/admin/oauth/access_token")) {
        return {
          status: 200,
          data: { access_token: "shpat_fresh", scope: "read_orders", expires_in: 86399 },
          headers: {},
        };
      }
      return { status: 200, data: { shop: { id: 12, name: "Refreshed" } }, headers: {} };
    };

    try {
      const token = await ensureAccessToken(row);
      assert.equal(token, "shpat_fresh");
    } finally {
      (axios as unknown as { request: unknown }).request = realRequest;
    }

    assert.equal(calls.filter((u) => u.endsWith("/admin/oauth/access_token")).length, 1);

    const stored = await db.query.storeIntegrations.findFirst({
      where: eq(storeIntegrations.id, row.id),
    });
    assert.equal(readCredentials(stored!).accessToken, "shpat_fresh");

    // A second call inside the validity window must not mint again.
    let minted = 0;
    (axios as unknown as { request: unknown }).request = async () => {
      minted++;
      return { status: 200, data: { access_token: "shpat_again", expires_in: 86399 }, headers: {} };
    };
    try {
      const cached = await ensureAccessToken(stored!);
      assert.equal(cached, "shpat_fresh");
      assert.equal(minted, 0, "a valid cached token must be reused");
    } finally {
      (axios as unknown as { request: unknown }).request = realRequest;
    }
  });

  test("a token-mode webhook is verified with the store's own secret, not the platform's", async () => {
    const userId = await makeSeller(`${sellerA}-tokenhook`);
    const [integration] = await db
      .insert(storeIntegrations)
      .values({
        userId,
        platform: "shopify",
        name: "token hook store",
        storeUrl: `https://tokenhook-${stamp}.myshopify.com`,
        status: "active",
        credentials: encryptJson({
          accessToken: "shpat_x",
          shopDomain: `tokenhook-${stamp}.myshopify.com`,
          apiSecret: "this-stores-own-secret",
          authMode: "token",
        }),
      })
      .returning();

    const payload = { id: 90210, name: "#5001", currency: "INR", total_price: "100.00" };
    const rawBody = JSON.stringify(payload);
    const sign = (secret: string) =>
      crypto.createHmac("sha256", secret).update(rawBody).digest("base64");

    // Signed with the platform app's secret → rejected.
    await assert.rejects(
      () =>
        receiveStoreWebhook({
          platform: "shopify",
          integrationId: integration.id,
          headers: {
            "x-shopify-topic": "orders/create",
            "x-shopify-webhook-id": `platform-${stamp}`,
            "x-shopify-hmac-sha256": sign(process.env.SHOPIFY_API_SECRET ?? "test-api-secret"),
          },
          rawBody,
          body: payload,
        }),
      (err: unknown) => {
        assert.equal((err as InstanceType<typeof StoreIntegrationError>).code, "invalid_signature");
        return true;
      },
    );

    // Signed with the store's own custom-app secret → accepted.
    const ack = await receiveStoreWebhook({
      platform: "shopify",
      integrationId: integration.id,
      headers: {
        "x-shopify-topic": "orders/create",
        "x-shopify-webhook-id": `own-${stamp}`,
        "x-shopify-hmac-sha256": sign("this-stores-own-secret"),
      },
      rawBody,
      body: payload,
    });
    assert.equal(ack.result, "queued");
  });

  /* ──────────────── Orders already shipped by the seller ───────────── */

  test("an order the store already fulfilled does not become a draft", async () => {
    const userId = await makeSeller(`${sellerA}-fulfilled`);
    const integration = await makeIntegration(userId, {
      storeUrl: `https://fulfilled-${stamp}.test`,
    });

    const result = await importNormalizedOrder(
      integration,
      normalizedOrder(integration.id, "8080", { status: "completed" }),
    );

    assert.equal(result.action, "skipped");
    assert.equal(result.reason, "fulfilled_at_store");

    const rows = await db.select().from(orders).where(eq(orders.userId, userId));
    assert.equal(rows.length, 0, "a shipped order must not land in New Orders");

    // The id is still claimed, so a redelivered webhook can't create one later.
    const link = await db.query.storeOrders.findFirst({
      where: eq(storeOrders.integrationId, integration.id),
    });
    assert.equal(link?.syncStatus, "fulfilled_at_store");
  });

  /* ───────────────── Shipment → originating store push ─────────────── */

  test("a shipment's tracking reaches the store the order came from, and no other", async () => {
    const userId = await makeSeller(`${sellerA}-track`);
    const storeOne = await makeIntegration(userId, { storeUrl: `https://track-1-${stamp}.test` });
    const storeTwo = await makeIntegration(userId, { storeUrl: `https://track-2-${stamp}.test` });

    const imported = await importNormalizedOrder(storeOne, normalizedOrder(storeOne.id, "4242"));
    const orderId = imported.internalOrderId!;
    await db
      .update(orders)
      .set({ status: "booked", awb: `AWB-TRK-${stamp}` })
      .where(eq(orders.id, orderId));
    const order = await db.query.orders.findFirst({ where: eq(orders.id, orderId) });

    const calls: string[] = [];
    const realRequest = axios.request.bind(axios);
    (axios as unknown as { request: unknown }).request = async (config: { url?: string }) => {
      calls.push(config.url ?? "");
      return { status: 200, data: {}, headers: {} };
    };
    try {
      await notifyStoreOfShipment(order!, "booked");
    } finally {
      (axios as unknown as { request: unknown }).request = realRequest;
    }

    assert.ok(calls.length > 0, "tracking should have been pushed");
    assert.ok(calls.every((url) => url.includes(`track-1-${stamp}.test`)));
    assert.ok(!calls.some((url) => url.includes(`track-2-${stamp}.test`)));
    assert.ok(calls.some((url) => url.includes("/orders/4242")));
    void storeTwo;

    const link = await db.query.storeOrders.findFirst({ where: eq(storeOrders.orderId, orderId) });
    assert.ok(link?.trackingPushedAt, "push should be stamped so it isn't repeated");
  });

  test("an order that didn't come from a store is a no-op", async () => {
    const userId = await makeSeller(`${sellerA}-manual`);
    const [manual] = await db
      .insert(orders)
      .values({ userId, orderId: `MANUAL-${stamp}`, status: "booked", awb: `AWB-M-${stamp}` })
      .returning();

    const realRequest = axios.request.bind(axios);
    let called = false;
    (axios as unknown as { request: unknown }).request = async () => {
      called = true;
      return { status: 200, data: {}, headers: {} };
    };
    try {
      await notifyStoreOfShipment(manual, "booked");
    } finally {
      (axios as unknown as { request: unknown }).request = realRequest;
    }
    assert.equal(called, false);
  });
} else {
  test("database-backed store integration tests", { skip }, () => {});
}
