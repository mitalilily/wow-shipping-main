# B2C additional-weight pricing

Each plan/courier/zone may optionally set `additionalWeight` (grams),
`additionalRate` (INR Forward) and `additionalRtoRate` (INR RTO).
All three must be supplied together; zero rates are explicit valid values.
The last weight slab must have a finite maximum. Clear all three to disable.
Existing cards with no fields retain their fixed-slab or open-ended behavior.

Up to and including the final maximum, normal slab pricing is unchanged.
Beyond it: `last slab rate + ceil((chargeable grams - last maximum) / additionalWeight) * additional rate`.
Forward and RTO use their own rates. Last-slab COD rules and fixed Other charges
are applied once, never once per increment. RTO remains a quote until the existing
RTO billing workflow assesses it; it is not added to the forward booking debit.

Quote availability and authoritative booking use the shared weight resolver.
Wallet reservation/debit and billing invoices consume that final server-priced
freight snapshot, so no second incremental charge is added at invoice time.
Booking audit captures the selected calculation and references immutable card
versions containing the zone-specific increments. Later weight adjustments use
those original terms, not today's card or seller plan.

Older API/CSV payloads omitting the three fields preserve existing additional
terms for matching zones. Explicit nulls clear them. Invalid or incomplete rules
are rejected before any plan is saved; batch plan writes are transactional.
No historical orders, wallet entries, invoices or existing cards are repriced.
No database migration/backfill is needed: these optional terms live in the
existing versioned `zone_rates` JSONB. Admin must enter the actual contracted
additional rates; deployment does not invent commercial prices.

Other Charges are serialized as JSON numbers on admin and seller rate-card APIs.
Legacy requests containing explicit decimal text such as `"0.00"` or `"5.25"`
are normalized in both HTTP validation and the service layer; blank, null,
boolean, non-finite and negative inputs are rejected, never coerced to free
charges. The editor also normalizes legacy API responses without requiring the
admin to retype the existing Other Charges field. Tests exercise actual stored
PostgreSQL numeric strings and edit/reload of zero and nonzero decimal amounts.

Verification: server unit suite includes boundaries/legacy/rounding/COD/refund
cases. `ADDITIONAL_WEIGHT_QA=1 node dist/tests/additionalWeightPricing.integration.js`
uses an empty disposable schema for authenticated save/read, immutable history,
real discrepancy settlement, invoice receipts, RTO billing and cancellation refunds.
The existing Shiprocket booking integration additionally covers tail-priced live
service classes with mocked courier HTTP (single/prepaid/full/partial COD/bulk).
`ADDITIONAL_WEIGHT_VERIFY=1 node dist/scripts/verifyAdditionalWeightPricing.js`
is read-only and compares current-card existing-slab quotes against legacy pricing
and checks authenticated production rate-card endpoints. Built admin/seller UI
fixtures are tested by `node admin/tests/additional-weight-ui.mjs` with local
admin/client previews on ports 4180/4179.
