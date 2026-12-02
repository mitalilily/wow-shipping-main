import { orders } from "../db/schema.js";
import { sql, type SQL } from "drizzle-orm";

/**
 * A row is part of operational analytics only after the courier booking and
 * wallet debit have both succeeded. AWB/status alone is not sufficient:
 * cancelled shipments keep their AWB for history, and legacy/manual status
 * edits can exist without a charge.
 *
 * Booking debits use the seller's order number as `ref` and also copy it into
 * `meta.order_number`; accepting either keeps the rule compatible with older
 * ledger rows without broadening it to unrelated wallet credits.
 */
export function analyticsEligibleOrder(): SQL {
  return sql`(
    ${orders.awb} is not null
    and btrim(${orders.awb}) <> ''
    and ${orders.status} <> 'cancelled'
    and exists (
      select 1
      from wallet_transactions wt
      inner join wallets w on w.id = wt.wallet_id
      where w.user_id = ${orders.userId}
        and wt.type = 'debit'
        and wt.amount::numeric > 0
        and (
          wt.ref = ${orders.orderId}
          or wt.meta->>'order_number' = ${orders.orderId}
        )
    )
  )`;
}
