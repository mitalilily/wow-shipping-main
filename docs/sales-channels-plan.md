# Sales Channel Integration Plan — Shopify + WooCommerce

Goal: a seller connects their store once, their orders flow into wowshipping
automatically, they ship them, and the AWB/tracking flows back to the store.
Plus channel-based sign-in ("Continue with Shopify" / WooCommerce).

---

## 1. What already exists today

| Piece | Where | State |
|---|---|---|
| "Login with Shopify" OAuth round-trip | `server/src/config/shopify.ts`, `server/src/services/shopify.ts`, `handleShopifyInstall` / `handleShopifyCallback` in `server/src/controllers/auth.controller.ts`, `GET /api/auth/shopify/install|callback` in `server/src/routes/auth.ts` | Working. HMAC verified, state cookie CSRF, `shop.json` owner-email → find-or-create user (`loginWithShopify` in `server/src/services/auth.ts`) |
| "Continue with Shopify" button | `client/src/components/auth/ShopifyButton.tsx`, gated by `VITE_SHOPIFY_LOGIN_ENABLED` | Working, hidden by default |
| Shopify/Woo logos + marketing copy | `client/src/pages/landing/SalesChannelsPage.tsx`, `BrandLogos.tsx`, `OnboardingPage.tsx` channel picker | Cosmetic only — the onboarding picker stores a label, connects nothing |
| Order creation core | `server/src/services/orderCreation.ts` (`createOrder`), `orderDraft.ts` (`createDraftOrder`, `bulkCreateDraftOrders`, status `ready_to_ship`), `bulkOrderCreation.ts` | Reusable as-is for ingested orders |
| Outbound webhooks + retry worker | `webhooks` / `webhook_deliveries` tables, `services/webhookProcessor.ts`, `services/webhook.ts` | Pattern to copy for the sync queue |
| Cron registry | `server/src/cron/index.ts` (`registerCron`), `trackingCron.ts`, `invoiceCron.ts` | Where the reconcile/retry jobs plug in |
| Inbound webhook receiver pattern | `server/src/routes/courierWebhooks.ts` (unauthenticated, mounted before auth) | Where the Shopify/Woo receivers plug in |

**The critical gap:** the OAuth callback throws the admin access token away after
one `shop.json` read. Nothing is persisted, so there is no "connected store" —
only a login shortcut.

The Shopify backend implementation below belongs to this repository.

---

## 2. Design decisions (read this before coding)

1. **Channel-agnostic from day one.** One `store_connections` table with a
   `platform` discriminator (`shopify` | `woocommerce` | future `amazon`,
   `magento`), and a `ChannelAdapter` interface. Shopify is the first
   implementation; Woo is the second. Do *not* build a `shopify_stores` table —
   we will regret it in a month.
2. **Ingested orders land as drafts, never auto-booked.** Reuse
   `createDraftOrder` with status `ready_to_ship`. The seller picks the courier
   and books, exactly like a manual order. Auto-booking is a later opt-in
   setting, not v1 — a bad rate-rule silently burning wallet balance on every
   Shopify order is the worst possible first bug.
3. **Webhooks for freshness, cron for truth.** Shopify webhooks can be missed
   (delivery is best-effort). A reconcile cron re-pulls the last N hours per
   store and fills gaps, keyed on the external order id.
4. **Idempotency is the whole game.** Unique index on
   `(connection_id, external_order_id)`. Every ingest path — webhook, cron,
   manual "sync now" — goes through the same upsert.
5. **"Login with WooCommerce" does not exist.** WooCommerce is self-hosted
   WordPress; there is no central identity provider. What we can offer:
   (a) WordPress.com OAuth — only works for wordpress.com-hosted stores, small
   slice of the market; (b) the real pattern — the seller signs up normally,
   then connects the store via WooCommerce's `/wc-auth/v1/authorize` key
   handshake. **Recommendation: ship (b) and label the button "Connect
   WooCommerce", not "Login with WooCommerce".** Say this to the client up
   front so the expectation is set.

---

## 3. Data model (new tables in `server/src/db/schema.ts`)

```
store_connections
  id                uuid pk
  user_id           uuid → users.id (cascade)
  platform          varchar(24)        -- 'shopify' | 'woocommerce'
  external_store_id varchar(128)       -- shop.id / site url
  shop_domain       varchar(255)       -- 'acme.myshopify.com' | 'shop.acme.com'
  display_name      text
  access_token      text               -- ENCRYPTED (see §7)
  refresh_token     text               -- ENCRYPTED, woo/consumer_secret reuse
  scopes            jsonb
  status            varchar(24)        -- 'active' | 'revoked' | 'error' | 'paused'
  settings          jsonb              -- auto-sync on/off, default pickup addr,
                                       -- weight fallback, order-status filter,
                                       -- financial-status filter, tag filter
  last_synced_at    timestamptz
  last_error        text
  installed_at / created_at / updated_at
  UNIQUE (platform, shop_domain)       -- one store, one owner
  INDEX (user_id, status)

channel_orders                          -- staging + audit of what came in
  id                  uuid pk
  connection_id       uuid → store_connections.id (cascade)
  user_id             uuid → users.id (cascade)
  external_order_id   varchar(128)
  external_order_name varchar(64)       -- '#1042'
  order_id            uuid → orders.id  -- null until converted to a draft
  raw_payload         jsonb
  sync_status         varchar(24)       -- 'pending'|'imported'|'skipped'|'failed'
  sync_error          text
  placed_at           timestamptz
  created_at / updated_at
  UNIQUE (connection_id, external_order_id)   -- idempotency key
  INDEX (user_id, sync_status, placed_at)

channel_sync_jobs                       -- DB-backed queue, mirrors webhook_deliveries
  id, connection_id, user_id
  job_type      varchar(32)   -- 'backfill'|'order_ingest'|'fulfillment_push'|'reconcile'
  payload       jsonb
  status        varchar(24)   -- 'pending'|'running'|'done'|'failed'
  attempts      integer default 0
  next_retry_at timestamptz
  error         text
  created_at / updated_at
  INDEX (status, next_retry_at)
```

Add to `orders`: `channel` varchar(24) default `'manual'` and
`channel_order_id` uuid → `channel_orders.id`. Everything else already fits —
`items`, `customer`, `deliveryAddress`, `metadata` are all `jsonb`.

Migration: `npx drizzle-kit generate` → new migration file.
⚠️ Migrations `0004` (team members) and `0005` (order drafts) are generated but
**not applied** per project notes — confirm the DB state before adding `0006`.

---

## 4. Phase plan

### Phase 1 — Shopify store connect (foundation)

- `server/src/services/channels/types.ts` — `ChannelAdapter` interface:
  `buildAuthUrl`, `completeAuth`, `fetchOrders(since, cursor)`,
  `normalizeOrder(raw) → DraftOrderInput`, `pushFulfillment(order, awb)`,
  `registerWebhooks`, `verifyWebhook(req)`, `disconnect`.
- `server/src/services/channels/shopify.adapter.ts` — reuses the existing
  `normalizeShopDomain` / `buildAuthorizeUrl` / `verifyOAuthHmac` /
  `exchangeCodeForToken` from `services/shopify.ts` (lift the shared crypto into
  `channels/shopify.http.ts`; keep `services/shopify.ts` as the auth-only shim so
  login keeps working untouched).
- New routes `server/src/routes/channels.ts` → `/api/channels`:
  - `GET  /` list connections for the seller
  - `POST /shopify/connect` → returns authorize URL (auth'd seller, state cookie
    carries `userId` so the callback binds the store to the *logged-in* seller,
    not the shop-owner email)
  - `GET  /shopify/callback` → verify HMAC + state → exchange token → upsert
    `store_connections` → register webhooks → enqueue `backfill` job → redirect
    to `/settings/channels?connected=shopify`
  - `POST /:id/sync` manual sync now · `PATCH /:id` settings · `DELETE /:id`
    disconnect (revoke + mark `revoked`)
- Scopes needed: `read_orders`, `write_orders`, `read_fulfillments`,
  `write_fulfillments`, `read_products`, plus `read_all_orders` (requires
  Shopify approval; without it you only see the last 60 days).
- **Two entry points must both work:** seller-initiated (from our settings page)
  and Shopify-initiated (merchant installs from the App Store → Shopify hits
  `/install?shop=...` with no session). The second path needs the
  "log in or sign up, then bind" branch — that is where the existing
  `loginWithShopify` gets reused.

### Phase 2 — Order ingest

- `POST /api/channel-webhooks/shopify` (mounted next to `courierWebhooks`,
  unauthenticated). **Needs the raw body** for HMAC verification — add an
  `express.raw()` mount for this path only; the global `express.json()` will
  otherwise destroy the signature.
  - Topics: `orders/create`, `orders/updated`, `orders/cancelled`,
    `fulfillments/create`, `app/uninstalled`.
  - Handler does the bare minimum: verify HMAC → insert `channel_orders` row →
    `202` immediately → let the worker do the rest. Shopify times out at 5s.
- `server/src/services/channels/ingest.ts` — normalize → `createDraftOrder`.
  Mapping notes:
  - `line_items[]` → `items`; weight = sum of `grams`/1000, fall back to
    `connection.settings.defaultWeight` when the store has no product weights
    (extremely common — do not let this hard-fail the import).
  - `financial_status: pending` + `gateway: Cash on Delivery` → `paymentMode: cod`,
    `codAmount = total_price`; otherwise `prepaid`, `codAmount 0`.
  - `shipping_address` → `deliveryAddress`; **PIN code validation against the
    `locations` table happens here** — a bad PIN marks the row `failed` with a
    readable error rather than creating a junk draft.
  - `orderId` (our seller-facing id) = external `name` (`#1042`) with a
    `-2`-style suffix on collision, since `orders` has
    `unique(order_id, user_id)`.
- `channel-sync` cron (every 5 min) drains `channel_sync_jobs` with the same
  backoff shape as `webhookProcessor.ts`.
- `channel-reconcile` cron (hourly): for each active connection, pull orders
  updated in the last 6h and upsert — catches missed webhooks.

### Phase 3 — Seller UI

- `client/src/pages/settings/channels/` (register in `settingsConfig.ts`):
  connected-store cards (logo, domain, last sync, order count, Sync now,
  Settings, Disconnect) + a "Connect a store" grid.
- Per-connection settings drawer: auto-import on/off, default pickup address,
  default weight/dimensions, which order statuses to import (paid only? unpaid
  too?), tag/location filters, auto-fulfil push on/off.
- New **Channel Orders** tab inside `OrdersPage` — the imported queue, with the
  failed rows and their error messages visible and a per-row "retry"/"fix &
  import". Sellers must be able to see *why* an order didn't come in.
- Onboarding: make the existing channel picker in `OnboardingPage.tsx` actually
  deep-link into the connect flow instead of just recording a label.

### Phase 4 — Push-back to the store

- On AWB assignment (hook into `orderCreation.ts` after booking succeeds) and on
  tracking transitions (hook into `trackingPoller.ts` / `webhookProcessor.ts`),
  enqueue a `fulfillment_push` job for channel-sourced orders.
- Shopify: create a Fulfillment on the order's fulfillment order with
  `tracking_company`, `tracking_number`, `tracking_url` → the buyer gets
  Shopify's shipping-confirmation email automatically. Cancellation → cancel the
  fulfillment.
- This is the feature merchants actually judge the integration on. Do not skip
  it to "ship faster".

### Phase 5 — WooCommerce

- Adapter via `/wc-auth/v1/authorize?app_name=...&scope=read_write&return_url=...&callback_url=...`
  → Woo POSTs `consumer_key`/`consumer_secret` to our callback → store
  encrypted in the same `store_connections` row shape.
- Orders: `GET /wp-json/wc/v3/orders?after=...&status=processing` (Basic auth
  with the key pair), paginated. Woo webhooks (`order.created`,
  `order.updated`) exist and are HMAC-SHA256 signed with the webhook secret —
  register them via `/wp-json/wc/v3/webhooks`.
- Push-back: `PUT /orders/{id}` with status `completed` + a tracking meta field.
  Tracking is plugin-dependent (WooCommerce Shipment Tracking / AST) — write the
  common meta keys and document the limitation rather than pretending it's
  universal.
- Gotchas to expect: non-HTTPS stores, permalinks disabled (REST 404),
  hosts that strip the Authorization header (fallback to query-string keys),
  no Woo webhook retry.

### Phase 6 — Channel sign-in polish

- Shopify login already works; flip `VITE_SHOPIFY_LOGIN_ENABLED=true` once the
  prod app credentials are in and the redirect URL is whitelisted.
  Post-Phase-1, the login callback should *also* persist the connection when the
  granted scopes include `read_orders`, so "login with Shopify" and "connect my
  store" become one step for App-Store installs.
- WooCommerce: ship as "Connect WooCommerce" (§2.5). If the client insists on a
  login button, WordPress.com OAuth is the only honest option and it covers a
  minority of stores — flag that trade-off before building it.

---

## 5. Shopify App Store requirements (non-negotiable if we list publicly)

Even for a custom/unlisted app these are worth doing; for a listed app they are
mandatory and reviewers check them:

- Three GDPR webhooks: `customers/data_request`, `customers/redact`,
  `shop/redact` — must respond 200 and actually be handled.
- `app/uninstalled` webhook → mark connection `revoked`, stop syncing, keep the
  order history.
- Session-token/embedded-app requirements *only* if we build an embedded admin
  UI. **Recommendation: don't.** Stay a standalone app that redirects out; it
  removes App Bridge, session tokens, and iframe CSP from scope entirely.
- Billing API only if we charge through Shopify — we don't (wallet is ours), so
  skip.
- Mandatory: a privacy policy URL and support contact on the listing.

---

## 6. Environment variables

```
SHOPIFY_API_KEY=            # configure this installation's app
SHOPIFY_API_SECRET=         # exists
SHOPIFY_SCOPES=read_orders,write_orders,read_fulfillments,write_fulfillments,read_products
SHOPIFY_API_VERSION=2025-01
SHOPIFY_REDIRECT_URI=       # must match app settings exactly
SHOPIFY_WEBHOOK_SECRET=     # = API secret for app-created webhooks
CHANNEL_TOKEN_ENC_KEY=      # 32-byte base64, NEW — see §7
WOO_APP_NAME=WOW Shipping
WOO_CALLBACK_URL=
VITE_SHOPIFY_LOGIN_ENABLED=true
VITE_CHANNELS_ENABLED=true  # hides the whole Channels UI until ready
```

## 7. Security notes

- Store tokens **encrypted at rest** (AES-256-GCM via a new
  `server/src/utils/crypto.ts`, key from `CHANNEL_TOKEN_ENC_KEY`). These are
  admin tokens that can read every customer record in the merchant's store —
  plaintext in Postgres is not acceptable.
- Never log tokens, `consumer_secret`, or full webhook bodies.
- Every channel query is scoped by `user_id`; a connection id in a URL is never
  trusted on its own.
- Rate limits: Shopify REST 2 req/s bucket — the worker needs a per-connection
  throttle + `Retry-After` handling on 429. Prefer GraphQL bulk for backfills of
  large stores.
- `store_connections` unique on `(platform, shop_domain)` prevents two sellers
  from claiming the same store.

## 8. Suggested sequencing

| Step | Scope | Rough size |
|---|---|---|
| 1 | Schema + migration + `crypto.ts` + `ChannelAdapter` skeleton | 0.5 day |
| 2 | Shopify connect/callback/disconnect + settings page UI | 1.5 days |
| 3 | Webhook receiver + raw-body mount + ingest → drafts | 2 days |
| 4 | Backfill + reconcile crons + sync-job worker | 1 day |
| 5 | Channel Orders queue UI + failed-row retry | 1 day |
| 6 | Fulfillment push-back + tracking sync | 1 day |
| 7 | GDPR/uninstall webhooks + App Store listing prep | 0.5 day |
| 8 | WooCommerce adapter (reuses 3–6 wholesale) | 2 days |

Ship 1–5 as "Shopify integration (beta)" behind `VITE_CHANNELS_ENABLED` with one
friendly pilot seller before opening it to everyone.

## 9. Open questions for the client

1. Public Shopify App Store listing, or a custom app each merchant installs by
   link? (Changes review scope and whether §5 is mandatory.)
2. Auto-book imported orders with a default courier rule, or always leave them
   as drafts for the seller to book? (Plan assumes drafts.)
3. Should a Shopify order cancellation auto-cancel our shipment, or just flag it?
4. WooCommerce: accept "Connect WooCommerce" (key handshake), or is a literal
   login button required? (See §2.5.)
5. Multi-store per seller — allowed? (Schema supports it; UI/pricing may not
   want it.)
