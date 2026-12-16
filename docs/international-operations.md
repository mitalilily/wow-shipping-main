# International shipping operations

Seller navigation: Orders → International Orders; Tools → Track Shipments / International Tracking. Admin navigation: Shipment Booking → Book International Shipment / International Orders / International Tracking. International KYC & Documents is under Settings and linked directly from each admin order row; domestic KYC stays under Seller Onboarding → KYC Request.

New drafts use an unassigned courier. Complete recipient, pickup, contents and packages, save, then check destination availability and current plan prices. Select a live priced service and confirm the final courier quote before paying. No markup is chosen automatically. The optional invoice/importer/special-handling disclosure contains overrides; invoice number/date/type derive from the order where omitted. Carrier-required or declared special-goods information is still validated at booking. Exporter KYC remains an account-level requirement, with no separate per-order approval.

Admins open seller drafts through an authenticated seller-scoped workspace. Seller plan rates, owned pickup/documents, wallet charges, quote expiry, idempotency and uncertain-result reconciliation apply unchanged. The authenticated administrator remains the audit actor; no seller impersonation token is returned to the browser.

Both order lists support search, status counts/tabs, pagination, row selection and per-order tracking. Select up to 20 drafts for a booking review, choose each service and explicitly confirm the total charge and document sharing. Purchases run sequentially and are never automatically retried. Close and request fresh quotes after an error or price change. Select up to 50 rows to download a ZIP of original labels or attached invoices; missing files are listed in download-errors.txt.

Bulk cancel calls the configured courier cancellation API for booked Shipmozo orders; unsupported courier cancellation is reported per order. Pending results require reconciliation. Unbooked drafts can be cancelled or deleted; deletion never removes booked/AWB history. Cancellation does not fabricate a refund; carrier billing adjustments follow the existing reconciliation flow.

OTP entry accepts full paste/autofill and uses an explicit Verify & sign in button. A resend retains the current unexpired code and failed-attempt count, so delayed delivery does not make the received code stale. Successful codes are consumed once. Authentication/session integration is tested against an isolated database with mocked mail; shipment purchasing is mocked in automated tests.
