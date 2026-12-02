# Shiprocket outstanding-COD mapping

## Current policy - 26 November 2026 (supersedes the historical notes below)

WOW Shipping retains original invoice, paid amount and remaining COD. Shiprocket
receives the remaining amount as ordinary COD, without `is_order_revamp` or
`partial_cod_collected`. Example: local invoice 899, paid 49, COD 850 -> remote
`sub_total:850`, `payment_method:COD`. Original product names/SKU/quantity/unit
prices remain unchanged. Partial mapping zeros remote shipping and discount
lines so an advance is not deducted twice or disguised as a product discount.
Remote order total intentionally differs from the original WOW Shipping invoice.
WOW Shipping labels use remaining COD, preserving paise. Carrier routing labels stay
carrier-issued. Full-COD/prepaid wire payloads are unchanged; zero COD requires
prepaid mode, not a zero-collectable COD request.

Read-back requires exact identity and the outstanding remote total. Null advance
echoes are allowed; nonzero advance fields on an already-reduced total are not.
Conflicting total/net-total/named-collectable fields still block AWB. Verified
legacy invoice-plus-advance orders remain reconcilable without rewriting them.
Business-input hashes stay compatible; wire version is pinned separately.

Only original-hash-verified, unassigned legacy drafts can be corrected in place
using `orders/update/adhoc`, followed by exact read-back. No cancellation or
replacement create. A rejected/unconfirmed correction remains blocked and must
be reported, not described as fixed. Unknown outcomes read first on retry.
Payment audit is stored on the attempt before provider calls and on the booked
order; original local invoice/product/paid values are not replaced by remote COD.
Existing seller plan pricing, wallet reservations and exactly-once debits remain.

`backfillCollectableCod` is dry-run by default. It annotates valid local unbooked
splits, preserves original metadata/label-cache references, and does not guess
missing advances. `--repair-pending` additionally inspects known Shiprocket
pending drafts, with exact original hashes and reserved quote scope required.
`--apply` enables changes; `--reference=WOWO-...` narrows the run. Busy/unknown/
accepted/booked/deleted records are excluded. No create/AWB/pickup/cancel/wallet
calls are made. The existing Shopify-only draft backfill remains separate.

Run normal unit tests plus isolated `SHIPROCKET_BOOKING_QA`, `PARTIAL_COD_QA`,
and `WALLET_CREDIT_QA` suites. `renderCollectableLabels` produces synthetic PDFs
for text/visual checks. Mocks establish logic, not live API acceptance. Record
live authorized pending correction read-back separately from HTTP 200 health.

## Historical investigation - superseded wire format, retained for audit

The partial-COD create request uses `is_order_revamp: 1` and
`partial_cod_collected` (the invoice less the remaining COD, not a fixed advance).
Revamp requires an explicit `shipping_*` address even with
`shipping_is_billing: true`. Full COD and prepaid keep their existing payload.

Reference: https://apidocs-test.shiprocket.in/releases/2026-10/

## Compatibility and safety

- Added shipping fields mirror the existing billing address. Canonical hashes
  omit only exact mirrors in revamp/same-address mode so pre-fix checkpoint
  fingerprints remain compatible. Divergent shipping fields are not omitted.
- Address/courier-only recovery remains allowed only on a verified pending
  shipment. Phone, money, products, pickup and package guards are unchanged.
- A definitive create validation rejection is retryable using the original
  local draft/reference. Ambiguous creates and existing shipments must still
  reconcile; they must not be reset or recreated to clear an error.
- Partial-COD read-back must confirm the exact invoice/advance/COD split before
  AWB assignment. A provider response that ignores the advance still blocks AWB.
- Validation field names are retained in the booking error/log without copying
  arbitrary values from the provider's `errors` object. Other providers' shared
  error formatting is unchanged.
- No database migration or automatic customer booking is needed for this fix.
  Already dispatched AWBs are not corrected by changing the create payload.

## Regression checks

Build and run `node --test dist/tests/*.test.js` after `npm run build` in server.
`shiprocketRevampContract.test` runs an independent documented address contract
over loopback HTTP (real Axios transport, not Shiprocket). It must reject the
pre-fix missing-shipping payload and accept fixed partial/full/prepaid payloads.

With the normal isolated-schema QA environment, run
`SHIPROCKET_BOOKING_QA=1 node dist/tests/shiprocketBooking.integration.js`.
It checks actual single/draft/bulk services and wallet/credit logic, including
422 then retry, funding failure, concurrent retry, timeout reconciliation,
address edits, arbitrary decimal advance amounts and exactly-once debits.
Courier HTTP is stubbed and no real shipment is created by these tests.

HTTP 200 site health checks establish reachability, not real courier booking
acceptance. A live booking is confirmed only by a genuine seller attempt and
the provider's order/payment acknowledgement and AWB response.

## Follow-up: complete name mapping and shared booking hardening

Live validation additionally rejected the absent `shipping_last_name`. Revamp
now sends explicit first/last fields derived from the real customer name, and
mirrors them in billing. Single-word names retain an explicit empty surname,
not a fabricated one. Shipping/address-update hashes canonicalize that split
back to the old full-name representation so pending checkpoints remain valid.
The local contract fixture cannot establish that every live account will
accept every single-name/empty-field combination; do not claim otherwise.

All create/draft/bulk paths run common service-level validation before booking.
The final charge comes from the assigned seller plan and route/weight card,
using the same B2C calculator as the selection screen. A changed/tampered quote
returns a review/refresh error instead of silently increasing the charge.
Unsupported courier business types are rejected rather than booked as B2C.

Wallet reservations are stored durably on booking attempts before a shipment
request. They do not move wallet cash. Independent concurrent orders cannot
spend the same funds; an uncertain create keeps its reservation and reference.
Definitive rejected/unsent attempts release their reservation. A confirmed AWB
consumes the reservation in the wallet/order transaction. Administrative debt
recorded meanwhile cannot erase an already-reserved shipment's assessed charge,
but blocks further new spending. This does not increase the seller credit limit.

The original server quote and pricing audit are retained on an identical pending
retry, including if a plan/card changed after its first provider request. A
changed route/courier still requires a valid reviewed quote and existing
shipment recovery guards. For an authorized unassigned-shipment recovery,
reserve at least the larger of the old/new shipping charge until the courier
confirms the result; settle only the confirmed reviewed charge. Insufficient
funds leave the original pending shipment retryable, never a duplicate create.

Conflicting AWB success/error, shipment or courier identity responses are kept
pending for reconciliation. The UI payment badge uses the chosen payment mode,
not whether the rate card charges a nonzero COD fee.

Reservations use the existing booking-attempt JSONB column; no historical wallet
rewrite, dispatched-AWB correction, or bulk customer booking is part of this
release. Public and authenticated API health must be checked separately from
the isolated booking/payment/reservation regression tests.
