# SkyNet Worldwide Express integration

The existing Service Providers screen contains one SkyNet credential card: **login email, password, customer code**, plus the enabled switch. Company ID is fixed to the documented `3`. The bearer token and numeric customer ID come from authentication; admins do not copy tokens into the UI. Passwords are encrypted in `platform_settings` using the existing application encryption key and never returned to either panel. Empty passwords retain the previous secret only for the same login email.

## Documented endpoints

| Operation | Provider endpoint | Application integration |
| --- | --- | --- |
| Authentication | `POST https://skylink.skynetww.com/docket_api/get_token` | JSON email/password/company ID; short local token cache; admin test |
| Rates | `POST https://admin.skylink.skynetww.com/docket_api/customer_rate_cals?api_company_id=3` | Multipart form with base64 login and customer code; live rate calculator and saved-order quotes |
| Create shipment / label | `POST https://skylink.skynetww.com/docket_api/create_docket` | Server bearer token; trusted numeric customer ID; existing seller order and clearance review flow |
| Tracking | `GET https://admin.skylink.skynetww.com/api/tracking_api/get_tracking_data` | Trusted company/customer code and owned booking AWB; seller tracking page and admin account tracking check |

The provider documentation supplies no separate cancellation, manifest, OTP-generation, service-catalog, label-regeneration or postcode-serviceability endpoint. None is invented. API-enabled service codes come from the rate response. A returned PDF or approved SkyNet-hosted PDF label is downloadable through the application; otherwise the UI explains that the confirmed label must be retrieved from the SkyNet portal. DHL OTP is entered after obtaining it through the provider’s existing process.

## Seller and administrator workflow

1. Admin saves/enables the SkyNet account, tests authentication and assigns the carrier through existing international seller assignments.
2. Seller chooses SkyNet, completes the existing international booking and exporter KYC forms, and supplies the rating origin hub code. Origin hub codes such as `DEL` are distinct from the pickup postcode. The docket origin is the documented international country code `IN`.
3. Seller saves a draft, loads live account rates, chooses an API-enabled offer and supplies an unused **carrier-allocated tracking number**, DDU/DDP terms, and carrier-confirmed free-form invoice type ID for goods. SkyNet’s workbook restricts delivery terms to DDU/DDP, even though the HTML lists more terms. The original customs route and invoice classification are retained independently.
4. All goods lines require unit weight in kilograms and explicit IGST amount (zero where applicable), in addition to the existing HS code, quantity, unit, value and box allocation. Documents require provider invoice/reference number, date and explicit declared value even though goods invoice lines are omitted.
5. Seller saves the completed order. Admin reviews exporter, pickup, selected documents, service acceptance and handling of customs fields not represented by the provider API. Editing the order, KYC or pickup invalidates the existing review.
6. Seller obtains a fresh quote (15-minute validity), confirms the account rate/final carrier adjustments, and explicitly authorises KYC sharing. The quote is bound to rating inputs, package dimensions, pickup and account credentials. The selected service must match a bookable offer from that quote.
7. Identity documents matching the exporter’s provider KYC type are shared with expiring, HMAC-signed HTTPS URLs. URLs are scoped to one document, seller and submitted booking, expire after 15 minutes, and reveal no persistent public document URLs. Existing encrypted document downloads remain unchanged. Uploading new KYC evidence resets exporter review.
8. An advisory lock and unique carrier tracking-number reservation persist a `booking_pending` journal before the upstream POST. The application never automatically retries a shipment. A timeout, rejection or unrecognised success response stays pending for reconciliation rather than creating duplicates. A response must explicitly confirm success and return the submitted tracking number before the order becomes booked. Admin can use **Reconcile SkyNet booking** on the existing shipment review screen: only a successful tracking lookup that confirms the exact submitted number marks it booked. No shipment is resubmitted and unmatched outcomes remain pending.
9. Confirmed bookings retain encrypted exporter, pickup, shipment, document, quote and carrier-result snapshots. The normal seller tracking page reads SkyNet’s `docket_info` and `docket_events` response. Admin can inspect the order using the existing international review screen and check tracking in the SkyNet card.

No database reset or destructive seed is required. Existing encrypted JSON storage holds credentials, quotes and journals; international tables are already provisioned by the application. `STORE_CREDENTIALS_KEY`, a public HTTPS `API_PUBLIC_URL`, and the existing `LIVE_COURIER_BOOKING_ENABLED=true` switch are required for live shipment submission. Account credentials must be saved through the protected admin card; the supplied account password is not embedded in the code or seeded into a different environment.

## Validation and remaining carrier checks

Live non-purchasing verification on 15 December 2026 succeeded for authentication, rates (the account returned SKYNET PREMIUM DDU), and tracking of a shipment already present in the signed-in customer portal. The rate endpoint only accepts actual weight, not package dimensions: final volumetric weight and surcharges remain carrier billing decisions. INR is the account-rate display currency for this India integration.

No paid test shipment was submitted. The supplied HTML/workbook do not document the create-docket success/label response schema, so confirmation parsing deliberately fails closed on unfamiliar responses. The first authorised real shipment must confirm the account’s invoice-type ID, AWB allocation, KYC retrieval and actual returned label envelope. Manual clearance review remains required for customs information absent from this legacy API. No claim of live customs release is made.

Sources: [SkyNet rate API documentation](https://skylink.skynetww.com/documentation/show_rate_documentation_v3), [SkyNet label API documentation](https://skylink.skynetww.com/documentation/show_label_documentation_v3), [provider API workbook](https://skylink.skynetww.com/media/shaktistarintl/SKYLINK_API_DETAILS.xlsx), and the supplied tracking endpoint specification. Documentation was read in the user’s authenticated Chrome session. No account password or bearer token belongs in this repository.
