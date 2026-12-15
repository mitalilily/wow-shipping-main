# International live pricing and postcode directory

Admin > **Rate Card > International Pricing** (`/pricing/international`) uses the same plan assignment as B2C/B2B (`users.plan`, with the existing `basic` fallback). It lists the configured international service catalogue, including services without live quotes. There are no zones or seller-specific price overrides. The old live pricing form and seller-specific rate editor are removed from International Shipping; the isolated demo keeps its sample rate editor.

Admin explicitly sets a provider's markup **for the selected plan**. No percentage is seeded or copied from legacy global settings. Blank means unconfigured; explicitly saving `0` permits at-cost pricing. Changing a seller's plan, editing the plan markup, or deactivating the plan invalidates old unbooked quotes. Existing completed bookings retain their original price and recorded plan.

Shipmozo and SkyNet obtain INR purchase quotes on the server and apply the assigned plan's markup to the returned total. M5C has no documented quotation endpoint: admin enters a country, document/goods type, base weight/cost, additional weight/cost, maximum weight and carrier-confirmed volumetric divisor for each service/account under that plan. These are **purchase rate-sheet costs**, not guaranteed live carrier quotes. The configured provider markup gives the selling price. Manual rates are account-specific and use the sum of each package's greater actual/volumetric weight, rounded up to configured increments. Admin must include applicable carrier charges in the entered cost; later carrier/duty adjustments still require reconciliation.

**No configured rate card means no booking.** Seller courier selection hides providers without assigned-plan pricing. M5C's service list additionally requires a matching country, shipment type and package-weight rate on the current default booking account. Direct booking requests repeat these checks on the server; unpriced destinations, overweight shipments and stale rate-sheet revisions fail before any wallet debit or shipment submission. Inactive/unintegrated couriers are not made bookable merely by listing them in the admin catalogue.

The seller APIs allowlist service information and final selling totals. Raw purchase costs, charge components and percentages stay server-side; admin shipment review shows them. Markup is on cost, not revenue margin. Amounts are rounded to paise; invalid totals and unknown currencies fail closed.

Quotes expire after 15 minutes and remain bound to the saved shipment, pickup and credentials. Booking requires the quote ID and explicit acceptance of its selling total. The assigned plan, markup and manual rate revision are rechecked under transaction locks. An INR wallet debit and immutable charge record are committed with the single-submission booking journal; confirmed provider responses finalize the charge. Uncertain outcomes stay reserved for reconciliation, preventing automatic duplicate purchase or refund.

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
- Admin must first choose the markup and approve the existing exporter/clearance pack. SkyNet also requires a genuine unused carrier-allocated tracking number and carrier-confirmed invoice type where applicable.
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
