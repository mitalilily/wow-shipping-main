# M5C international API

Source: https://documenter.getpostman.com/view/9949842/2sA3s4mAH1

The collection is named M5C Old API. HTTP examples are called over verified
HTTPS at https://apiv2.m5clogs.com, with redirects disabled. Tokens are cached
in server memory until before expiry and never returned to the browser.

## Credentials

Admin > Rate Card > Service Providers / Credentials > M5C International.
Each account needs only Account Code, Username, Password and Access Key.
Keep the four supplied accounts separate. Choose the default booking account
explicitly and enable it. Live purchasing also respects the existing
LIVE_COURIER_BOOKING_ENABLED=true server setting. Blank secret fields preserve saved values. Customer
name and manually entered bearer tokens are unnecessary.

Secrets are encrypted using the existing STORE_CREDENTIALS_KEY. Account reads
expose only code, username, activation and default selection. No supplied secrets
belong in source, fixtures, documentation or seeds.

All four supplied logins authenticated over HTTPS. The two unbranded accounts
returned 14 services each and the two branded accounts returned 23 each. This does not prove the Access Key works for booking or that
all services are available to all four accounts.

## Connected API flows

| M5C endpoint | App flow |
| --- | --- |
| POST /token | Automatic authentication and admin connection check |
| GET /api/GetService/GetServiceList, account JSON body | Admin service list and seller service selector |
| POST /api/shipping/AddShipment | Standard booking and DHLLabel variation |
| POST /api/Shipping/AddShipmentCSBV | CSB-V booking |
| POST /api/Track/GetTrackings | Owned shipment tracking and admin lookup |
| POST /api/Manifest/CreateManifest | Admin manifest form, explicit live confirmation |
| POST /api/GETOTP/DHLOTP | Sender OTP request, explicit confirmation |

DHLLabel is AddShipment with OTP and optional base64 shipper KYC; it is not a
separate endpoint. Carrier labels are validated as PDF and protected by ownership
checks. Booking results and labels are encrypted. Existing platform settings
store account configuration and submission journals; no new schema migration or
secret-bearing seed is needed.

## Seller booking

Assign M5C in International Shipping management. Select a service in the
international order form and save with Add Order before booking. Sender pickup
must be active and owned; international KYC must be approved. Required shipment
data includes recipient address/contact/country, kg weight, centimetre dimensions,
products, quantity, unit prices, HSN codes and customs currency.

CSB-V additionally requires IEC, AD code, invoice number/date, invoice terms,
export type, explicit IGST paid and cess. DHL may require sender OTP and a
PDF/JPG/PNG shipper KYC attachment.

Explicit live confirmation submits to the configured account. A persistent journal
blocks concurrent/repeated submission. Unknown outcomes remain blocked: reconcile
the stable reference with M5C before manual recovery. No automatic purchase retry
runs after a timeout.

The collection has no rate-quote, cancellation, pickup, invoice or serviceability
endpoint. Charges are billed to the configured M5C account. WOW wallet charging
for M5C is not implemented and is disclosed at booking. No rate is invented.

Validation covers mocked provider transport and error handling plus read-only live
authentication/service discovery. No live shipment, manifest or SMS was created.
A controlled live booking with the selected account and compliant sender is still
required before end-to-end production purchasing can be certified.
