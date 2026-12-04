# Shipieons workflow integration

The authenticated Shipieons administration portal was used as the functional
reference. WOW's existing layouts, components, colors and branding remain the
presentation layer. This is a workflow implementation, not a pixel comparison
or a claim that third-party carrier behavior has been verified end to end.

## Workflow mapping

| Reference workflow | WOW implementation |
| --- | --- |
| Single and bulk bookings | Admin order creation and CSV/Excel draft import reuse existing quotes, seller KYC, wallet and courier booking services. |
| Orders, NDR, weight cases | Existing WOW pages and services; NDR and RTO queries enforce assigned-seller scope. |
| Recipients | Admin management and seller saved recipients with multiple addresses, reusable in delivery details. |
| Warehouses | Admin management uses the existing pickup-address registration and RTO configuration. |
| Pickup requests | Persisted requests tied to a seller, warehouse, courier and selected booked orders; explicit carrier submission and review of uncertain results. |
| Contact enquiries | The seller application's public contact form persists enquiries for superadmin review. |
| Recharge requests | Seller bank-reference submission, admin review and an atomic, idempotent wallet credit on approval. |
| Reports | Orders, user-wise totals, shipping summary, shipping charges, recharge history and billing invoices. CSV/Excel/PDF exports and scoped previews. No Passbook report. |
| Settings | Company details, new-seller label defaults, default package dimensions, carrier status mappings and optional WhatsApp template settings. |
| Rate cards, plans, assignments | Existing WOW flows and pages retained. No duplicate B2B/B2C rate-card pages introduced. |
| Staff, KYC, COD, couriers, commission | Existing WOW administration flows retained. |

Company details are stored for administration; they do not automatically replace
the existing invoice, label or payment-provider configuration. Seller label
overrides and explicit order/import dimensions take precedence over defaults.

## Database and access

After the original schema bootstrap, API startup runs `ensureOperationsSchema`.
It takes a transaction advisory lock and creates the additive
`wowshipping_recipients`, `wowshipping_pickup_requests`,
`wowshipping_contact_enquiries`, `wowshipping_recharge_requests`,
`wowshipping_operations_events` and `wowshipping_whatsapp_deliveries` tables and
indexes if absent. Existing users, orders, wallets, rates and plans are retained.
Operational settings reuse the existing settings table.

Every seller resource is scoped to its owner. Admin queries enforce existing
seller assignments and permissions. Enquiry review and platform configuration
require superadmin access. Approved or rejected recharge requests are immutable;
concurrent approval cannot produce another wallet credit, and ledger failure
rolls back the approval. Partial pickup outcomes require a carrier review note
before resolution and are never retried automatically.

## External services and limits

Live courier calls still require `LIVE_COURIER_BOOKING_ENABLED=true` and correctly
configured WOW carrier accounts. No reference-portal credentials were copied.
No live booking, payment or outbound WhatsApp message was made during testing.
WhatsApp is disabled until configured with this installation's Meta phone number,
access token and approved templates. Tokens are encrypted with the existing,
stable `STORE_CREDENTIALS_KEY`; seller notification opt-in is also required.

Operational summary exports allow up to 50,000 rows; narrow the date or seller
filters for larger datasets. Excel exports are limited to a 30 MB intermediate CSV. PDF exports allow up to
16 selected columns (A3 for wide reports), 1,000 rows and 400 characters per cell; choose CSV/Excel
for larger reports. Bulk draft quoting and booking operate on a selected seller;
mixed-seller imports can be saved and then handled through seller-scoped orders.
The new operations endpoints are live-account features; the existing isolated
demo middleware continues to block unsupported demo actions.

## Verification

Run `npm test --workspace=server`, then build the server, admin and client
workspaces. The operations integration tests use an isolated in-memory
PostgreSQL-compatible PGlite database and cover schema initialization,
ownership, approval concurrency, ledger rollback, pickup overlap, report scope,
settings persistence and a mocked WhatsApp transport. A separate existing store
test requires `TEST_DATABASE_URL`.

The earlier PDF export layout was rendered and visually inspected. The revised
admin shell, dashboard, shipment stages, booking forms, operational forms and
report tables were implemented against the authenticated reference. Browser
automation stopped during the comparison, so visual acceptance of this revision
is pending the user's deployed-portal review. This revision is not a claim of
verified pixel parity across every page.
