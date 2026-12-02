# Buyer shipping notifications

- Seller shipment email remains the existing daily seller digest. It is separate from Shopify's notifications to the buyer.
- The first Shopify fulfillment retains the integration's normal shipping-confirmation preference. Tracking repairs and updates on an existing fulfillment always use `notify_customer: false`, even when a caller supplies a true override. Unchanged tracking number/company/URL is not reposted.
- Genuine current shipment milestones continue to use Shopify fulfillment events. Shopify's authoritative event history deduplicates the same status and scan time; Delivered remains deduplicated across the fulfillment. A genuinely later OFD reattempt can produce another milestone under the merchant's Shopify notification settings.
- Shiprocket status processing is serialized per AWB across webhook/poll callbacks; Shopify writes are serialized per shop/order, including calls from separate adapter instances. Running multiple backend workers requires cross-worker locking as well.
- Shiprocket webhook scan arrays are archived for tracking history, but only the callback's current status enters the state machine. Historical scans do not replay wallet, NDR, merchant webhook, seller digest or Shopify notification side effects.
- Older Shiprocket callbacks are retained as historical events without rewinding the current state. The comparison uses actual courier timestamps, not a status ranking. A separate last-observed courier scan watermark advances for repeated current statuses without changing the original dated status transition.
- No historical email backfill is run: already sent messages cannot be recalled, and replaying old shipments would risk more notifications.

Verification: adapter unit tests cover silent changed tracking, unchanged tracking, first confirmation and concurrent duplicate milestones. `BUYER_NOTIFICATION_QA=1 node dist/tests/buyerNotifications.integration.js` uses disposable database tables and mocked Shopify HTTP to exercise booking, replayed history, repeated/late callbacks, real NDR/OFD reattempts and delivery without external email/provider calls or production-row writes.
