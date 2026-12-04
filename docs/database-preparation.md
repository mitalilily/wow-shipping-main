# Database preparation

Rate Card links to the existing Couriers, Service Providers / Credentials,
Courier Brands, Serviceability / PIN Codes and B2C/B2B pricing screens.
Serviceability uses the shared `locations` directory; an entry in that directory
does not guarantee a carrier serves the route. Live quotes still check the
configured courier's own serviceability.

API startup applies the checked-in idempotent migrations 0007–0015, then runs the
existing operations, international, labels, booking, credit, webhook, priority,
provider-cost and commercial-history initializers. Historical migrations
0000–0006 create the original tables, alter unique constraints and backfill
identifiers. They are not replayed against an installation already bootstrapped
with the current schema. No schema diff or reset runs against existing data.

Startup then seeds missing provider templates (disabled, without credentials),
catalogue couriers, courier brands, B2C/B2B zones, PIN codes and zero-balance
seller wallets. The existing plan and built-in role initializers also run.
Existing accounts, credentials, activation choices, PIN overrides, rates, plans,
assignments and balances are preserved. The reference seed is transactional,
advisory-locked, versioned and skipped after success.

The packaged PIN directory has 26,986 unique records and 36 normalized state/UT
names. It merges the repository's existing dropdevrahul/pincodes-india and
kishorek/India-Codes datasets; source URLs are embedded in the JSON asset.
It is a reference snapshot, not a guarantee that every PIN is currently active.

`npm run db:prepare-shipping --workspace=server` provides the same reviewed
additive migrations and missing reference-data seed as a standalone command.
The API's startup initializers handle the other runtime-owned schemas.
`GET /api/admin/operational-settings/reference-data/status` reports completion
timestamps and inserted counts to an authenticated superadmin.

The legacy cleanup, destructive courier reseed, sample-price, customer-address,
and external-provider registration scripts are deliberately excluded from this
production preparation. Some erase API credentials or rate cards; others insert
dummy prices or register warehouses with a third party. They are not required
to load the shared PIN directory and existing configuration screens.
