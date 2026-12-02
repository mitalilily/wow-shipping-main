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
