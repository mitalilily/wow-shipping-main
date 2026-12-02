# Exact courier exception scans

Shiprocket can return `RTO LOCK` as the master tracking text while the matching activity reports `UNTRACEABLE` and `SHIPMENT SHORTAGE`. These fields are retained as courier evidence, not converted into a return or permanent loss by a substring match. Explicit confirmed RTO/final statuses remain authoritative.

The order retains its last confirmed workflow state. `courierException` supplies the exact activity/status/location/scan timestamp for seller, admin and public tracking presentation. New confirmed courier progress clears that display override. Exceptions trigger no wallet, NDR, Shopify-event or shipment-email side effects.

Visible timelines identify these scans as `courier_exception`, prefer the matching scan's exact label, and preserve the original raw response. Dated status SQL uses the same exception exclusion before trusting old canonical `rto_initiated` scan codes.

For a reviewed existing false-RTO order, run `node dist/scripts/repairCourierException.js --awb=78043506240` (dry run) and add `--apply` only after verifying the courier response. The transaction restores a proven prior movement state, records before/after evidence, reclassifies false scan codes and marks zero-charge false RTO audit rows `voided_exception`. It never deletes raw history, books/cancels a shipment, sends email, or modifies/refunds wallet entries. Genuine RTO history or any RTO charge blocks automatic correction. Re-running is a no-op.
