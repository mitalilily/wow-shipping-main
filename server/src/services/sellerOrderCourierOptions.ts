import { and, eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, couriers, orderNotDeleted } from "../db/schema.js";

/** DISTINCT must order by its selected expression in PostgreSQL. Sorting the
 * returned names also handles custom display names consistently. */
export async function sellerOrderCourierOptions(userId: string, orderType?: string, executor: Pick<typeof db, "selectDistinct"> = db): Promise<string[]> {
  const rows = await executor.selectDistinct({
    name: sql<string>`coalesce(nullif(${couriers.metaData}->>'displayName',''),${couriers.name})`,
  }).from(orders).innerJoin(couriers, eq(orders.courierId, couriers.id))
    .where(and(eq(orders.userId, userId), orderNotDeleted,
      orderType ? eq(orders.orderType, orderType.toLowerCase()) : undefined));
  return rows.map(row => row.name).sort((a, b) => a.localeCompare(b));
}
