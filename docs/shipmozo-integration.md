# Shipmozo integration

Sources: supplied API Setup Guide and the live [Swagger specification](https://shipping-api.com/api/documentation).
The live base is `https://shipping-api.com/app/api/v1`. The guide adds current
field contracts missing from Swagger (package types, CSB-V conditionals and
idempotent warehouse/pickup responses). All calls inspect `result`, including
HTTP 200 failures. The two API keys are encrypted using `STORE_CREDENTIALS_KEY`;
the admin card only accepts Public Key, Private Key and an enabled switch.
Both blank fields preserve the existing pair; changing keys requires both.

## Endpoint coverage

| Method / path | Application mapping |
| --- | --- |
| GET /info | Connection check |
| POST /login | Client supports optional key exchange; unnecessary when API keys are supplied |
| GET /get-warehouses | Admin connection check and warehouse list |
| POST /create-warehouse | Stable account/pickup fingerprint; reuse the returned warehouse ID |
| POST /order/update-warehouse | Owned unassigned shipment warehouse change |
| POST /push-order | Native B2C/B2B booking, original invoice and separate collectable COD |
| POST /rate-calculator | Live serviceability, domestic/B2B catalog discovery, return quotes |
| POST /assign-courier | Selected service to AWB; persist internal provider order ID |
| POST /auto-assign-order | Optional administrator courier metadata `autoAssign`; must match quoted service |
| POST /schedule-pickup | Existing manifest/pickup flow; omit extra call for automatic-pickup services |
| GET /get-order-label/{awb} | Carrier PDF or carrier PNG wrapped as PDF; authenticated R2-backed download |
| GET /track-order | Account-bound tracking, UTC scans, native tracking poller |
| GET /generate-manifest | Carrier manifest download; confirm the requested AWB is included |
| GET /get-manifests | Existing carrier manifest availability |
| GET /get-order-detail/{order_id} | Owned shipment detail refresh |
| GET /get-return-reason | Live return-reason selector; no hard-coded reason IDs |
| POST /push-return-order | Delivered shipment return; REFUND/EXCHANGE, prepaid only, optional QC |
| POST /cancel-order | Native cancellation and international cancellation after carrier confirmation |
| GET /get-ndr-all | Superadmin account NDR inspection |
| POST /ndr-action/{awb} | Existing NDR reattempt / return actions |
| GET /countries | Provider destination IDs |
| GET /states | Provider state selector scoped to destination country |
| POST /pincode-serviceability | Authenticated PIN tool; courier selection uses rated serviceability |
| POST /create-shipper | Reviewed international exporter details |
| POST /international-push-order | International booking with exporter/KYC and invoice fields |
| POST /international-rate-calculator | Saved-order offers, 15-minute quote binding and courier discovery |

`docs/shipmozo-api.http` provides all endpoint request templates. Keep keys in
your HTTP client's private environment, never in this repository. Curl equivalent:

```sh
curl --fail-with-body --request POST \
  'https://shipping-api.com/app/api/v1/rate-calculator' \
  --header "public-key: $SHIPMOZO_PUBLIC_KEY" \
  --header "private-key: $SHIPMOZO_PRIVATE_KEY" \
  --header 'Content-Type: application/json' \
  --data '{"pickup_pincode":122001,"delivery_pincode":110001,"payment_type":"PREPAID","shipment_type":"FORWARD","order_amount":1000,"type_of_package":"SPS","rov_type":"ROV_OWNER","weight":500,"dimensions":[{"no_of_box":1,"length":22,"width":10,"height":10}]}'
```

## Existing business workflows

Domestic customer prices continue to come from the seller's assigned plan and
the existing rate cards. Loading couriers imports real service IDs and account
bindings; it does not invent prices for other lanes, zones or weights. Configure
applicable B2C/B2B rates before the imported services can appear to sellers.
Services available on one test lane do not establish coverage for every PIN.

Domestic booking uses the native globally unique shipment number, protected
booking attempt, wallet/credit reservation and final debit. Courier creation and
assignment are not retried on an uncertain response. A persistent provider order
reference and submission journal remain available for support reconciliation.
Return bookings use the original customer and products, original warehouse,
live return serviceability and existing assigned-plan prices. A return reserves
funds and debits once after AWB confirmation; it never collects COD from the
merchant. Refunds and exchanges themselves remain the merchant's responsibility.

International booking uses the existing seller assignment, exporter KYC,
shipment document selection and current admin clearance approval. The provider
filing code (DCSB4/SCSB4/CSB5) is recorded separately from the customs route
(CSB-III/IV/V/other), and admin review must confirm the pairing. CSB5 includes
IEC, AD code, invoice date/number, e-commerce flag, invoice terms, delivery terms,
export type and conditional LUT/bond dates/reference. The form checks tax-treatment
consistency. International quotes use grams; booking explicitly uses kilograms.
Quotes bind the saved order, pickup and credential fingerprint for 15 minutes.
International charges go to the configured carrier account, as disclosed before
confirmation; no extra WOW-wallet charge is fabricated.

## Deployment and validation

No destructive migration or secret-bearing seed is required. Configure accounts
through authenticated cards or a private one-time server script. Load domestic,
B2B and international services using actual rate responses. Keep earlier M5C
accounts separate and preserve SkyNet's configured account. Never expose API
keys to the seller app or log authentication headers.

Production submission requires `LIVE_COURIER_BOOKING_ENABLED=true`. API health,
authentication, warehouses, countries, states, reasons, serviceability and rates
can be verified without purchasing a shipment. Mutating endpoint behavior is
tested using intercepted carrier transport against a separate scratch database.
No live test shipment, return, cancellation, pickup or SMS is created during
deployment. Unknown or partly completed purchases require support reconciliation;
they are intentionally locked against a new create request.

Commands:

```sh
npx tsx --test --test-concurrency=1 server/src/tests/shipmozo.test.ts server/src/tests/shipmozoRoutes.test.ts
# Disposable schema-only PostgreSQL database, never the production database:
TEST_DATABASE_URL=postgresql://user:password@localhost/wowshipping_shipmozo_test node server/dist/tests/shipmozoBooking.integration.js
```

Carrier PDF downloads accept only approved HTTPS carrier hosts, validate PDF
content, enforce size limits and refuse redirects. If Shipmozo introduces a new
document host, confirm that hostname before adding it to the allowlist.
