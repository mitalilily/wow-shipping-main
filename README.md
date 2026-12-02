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

- `client/`: seller portal, authentication, shipment tracking and public resources.
- `admin/`: administration console.
- `server/`: API, database schema, shipping integrations and background jobs.
- `shared/`: components shared by the applications.

The root URL opens the seller application. The former marketing homepage has
been removed; the other application and public resource pages are retained.

## Configuration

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

The seller panel includes courier-first international orders for assigned Aramex, DHL and FedEx services, order drafts, customs fields, international preferences, KYC, tax identifiers, bank submission, encrypted document uploads, an assigned-rate calculator and account-scoped AWB lookup. The superadmin panel at `/international` manages courier assignments, compliance reviews and agreed INR rate cards. New sellers initially see all three couriers; an explicit empty assignment disables them.

The backend adds the `wowshipping_international_*` tables through an idempotent additive initializer after the original schema bootstrap. Existing domestic tables and data are preserved. Profile data, order payloads and document bytes are encrypted with AES-256-GCM using `STORE_CREDENTIALS_KEY`, bound to the seller and resource. Keep that key stable and backed up; changing it makes existing international records unreadable. Documents are stored in PostgreSQL rather than the host's ephemeral filesystem. Uploads are limited to five documents per type, 3 MB each, with file-signature checks. KYC and bank details are restricted to account owners and superadmins. Document changes require a fresh compliance review.

Live international carrier booking and carrier tracking adapters are not configured. Saving an order never creates an AWB or charges a wallet. `Ship Now` returns a clear integration-required response. Rate results use only actual seller rate cards entered by the superadmin; no example carrier prices are returned. Configure fresh carrier accounts and implement their booking/tracking adapters before enabling shipment purchasing. Email OTP also requires the new project's mail provider configuration.

Home and Dashboard page content remains unchanged. The seller workspace and both login pages use the supplied WOW Shippings identity, with an optional lazy 3D scene that respects reduced motion and visibility.
