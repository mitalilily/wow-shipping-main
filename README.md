# WOW Shipping

Shipping platform with separate seller and admin applications and an Express API.

The package namespace is `wowshipping` (`wowshipping-client`,
`wowshipping-admin`, and `wowshipping-server`). Database tables retain their
business names, such as `users` and `orders`; seller and shipment identifiers use
`WOW-` and `WOWO-` prefixes in both the initial migration and runtime generators.
Webhooks use `X-WowShipping-*` headers. Browser storage, credential encryption,
and database advisory locks use the `wowshipping` namespace.

The schema uses a dedicated `wowshipping` database. Connection values and
credentials are held in Render environment settings and ignored local `.env`
files, and are never committed to this repository.

## Application

The [Shipieons workflow integration](docs/shipieons-workflows.md) documents the
new operational pages, additive database initialization, preserved WOW flows,
external-service configuration and verification limits.

- `client/`: seller portal, authentication, shipment tracking and public resources.
- `admin/`: administration console.
- `server/`: API, database schema, shipping integrations and background jobs.
- `shared/`: components shared by the applications.

The root URL opens the seller application. The former marketing homepage has
been removed; the other application and public resource pages are retained.

## VPS deployment

Production uses `app.wowshippings.com` for sellers, `admin.wowshippings.com` for administrators and `api.wowshippings.com` for the backend. The existing landing site remains at `wowshippings.com`; its main CTAs open seller authentication. See [VPS deployment and operations](docs/vps-deployment.md) for PostgreSQL initialization, Linux builds, PM2 startup, Nginx, DNS, SSL renewal and private environment configuration. The VPS uses a new dedicated database; the older Render data is not imported.

## Previous Render configuration

The current Render project is **WOW Shipping**, with separate API, seller and
admin services. The backend and database use Render's private network in
Singapore. There is no inherited VPS, deployment workflow or monitoring account.

- API: https://wowshipping-api.onrender.com
- Seller: https://wowshipping-seller.onrender.com
- Admin: https://wowshipping-admin.onrender.com

The backend starts with `npm run db:bootstrap --workspace=server` followed by
`npm run start --workspace=server`. Bootstrap creates the main schema only when
all of its tables are absent, in one transaction. Existing installations are
left unchanged; partial schemas require reviewed migrations. Runtime-owned
tracking and receipt tables are preserved. Do not run unattended schema diffs
against an initialized database.

The `.env.example` files contain blank connection and credential fields. Set
values belonging to this installation explicitly. The API requires `PORT`,
`DATABASE_URL`, `JWT_SECRET`, `CLIENT_URL`, `ADMIN_URL` and `API_PUBLIC_URL`
before it starts. Admin bootstrap is skipped unless both `SEED_ADMIN_EMAIL`
and `SEED_ADMIN_PASSWORD` are supplied. Provider templates contain no credentials
and are disabled until configured. Cloud storage requires its own bucket and
object prefix as well as credentials.

Frontends use same-origin `/api` and `/socket.io` paths by default.
`VITE_API_URL`, when supplied, is the complete API base URL including `/api`;
the development proxy derives its target from that URL. There is no preset
local or production backend. API documentation uses the current API URL.

## Package scripts

The npm workspaces retain development, build and test commands. These commands
do not publish or deploy the application. Integration tests require an explicitly
configured disposable database; browser QA scripts require explicit target URLs.

## International shipping

The seller panel includes international order forms for assigned Aramex, DHL and FedEx services, order drafts, customs fields, international preferences, KYC, tax identifiers, bank submission, encrypted document uploads, an assigned-rate calculator and account-scoped AWB lookup. The superadmin panel at `/international` manages courier assignments, compliance reviews and agreed INR rate cards. New sellers initially see all three couriers; an explicit empty assignment disables them.

The backend adds the `wowshipping_international_*` tables through an idempotent additive initializer after the original schema bootstrap. Existing domestic tables and data are preserved. Profile data, order payloads and document bytes are encrypted with AES-256-GCM using `STORE_CREDENTIALS_KEY`, bound to the seller and resource. Keep that key stable and backed up; changing it makes existing international records unreadable. Documents are stored in PostgreSQL rather than the host's ephemeral filesystem. Uploads are limited to five documents per type, 3 MB each, with file-signature checks. KYC and bank details are restricted to account owners and superadmins. Document changes require a fresh compliance review.

Live international carrier booking and carrier tracking adapters are not configured. The current project demonstrates their future workflow: select an assigned courier, fill an order, review an illustrative estimate, and explicitly confirm a demo booking. Confirmation creates a `DEMO-` AWB and downloadable sample label, commercial invoice and packing list. Tracking advances through persisted sample events up to delivery. Every estimate and document is marked as a demonstration; no courier API request, pickup, shipment or wallet charge occurs. Saving an order alone does not book it. Administrator rate cards remain configurable for future integrations; demo estimates use illustrative prices rather than those rate cards. Configure fresh carrier accounts and implement their booking/tracking adapters before enabling live shipment purchasing.

Open the seller demo at https://wowshipping-seller.onrender.com/demo and the scoped operations demo at https://wowshipping-admin.onrender.com/demo. Each anonymous browser receives an isolated, populated sample seller: 36 domestic orders, eight international orders, a pickup address, virtual wallet credits, invoices, COD batches, weight cases, support tickets and sample settings. The actual payment wallet remains zero; the displayed 25,000 credits belong only to the demo workspace. Domestic booking spends virtual credits, produces sample documents and stores tracking events. NDR reattempts, disputes, weight-freeze requests, support replies, invoice settlement, reports and settings work against persisted sample data. The operations demo can review only the current sample seller. Unhandled demo requests are rejected before live platform handlers, and no courier, store, webhook or payment service is contacted.

A superadmin can provision a reusable client demo login with `POST /api/admin/international/demo-account` using `identifier` and `password` (12–72 characters). Passwords are bcrypt hashed, never returned or committed. This login works through the normal seller Password form at `/signup?method=password`, issues only restricted demo tokens, and reopens the same sample seller across browsers. Concurrent logins are supported. Everyone using those shared credentials sees the same sample changes. The Reset Samples control restores domestic workspace data; international orders and compliance submissions are retained. Demo credentials must be shared separately from this repository.

Sessions expire after 24 hours and API access tokens after 30 minutes; signing in again reopens the shared account. The two panels share the sample session when the browser permits the API session cookie. If cookies are blocked, anonymous entry may open separate sample sellers.

`DEMO_MODE_ENABLED` defaults to `true` for this demonstration installation. Set it to `false` to disable public demo sessions, simulated booking and illustrative estimates. Sample records remain stored after session expiry; expiry removes access rather than deleting records. Do not upload real identity or bank documents into a public demonstration. Email OTP for regular accounts requires the new project's mail provider configuration.

The seller workspace uses an expanding navigation rail with WOW's original line
icons and a shared utility header. Home and Dashboard retain WOW's original,
separate layouts. Seller colors follow the deployed landing page's blue, navy,
orange accents and warm cream surfaces. The header omits Business Success Score.
Demo operational
pages retain persisted sample actions, order selection, exports and documents.
Bulk order CSV/Excel import creates only sample orders. Sample courier preferences, rules, users, billing identity, labels and invoice configuration are stored in the isolated demo workspace. No invitations, API credentials or webhook deliveries are created.

The seller navigation excludes Returns, Quick/Instant Delivery, VAS, Setup & Manage, Apps, Radar, Pincode Zone Mapping, Bulk Actions, Reports, Bills, and Freight/VAS Charges. Order invoices and label downloads remain available within the order workflow. Finances contains COD Remittance and Wallet Transactions.

Live domestic purchasing fails closed at the shared order-creation service unless
`LIVE_COURIER_BOOKING_ENABLED` is explicitly `true`. Keep it `false` for this
demonstration. The isolated demo handlers bypass live purchasing entirely, and
international carrier adapters remain unconfigured.

The seller login now presents one shipping stage at a time: parcel, delivery van in a city, container ship at sea, aircraft among clouds, and delivery at a doorway. Pause and stage-selection controls accompany the sequence. The desktop login and demo workspace use viewport-sized layouts; long lists and forms scroll within their content areas. Small viewports retain scrolling so every control remains reachable.
