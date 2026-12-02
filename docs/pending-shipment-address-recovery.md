# Pending shipment address correction

Only the seller's normal booking action assigns an AWB. Address maintenance
does not book, cancel, replace or debit anything.

## Retry contract

- Pin provider account, external reference, full request hash and immutable
  request hash before the first create request.
- A changed retry is allowed only for delivery address/name/email or a courier on the
  same account, with known existing order/shipment IDs and an identical
  immutable request (products, package, payment, value, COD, pickup and date).
- The original phone is immutable too. The provider can mask it as xxxxxxxxxx;
  that representation is accepted only after the trusted baseline (including
  the unchanged phone) matches. A changed/different phone remains blocked.
- Read the existing shipment before mutating anything. An existing AWB on a
  changed request requires support reconciliation, not another assignment.
- Verify the exact remote order/reference/shipment, unassigned status, money,
  products and package. Update only `/orders/address/update` if necessary.
- Read the order and shipment back. Commit the new full hash only after
  verification, then the seller-initiated request may assign the AWB.
- Rejected/unconfirmed updates stop. Timeout retries read first and never
  create another order. Account/financial/package changes remain blocked.
- Courier validation can still reject an invalid corrected address. The raw
  `awb_assign_error` now reaches existing seller-safe error formatting.

Draft saves retain server-owned storefront/discount/audit metadata. Genuine
financial edits refresh the financial snapshot instead of reusing stale totals.
Booking promotion also preserves the storefront financial context.

## Historical repair

Old checkpoints without an immutable baseline remain blocked on changed input.
Do not seed a baseline from today's edited draft. Use the original logged
create payload only when its SHA-256 exactly matches the saved full request
fingerprint (including original courier, COD and order type).

`repairPendingShiprocketEdits` requires an explicit manifest and order UUIDs.
It defaults to dry-run, verifies linked Shopify totals/items and the remote
unassigned order, and only restores financial metadata and the immutable
baseline. `--apply --sync-address` additionally holds the durable claim while
synchronizing the saved delivery address to the same provider order and reading
it back. It never calls create/AWB/cancel or changes wallet/credit. Protect the
manifest as customer data; retain a restricted backup outside Git.

Example (inside the backend container after a restricted database backup):

```
node dist/scripts/repairPendingShiprocketEdits.js --manifest=/secure/original-requests.json --order=UUID
node dist/scripts/repairPendingShiprocketEdits.js --manifest=/secure/original-requests.json --order=UUID --apply
```

Do not run live `createOrder` for QA. Unit tests mock courier HTTP. Integration
tests clone empty schemas and mock all courier HTTP, exercising corrected
drafts, timeouts, duplicate/concurrent requests, funding, wallet/credit, bulk
booking and rejected account/financial changes. Existing money/evidence suites
must also pass before deploying. Public health checks alone do not prove that
a courier will accept the customer's address.
