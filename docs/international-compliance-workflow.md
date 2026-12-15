# International booking and compliance v2

The existing order, exporter KYC, document upload and admin review pages now share
an extended encrypted record. No reset or migration is needed: the existing JSON
payloads and platform-settings clearance journal store the extra information.

## Seller flow

1. Maintain exporter legal name, individual/business classification, registered
   address, authorised contact, identity/address evidence and courier authorisation.
2. Businesses provide PAN and registration evidence, GST registration or documented
   exemption, IEC registration or documented exemption. AD code and customs port
   confirmation are checked for commercial export. Submit for the existing admin
   review. Existing approved legacy profiles need their missing details completed
   and reviewed before using live v2 booking.
3. Select Documents/Non-document goods, Gift/Sample/Commercial sale/Other purpose,
   and CSB-III/CSB-IV/CSB-V/Another approved route independently. Conflicting choices
   fail on the server. Other purposes/routes require an explanation.
4. Documents require a description and no-commercial-value declaration, not fake
   product prices or HSN lines. Goods require genuine value, eight-digit export HSN,
   manufacture/origin country, unit and package allocation per product.
5. Add every package with individual kg weight and cm dimensions. Invoice date is
   distinct from order date. Set duties payer, importer identifiers, marketplace
   reference and special-goods declarations where relevant. CSB-V retains per-line
   IGST/cess, not a shipment tax duplicated on each line.
6. Attach the exact owned document IDs to the shipment: authorisation, invoice and
   packing list for goods, gift/sample declaration, LUT/bond evidence or applicable
   safety/permit evidence. Save a draft at any time; ready submission performs KYC,
   ownership, required-field and document checks server-side.
7. Admin opens International Shipping > order reference > Review details, reviews
   the complete shipment, exporter and PDFs, and records acceptance/rejection with
   carrier clearance instructions. The UI uses the same stored order data.
8. Seller sees clearance status and instructions. Live M5C booking requires approval
   of the current order and KYC revision, live-booking enablement and explicit billing
   confirmation. Changing order/KYC/pickup details invalidates approval. Purchase timeout journals
   still prevent repeat submission. Booking retains encrypted exporter/document data.

## Carrier boundaries

The three selectors describe classification, purpose and proposed filing route;
admin review is not customs approval. M5C's legacy API does not expose every customs
field, licence upload, destination duty billing control or route-specific endpoint.
Reviewer instructions must record carrier acceptance and how extra information is
filed outside the documented request. No unknown fields or invented endpoints are
sent. CSB-V uses AddShipmentCSBV; other accepted cases use AddShipment with Dox/NDox.
Multi-package counts, package weights, line box/unit and distinct invoice date are
mapped. Non-M5C carriers retain their existing demo-only integration status.

No universal legal clearance guarantee is made. Destination/commodity permits,
restrictions, service eligibility and duty arrangements remain part of carrier
review. AWB creation and customs clearance are separate milestones. The retired
MEIS/Appendix-3C controls are removed from new order entry; M5C receives MEIS=NA.
Legacy profile preferences are retained for compatibility.

## Sources consulted

- CBIC courier regulations and the applicable customs filing routes:
  https://courier.cbic.gov.in/COURIER-IMPORTS-AND-EXPORTS.pdf
- Current commercial export value-cap removal (supersedes older published limits):
  https://static.pib.gov.in/WriteReadData/specificdocs/documents/2026/mar/doc2026331837101.pdf
- Carrier KYC/identity/address/authorisation requirements:
  https://mydhl.express.dhl/content/dam/downloads/in/en/mydhl-guides/kyc_courier_mode_imports_exports_faqs.pdf.coredownload.pdf
- Shipment and commodity requirements:
  https://developer.fedex.com/api/en-in/catalog/ship/v1/docs.html
- M5C provider contract:
  https://documenter.getpostman.com/view/9949842/2sA3s4mAH1
