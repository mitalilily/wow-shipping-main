import { sql } from "drizzle-orm";

import { orders } from "../db/schema.js";

/**
 * Date used for seller/admin order-table ordering.
 *
 * Store-synced orders should sit in the same order the merchant sees in the
 * store. Their internal `orders.created_at` is the import/retry time, so a
 * recovered old Shopify order can otherwise jump above a newer Shopify order.
 * Manual orders have no store link and keep their normal internal timestamp.
 */
export const effectiveOrderCreatedAt = sql<Date>`coalesce(
  (
    select
      case
        when so.normalized->>'createdAt' ~ '^\\d{4}-\\d{2}-\\d{2}T'
        then (so.normalized->>'createdAt')::timestamptz
        else null
      end
    from store_orders so
    where so.order_id = ${orders.id}
      and so.normalized->>'createdAt' is not null
    order by so.updated_at desc
    limit 1
  ),
  ${orders.createdAt}
)`;
