# International live pricing and postcode directory

Admin > **Rate Card > International Pricing** (`/pricing/international`) follows **Select plan > Add Courier > Set rate (%)**. The plan table contains only explicitly added couriers. The full configured catalogue is available only in Add Courier. Each courier has its own margin on each plan. There are no country, weight, slab or seller-specific price editors. New plans have no couriers or default margins; legacy provider settings do not enroll or price services automatically.

The backend uses the existing seller plan (`users.plan`, with the domestic `basic` fallback). Adding is idempotent and leaves the rate unconfigured. Explicit `0` means at-cost pricing. Removing affects only that plan. Quotes and bookings reject couriers that are not added, lack a rate, are disabled, belong to another account or were changed/removed after quoting. Re-adding creates a new revision. Completed bookings preserve the original price and actual courier name/logo.

Shipmozo and SkyNet quotes are filtered to individually added and priced services on the assigned plan. Only the final selling price reaches sellers; cost and percentage remain internal. Margins use integer paise rounding on verified INR totals. Quotes expire after 15 minutes, bind shipment/pickup/account and require explicit acceptance. Plan and courier rules are locked and rechecked before wallet debit and single-submission journal commit.

**M5C remains available in Add Courier and supports saving a margin. Its API has no purchase-quote endpoint, so paid booking remains unavailable until verified cost quoting is supplied.** Old country/weight rate data is preserved for history, but the editor and live fallback are retired. No cost or unpriced purchase is invented.

Official M5C, Shipmozo and SkyNet logos identify integrations in the admin interface. Seller screens use actual courier names/logos and generic shipping text. Original courier labels retain their contents and barcodes through the existing carrier/cache download flow. Original attached seller invoice/packing-list PDFs can be downloaded without regeneration; only the owner's attached PDF is eligible. Missing/ambiguous originals require attaching or selecting the correct file. No carrier billing-invoice endpoint is invented. An original PDF may itself contain provider branding; removing it would make a modified copy, so contents are preserved.

## Testing and red flags

Run:

```sh
npm run check:international-pricing --workspace=server
node --import tsx --test server/src/tests/internationalPricing.test.ts server/src/tests/shipmozo.test.ts server/src/tests/skynet.test.ts server/src/tests/internationalCompliance.test.ts
npm run build
```

The integration check creates an in-memory PostgreSQL database and replaces **all** carrier calls. It tests quotation privacy, configurable pricing, stale policy rejection, seller ownership, simultaneous booking, wallet debit, insufficient funds, uncertain outcomes, and the live-booking gate. Its sample percentages are fixtures only and never configure production.

**Red flags before a real booking:**

- There is no documented free/sandbox shipment mode in these integrations. Rate requests do not purchase a shipment; **Book shipment creates a real carrier shipment and reserves a real seller wallet charge**. The `LIVE_COURIER_BOOKING_ENABLED` server switch and explicit booking confirmation still apply. Never use fabricated recipient/KYC data for a live test.
- Admin must first add and price the courier on the assigned plan and approve the existing exporter/clearance pack. SkyNet also requires a genuine unused carrier-allocated tracking number and carrier-confirmed invoice type where applicable.
- SkyNet's rating endpoint accepts actual weight, not dimensions. Volumetric weight, remote-area fees, duties and other final adjustments are not guaranteed by that quote.
- A timeout or unclear carrier response leaves the order pending and the charge reserved. Reconcile the original carrier reference; **do not retry or automatically refund**. Confirmed cancellations and final charge differences also require existing admin wallet/billing reconciliation. This release does not infer a carrier refund or silently apply an adjustment.
- Paid end-to-end purchasing is not certified by mocked tests. The first real shipment must verify carrier acceptance, AWB, label, tracking and invoice reconciliation.

## Worldwide postcodes

**Serviceability → Domestic PIN codes** retains the Indian master. **International postcodes** is a country-first, paginated directory. Authenticated sellers can search the same directory and select optional address suggestions in the international form. Missing matches never determine courier coverage or block manual address entry. Partial prefixes are labelled and must be completed by the sender.

Country/territory metadata is included from GeoNames. Postcode data is imported into separate additive tables, never the Indian locations table. The importer downloads all supported countries and the full CA, GB and NL files, skips India, preserves text/leading zeros/spaces, deduplicates locality records, records source checksums and import time, and replaces each archive's affected countries atomically. A failed download/parse retains the previous data for that archive. Do not run the large import in API startup.

```sh
# Load the production environment through your normal secret manager first.
npm run import:global-postcodes --workspace=server
# Optional country-specific refresh, e.g. POSTCODE_IMPORT_COUNTRIES=GB
```

The built server equivalent is `node server/dist/scripts/importGlobalPostcodes.js` from the release root. Run as the application user with its existing database environment. Re-run regularly to refresh data. No credentials or bulk postcode archives belong in Git.

Source/license: [GeoNames postcode downloads and coverage](https://download.geonames.org/export/zip/readme.txt), CC BY 4.0; visible attribution is included in admin and seller suggestions. GB full codes include Royal Mail copyright/database rights 2022. Several country datasets contain partial codes; unsupported/unloaded countries remain selectable and are labelled accordingly. This is the maximum available data from this source, **not a claim that every active postcode worldwide is present**. Some destinations do not use postcodes. Carrier APIs remain responsible for shipment-specific acceptance; a directory entry never marks a route serviceable.
