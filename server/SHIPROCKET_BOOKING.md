# Resumable Shiprocket bookings

Normal booking remains create order -> assign selected courier/AWB -> atomic seller wallet/credit debit and local order save. This change does not automatically switch couriers or retry/ship in the background.

Before the create request, `booking_attempts` pins the external reference, provider account and a hash of the shipment payload/courier. The returned order and shipment IDs are saved **before** AWB assignment. Pending retries read that exact shipment, use an existing AWB if one already exists, or retry AWB assignment without creating another order. Changed payload/account selections fail closed; restore the original selection/details or reconcile with support.

On a confirmed provider-funding failure, the specific account enters a 60-second cooldown (all its courier services, not other accounts). Following cooldown only one controlled probe is admitted; success unpauses the account, another funding rejection renews the cooldown. A lost probe lease is recoverable after two minutes. There is no assumed/estimated provider-wallet threshold and no seller-wallet debit for an unconfirmed AWB.

An ambiguous booking is not retryable for two minutes. Recovery reads the existing shipment, or searches Shiprocket orders by the **exact pinned `channel_order_id`**. Missing/ambiguous/cancelled results remain pending for support; they never authorize another create. A crashed in-progress claim can be reclaimed after its 30-minute lease, but still goes through the same reconciliation rules. Credential failures cannot reset an ambiguous create.

Historical failed attempts without a saved external reference require manual reconciliation. Do not identify duplicates by buyer phone/name alone; replacement shipments and different COD values may be legitimate. This release does not delete/cancel historical provider drafts or move historical wallet funds. Existing cancelled-order rules remain unchanged: a genuinely new shipment uses a new order reference.

Admin in-app event: `admin.provider_booking_paused`. Raw provider details stay admin-side; seller errors are white-labelled.

Schema bootstrap is additive/idempotent at startup: two nullable columns on `booking_attempts`, plus `provider_booking_blocks`. Rollback can leave these unused additions intact.

Tests:

```sh
npx tsx --test src/tests/shiprocketBooking.test.ts
SHIPROCKET_BOOKING_QA=1 node dist/tests/shiprocketBooking.integration.js
```

Integration QA requires the existing database configuration. It creates empty, randomly named `qa_shiprocket_booking_*` table clones, stubs every courier HTTP call, disables cloud storage in the child process, and drops its schema on completion. Never use real seller/courier credentials as test fixtures.
