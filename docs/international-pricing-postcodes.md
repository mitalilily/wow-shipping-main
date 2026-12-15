# International live pricing and postcode directory

Shipmozo and SkyNet obtain purchase quotes on the server. Admin chooses the percentage under **International Shipping → Live international pricing**. No value is seeded or assumed. Blank means unconfigured and blocks seller quotes/bookings; explicitly saving `0` permits at-cost pricing. This is a provider-wide setting for all sellers, independent of domestic zone/slab cards. M5C is unchanged because the supplied API has no quotation endpoint.

The selected percentage applies to the returned INR quote **total**, including whatever charge components the provider includes. It is markup on cost, not profit margin as a percentage of revenue. Amounts are rounded to paise. Unknown currencies and invalid/zero totals fail closed. The seller APIs allowlist service information and final selling totals; purchase costs, raw charge components, provider notes and percentages stay server-side. Admin shipment review shows cost and selling price separately.

Quotes remain bound to the existing saved shipment/account fingerprints and expire after 15 minutes. Booking requires the current policy, quote ID and explicit acceptance of its selling total. Old quotes issued before this release must be refreshed. Changing a percentage invalidates previous quotes, even if the new percentage is identical.

The accepted selling total is debited from the seller's INR wallet in the same database transaction as the single-submission journal. An immutable international charge record retains the purchase cost, selling price and percentage. The wallet transaction exposes only the seller charge. Insufficient cash blocks submission; this path does not introduce international credit terms. Provider confirmation marks the charge confirmed. Duplicate submissions cannot create a second debit or carrier booking.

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
