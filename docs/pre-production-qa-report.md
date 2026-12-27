# Pre-production QA follow-up

## Decision

**No-go for release sign-off.** These are targeted fixes, not proof of a complete booking or payment lifecycle. No real shipment, import, payment or access change was made during this pass. The live database was inspected read-only for the pending order and AU 2000 rate mapping.

The targeted fixes were deployed to VPS release `20261227T103805Z` after a database backup. The public API health endpoint, seller sign-in page and admin page returned HTTP 200. This is a deployment smoke check, not full workflow verification.

## Fixed in this change set

| Finding | Change | Evidence |
| --- | --- | --- |
| ZIP/City loses focus after one character | Error summary focuses only when its error content changes | `client/tests/bookingErrorFocus.test.mjs` passes for repeated rerenders and a new error |
| International matrix shows float tails | Money cells display two decimals and saved monetary values normalize to cents | `server/src/tests/purchaseRates.test.ts` checks 2920.399999 |
| Bulk CSV unclear accepted values | Sample CSV has a fictional example; CSV and XLSX share enum normalization and field-specific messages | `server/src/tests/internationalBulkEnums.test.ts` passes |
| Shipmozo outbound order ID too long | New bookings use a stable 17-character alphanumeric provider reference derived from the internal UUID; planned reference is journaled | `server/src/tests/shipmozo.test.ts` verifies mapping and payload. Existing pending bookings keep their saved provider IDs |
| Rate Card says pending couriers are available | Shows listed and priced-for-booking counts separately; duplicate service names show a stable service code without provider/account details | `server/src/tests/sellerRateCard.test.ts` passes |
| Courier Selection setting opens blank | Card now opens the existing read-only Rate Card; old URL redirects there. Unimplemented courier-rule cards were removed from settings | Route and settings source inspected; no seller activation/RTO/ODA setting was changed |
| Seller detail implies no orders at all | Orders tab explicitly says domestic-only | Admin seller detail source inspected |
| Narrow international table hides Courier behind sticky Actions | Sticky Actions disabled below 1200px; horizontal scroll hint and keyboard-focusable region added | CSS/layout source inspected; viewport screenshot still needed |
| B2B calculator keeps initial prompt after no result | Distinct no-rate and request-error messages | Admin calculator source inspected |
| Wallet balance and admin total readability | Darker wallet gradient with white text; admin total shows paise; filtered wallet credit/debit totals labeled | Measured white/gradient endpoint contrast 8.72:1 minimum; modal secondary text changed from 4.31:1 to 5.96:1 on its facts background |
| Duplicate tracking tabs and blank import log | Removed duplicate domestic tracking tabs; added empty import state | Component source inspected |
| B2C calculator empty result is vague | Directs seller to plan Rate Card and route/serviceability checks | Component source inspected |

All server unit tests passed: **262 passed, 1 skipped, 0 failed**. Seller and admin production builds passed. Seller typecheck, order-list tests and targeted focus test passed after the final wallet label change.

## Still blocking sign-off

1. **Booking pending:** Live order `d89a41b3-c327-4da9-88b5-19f7eea3013b` is still `booking_pending`, with provider order ID `46966AP710666917447` and no AWB. The stored journal state is `pushed`. Only one saved `detail` response was found, with no saved `assign` response. A fresh read-only courier detail request on 27 December returned `NEW_ORDER` with no AWB. Obtain courier confirmation safely; do not retry booking or mark it booked from HTTP 200 alone.
2. **Real booking proof:** No permitted end-to-end test has confirmed provider acceptance, AWB, wallet reservation/confirmation, failure recovery and duplicate prevention for Shipmozo, SkyNet and M5C.
3. **Rate configuration:** Basic B2C and B2B pricing are empty in the observed admin state. The UI now explains this, but seller booking cannot be declared ready until the admin enters prices.
4. **Courier Selection:** Seller activation and per-courier RTO/ODA controls have no production backend. The misleading setting was replaced by read-only availability; this requested control still needs a designed implementation and isolated test.
5. **Browser coverage:** Recheck ZIP, City, delivery/product fields with keyboard, paste and autofill on a clean form; also verify narrow table scrolling, modal focus and small-viewport layout in browser.
6. **Data-dependent checks:** The live EX - DEL AUS DIRECT card maps AU 2000 / Sydney to zone 2. Basic's 0.5 kg zone-2 base is ₹840 with 12% margin; 18% GST gives ₹1,110.14 after rounding. The live platform tables currently contain zero recipient records and zero contact enquiries, so those two empty admin lists match the stored data. The public contact form's submission path still needs a safe end-to-end check. Check positive tracking with isolated data. Empty UI states alone do not prove a data defect.
7. **Import lifecycle:** Preview example CSV and XLSX with a selected pickup, then test draft import only in an isolated environment. No import was performed here.

The remaining observations in the QA notes (empty NDR, support, COD and pickup lists; filters and unsaved forms) are partial coverage, not verified defects or release sign-off.
