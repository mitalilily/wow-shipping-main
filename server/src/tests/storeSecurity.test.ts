import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";

process.env.JWT_SECRET ??= "test-jwt-secret-for-store-integrations";
process.env.STORE_CREDENTIALS_KEY ??= crypto.randomBytes(32).toString("hex");
process.env.SHOPIFY_API_KEY ??= "test-api-key";
process.env.SHOPIFY_API_SECRET ??= "test-api-secret";

const { encryptJson, decryptJson, encryptSecret, decryptSecret, isEncrypted, safeCompare } =
  await import("../utils/secretBox.js");
const { verifyWooSignature, verifyShopifySignature } = await import(
  "../services/stores/webhooks.js"
);
const { normalizeStoreUrl, storeHost, buildWebhookUrl } = await import(
  "../services/stores/integration.js"
);
const { signOAuthState, verifyOAuthState } = await import("../services/stores/shopifyOAuth.js");

/* ─────────────────────── Credential encryption ─────────────────────── */

test("credentials round-trip through encryption", () => {
  const creds = { consumerKey: "ck_abc", consumerSecret: "cs_secret", webhookSecret: "whs" };
  const stored = encryptJson(creds);

  assert.ok(isEncrypted(stored));
  // The plaintext secret must not be readable in the stored value.
  assert.ok(!stored.includes("cs_secret"));
  assert.deepEqual(decryptJson<typeof creds>(stored), creds);
});

test("a tampered ciphertext fails closed rather than returning garbage", () => {
  const stored = encryptSecret("shpat_supersecret");
  const parts = stored.split(".");
  // Flip a byte in the ciphertext.
  const ct = Buffer.from(parts[3], "base64");
  ct[0] ^= 0xff;
  const tampered = [parts[0], parts[1], parts[2], ct.toString("base64")].join(".");

  assert.throws(() => decryptSecret(tampered));
  assert.equal(decryptJson(tampered), null);
});

test("legacy plaintext JSON still decodes (pre-encryption rows)", () => {
  assert.deepEqual(decryptJson<{ a: number }>('{"a":1}'), { a: 1 });
});

test("safeCompare rejects different-length and mismatched digests", () => {
  const a = crypto.randomBytes(32).toString("hex");
  assert.ok(safeCompare(a, a));
  assert.ok(!safeCompare(a, crypto.randomBytes(32).toString("hex")));
  assert.ok(!safeCompare(a, crypto.randomBytes(16).toString("hex")));
  assert.ok(!safeCompare(a, ""));
});

/* ────────────────────── Webhook signature checks ───────────────────── */

test("WooCommerce webhook signature is verified against the raw body", () => {
  const secret = "woo-webhook-secret";
  const body = JSON.stringify({ id: 10452, status: "processing" });
  const signature = crypto.createHmac("sha256", secret).update(body).digest("base64");

  assert.ok(verifyWooSignature(body, signature, secret));
  // Wrong secret, wrong body, and missing signature all fail.
  assert.ok(!verifyWooSignature(body, signature, "other-secret"));
  assert.ok(!verifyWooSignature(`${body} `, signature, secret));
  assert.ok(!verifyWooSignature(body, undefined, secret));
  assert.ok(!verifyWooSignature(body, "not-a-signature", secret));
});

test("Shopify webhook HMAC is verified with the app secret", () => {
  const appSecret = "shopify-app-secret";
  const body = Buffer.from(JSON.stringify({ id: 5001, name: "#1002" }));
  const signature = crypto.createHmac("sha256", appSecret).update(body).digest("base64");

  assert.ok(verifyShopifySignature(body, signature, appSecret));
  assert.ok(!verifyShopifySignature(body, signature, "wrong-secret"));
  assert.ok(!verifyShopifySignature(Buffer.from("{}"), signature, appSecret));
  assert.ok(!verifyShopifySignature(body, undefined, appSecret));
});

/* ───────────────────────── URL normalization ───────────────────────── */

test("store URLs are canonicalized and forced to HTTPS", () => {
  assert.equal(normalizeStoreUrl("woocommerce", "mystore.com"), "https://mystore.com");
  assert.equal(normalizeStoreUrl("woocommerce", "http://mystore.com/"), "https://mystore.com");
  assert.equal(normalizeStoreUrl("woocommerce", "https://mystore.com/shop/"), "https://mystore.com/shop");
  // Local dev keeps http so a localhost store can still be connected.
  assert.equal(normalizeStoreUrl("woocommerce", "http://localhost:8080"), "http://localhost:8080");
  assert.equal(storeHost("https://mystore.com"), "mystore.com");
});

test("Shopify only accepts a permanent myshopify domain", () => {
  assert.equal(
    normalizeStoreUrl("shopify", "my-store.myshopify.com"),
    "https://my-store.myshopify.com",
  );
  assert.throws(() => normalizeStoreUrl("shopify", "my-store.com"));
  assert.throws(() => normalizeStoreUrl("woocommerce", ""));
});

test("webhook URLs are namespaced per platform and integration", () => {
  const url = buildWebhookUrl("shopify", "11111111-2222-3333-4444-555555555555");
  assert.match(url, /\/api\/store-webhooks\/shopify\/11111111-2222-3333-4444-555555555555$/);
});

/* ───────────────────────────── OAuth state ─────────────────────────── */

test("OAuth state proves which seller started the install", () => {
  const state = signOAuthState({ userId: "seller-1", shop: "my-store.myshopify.com" });
  const decoded = verifyOAuthState(state);

  assert.equal(decoded?.userId, "seller-1");
  assert.equal(decoded?.shop, "my-store.myshopify.com");
});

test("a tampered or missing OAuth state is rejected", () => {
  const state = signOAuthState({ userId: "seller-1", shop: "my-store.myshopify.com" });

  assert.equal(verifyOAuthState(undefined), null);
  assert.equal(verifyOAuthState("garbage"), null);
  // Same payload, different signature.
  assert.equal(verifyOAuthState(`${state.slice(0, -3)}aaa`), null);
});

test("an OAuth state signed with another secret is rejected", async () => {
  const jwt = (await import("jsonwebtoken")).default;
  const forged = jwt.sign(
    { userId: "attacker", shop: "victim.myshopify.com", nonce: "x" },
    "not-our-secret",
    { expiresIn: 600 },
  );
  assert.equal(verifyOAuthState(forged), null);
});
