# Store integrations — WooCommerce & Shopify

Sellers connect their storefront from **Settings → Integrations**. Orders arrive as
drafts, and AWB/tracking flows back to the store when the seller ships.

A seller-facing walkthrough of the same material — with copy buttons and an
environment switcher — is published as an artifact; this file is the source of
truth for the team.

## Architecture

Platform code sits behind a `StoreAdapter` contract (`connect`, `validateConnection`,
`getOrders`, `registerWebhooks`, `updateTracking`, `normalizeOrder`, …) with a registry
keyed by platform. The order and shipment services never branch on which storefront an
order came from — adding Magento or Wix means one new adapter and no changes to the
shipment workflow.

```
services/stores/
  types.ts                    contract + StoreIntegrationError
  registry.ts                 platform → adapter
  BaseStoreAdapter.ts         traced HTTP, credential redaction, error mapping
  WooCommerceAdapter.ts       REST API keys, 6 webhook topics, HMAC-SHA256
  ShopifyAdapter.ts           Admin REST, fulfilments, cursor pagination
  shopifyOAuth.ts             authorization code grant (platform app)
  shopifyClientCredentials.ts client credentials grant (seller's own app)
  shopifyToken.ts             connect-by-credentials
  integration.ts              CRUD, credential encryption, serialization
  orderImport.ts              idempotent draft creation
  sync.ts                     initial + incremental sync
  webhooks.ts                 verification, idempotency, async processing
  tracking.ts                 shipment → store write-back
```

Tables: `store_integrations`, `store_orders`, `store_webhook_events`, `store_sync_runs`
(migration `0005_far_sunspot.sql`).

## Environment variables

| Var | Required | Notes |
| --- | --- | --- |
| `STORE_CREDENTIALS_KEY` | yes | 32-byte hex. Encrypts stored credentials. **Never rotate** — every store would have to reconnect. Falls back to deriving from `JWT_SECRET`, which makes rotating *that* equally destructive. |
| `API_PUBLIC_URL` | yes | Every registered webhook URL is built from this. Wrong value = a store that connects and then never delivers. |
| `CLIENT_URL` | yes | Shopify callback redirect target, and the CORS allowlist. |
| `CORS_ORIGINS` | no | Comma-separated. Overrides the `[CLIENT_URL, ADMIN_URL]` default — needed for preview deploys. |
| `SHOPIFY_API_KEY` / `SHOPIFY_API_SECRET` | OAuth only | Configure the credentials for this installation's Shopify app. |
| `SHOPIFY_STORE_REDIRECT_URI` | no | Defaults to `${API_PUBLIC_URL}/api/integrations/shopify/callback`. |
| `SHOPIFY_STORE_SCOPES` | no | Defaults cover order read/write and merchant-managed fulfilments. |

Client build: `VITE_API_URL` — inlined by Vite, so changing it needs a rebuild, not a redeploy.

## API

```
GET    /api/integrations
GET    /api/integrations/:id
POST   /api/integrations/woocommerce/connect
POST   /api/integrations/shopify/connect          → returns an authorize URL
POST   /api/integrations/shopify/connect-token    → client id + secret, or a legacy shpat_ token
GET    /api/integrations/shopify/callback         → public; identified by signed state
POST   /api/integrations/:id/sync
POST   /api/integrations/:id/validate
DELETE /api/integrations/:id

POST   /api/store-webhooks/woocommerce/:integrationId
POST   /api/store-webhooks/shopify/:integrationId
```

Every seller route resolves through `getOwnedIntegration(userId, id)`, so another
seller's id is a 404 — ownership is never inferred from the URL.

## Shopify: two ways in

**Client credentials (default).** Shopify removed admin-created custom apps and no
longer shows an `shpat_` token. The seller creates an app in the Dev Dashboard,
installs it on their store, and pastes the **Client ID + secret**; we mint tokens
ourselves. Tokens last 24h and are re-minted 10 minutes before expiry, cached on the
row. Webhooks from such an app are signed with the client secret, so it is stored as
the per-integration verification secret.

Constraint: the app and the store must be in the same Shopify organization. That holds
for a seller connecting their own store; it is also why our platform app cannot mint
tokens for someone else's store.

**OAuth.** Needs a Partner/distribution app, and Shopify only permits installation on a
live store after review. Development stores work immediately. The callback verifies the
query HMAC *before* the signed `state`, and both before any token exchange.

Order topics additionally require **protected customer data** access to be selected and
released on the app — scopes alone are not enough, and the failure is a 403 on webhook
registration, not on connect.

## WooCommerce

The seller generates a Read/Write REST key in their own store. Two hard requirements:

- **HTTPS.** WooCommerce 11 removed the `WP_DEBUG` escape hatch; `authenticate()` is now
  `if (is_ssl())` only, so a plain-HTTP store cannot use key authentication at all.
- **Permalinks other than "Plain",** or `/wp-json` 404s and the store reads as unreachable.

## Reliability

- Idempotency boundary is `store_orders (integration_id, external_order_id)` — a unique
  index. A redelivered webhook, an overlapping manual sync and repeated Sync Now clicks
  converge on one internal order.
- Webhook events are recorded before processing and acknowledged immediately; heavy work
  happens after the 2xx.
- A booked order is never rewritten by a later store update.
- Orders already fulfilled at the store are linked but not imported — the backfill would
  otherwise drop weeks of shipped orders into New Orders.
- A sweep every 30 minutes retries failed webhook events, stale syncs and failed tracking
  pushes.

## Error status convention

A store rejecting *its own* credentials is **422**, never 401. Our 401 means the seller's
session is dead, and the panel logs them out when it sees one — a wrong store token must
not cost a seller their session. Webhook signature failures stay 401: there the caller
really is unauthenticated. Errors carry a domain `code` so the panel can tell the two
apart.

## Tests

```bash
npm run test:stores      # adapters + crypto, stubbed HTTP
TEST_DATABASE_URL=postgres://localhost/wowshipping_store_test npm run test:db
```

The DB suite needs a scratch database — never the production URL. Without
`TEST_DATABASE_URL` it skips rather than silently passing.

## Known limits

- Initial import reaches back 30 days, max 2,000 orders per run; the remainder resumes
  on the next sync and is reported as `truncated`.
- Shopify's `read_orders` exposes 60 days; older history needs `read_all_orders`.
- Orders created by hand in a store admin often carry no payment gateway, and are
  imported as prepaid. Real checkout COD orders map correctly.
