# Wallet and credit consistency

Used prepaid credit is the negative portion of the wallet balance:
`used = max(0, -wallet balance)`. A positive wallet balance must not consume credit.
Repayment restores available credit, not the assigned credit limit.

Wallet adjustment, booking, recharge, cancellation refund and weight correction
now synchronize the wallet, immutable wallet transaction, credit usage and credit
activity inside the same database transaction. Lock order is wallet then credit.
A failed credit write rolls the complete mutation back. COD settlement uses the
locked wallet overdraft, so stale stored usage cannot collect an old debt twice.
Inactive credit accounts still accept repayments; booking permissions remain
unchanged.

## Authorised manual admin debit

Admins with `wallet.adjust` permission and access to the target seller may debit
an already-negative wallet, including beyond its assigned credit limit. This
private server policy is used only by the manual adjustment service, never a
request-body switch or transaction metadata flag. Generic wallet debits and
automatic weight-discrepancy acceptance retain their existing cash-only checks.

The full debt is reflected in used credit (even above limit), available credit
is floored at zero, and the assigned limit is never raised. Shipment booking
still requires `wallet balance - shipping charge >= -active credit limit` (zero
limit without an active account). Repayment restores booking capacity only when
the remaining capacity covers the next shipment. Each manual debit records actor,
reason, before/after balances and `admin_manual_unbounded` policy in the audit.
No previously rejected debit is replayed automatically; no financial backfill is
required for this policy change.

The admin adjustment UI sends an operation UUID, retains it on retries and blocks
double clicks. Matching concurrent/replayed requests return the original mutation;
reuse with different details returns 409. Existing keyless API clients remain
compatible but do not gain request replay protection. Razorpay payment IDs are
also deduplicated inside the wallet transaction.

## Read-only check and guarded repair

Inside the backend environment:

```sh
node dist/scripts/reconcileWalletCredit.js
node dist/scripts/reconcileWalletCredit.js --apply
```

Default mode never writes. Apply changes only stored credit usage and appends an
explicit reconciliation entry, only when the wallet ledger net equals the wallet
balance. Missing or inconsistent ledgers are blocked, not guessed or silently
written off. Neither mode moves wallet cash, changes limits or removes history.
The 15-minute monitor only logs and notifies admins; it never moves money.

## Historical manual repayment audit

```sh
node dist/scripts/reconcileWalletCredit.js --user-id=SELLER_UUID --historical-wallet-transaction=WALLET_TRANSACTION_UUID
# After reviewing the dry-run and taking a backup, repeat with --apply.
```

This explicit, ownership-checked operation adds at most one zero-value historical
audit note, linked to the original legacy admin credit. The note records the
original event time and actual overdraft released; it is created now, not
backdated. Current usage is not reduced again and no new wallet credit is made.
It is not a reconstruction of every historic credit-ledger entry. Historical
balance reconstruction compares full-precision database timestamps.

## Verification

`npm test` and `npm run build` in server; `npm run build` in admin.
Opt-in `WALLET_CREDIT_QA=1 node dist/tests/walletCredit.integration.js` creates and
removes an empty isolated schema. It exercises authenticated adjustment requests,
partial/excess repayment, concurrent booking/COD settlement, rollback, replay,
inactive accounts, recharge, cancellation and guarded historical repair. Provider
and payment calls are mocked; no real seller finances are mutated.
`scripts/qa-wallet-credit-ui.cjs` intercepts financial requests to test admin
double-click/retry behavior, refresh and historical audit labels. Supply an
explicit `QA_ADMIN_URL` target; there is no preset host or local instance.
