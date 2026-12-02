/** Dry-run by default. No provider calls, AWB assignment, wallet writes or
 * changes to booked/deleted/edited orders. Locks protect against concurrent
 * booking claims and saves; only locally unbooked, non-pending drafts qualify.
 */
import "dotenv/config";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { orders, storeOrders } from "../db/schema.js";
import { partialCodDraftRepairPlan } from "../services/partialCodDraftRepair.js";

const apply = process.argv.includes("--apply");
async function main() {
  await connectDB();
  const candidates = await db.select({ id: orders.id }).from(orders).where(and(isNull(orders.awb), isNull(orders.deletedAt), inArray(orders.status, ["draft", "ready_to_ship"]),
    sql`EXISTS (SELECT 1 FROM store_orders s WHERE s.order_id=${orders.id} AND s.platform='shopify' AND (s.normalized->>'paymentStatus'='partially_paid' OR s.financial_status='partially_paid'))`));
  const summary = { mode: apply ? "apply" : "dry-run", scanned: candidates.length, changed: 0, unchanged: 0, skipped: {} as Record<string, number> };
  for (const { id } of candidates) {
    const outcome = await db.transaction(async tx => {
      if (apply) await tx.execute(sql`LOCK TABLE booking_attempts IN SHARE ROW EXCLUSIVE MODE`);
      const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for("update");
      if (!order) return { skip: "missing" };
      const pending = await tx.execute(sql`SELECT 1 FROM booking_attempts WHERE user_id=${order.userId} AND (draft_order_id=${id} OR seller_order_id=${order.orderId})
        AND (status IN ('in_progress','awb_pending','unknown','provider_accepted','succeeded') OR provider_order_id IS NOT NULL OR provider_shipment_id IS NOT NULL OR awb IS NOT NULL) LIMIT 1`);
      if (pending.rows.length) return { skip: "provider_attempt_requires_review" };
      const [store] = await tx.select().from(storeOrders).where(and(eq(storeOrders.orderId, id), eq(storeOrders.userId, order.userId), eq(storeOrders.platform, "shopify")))
        .orderBy(desc(storeOrders.updatedAt)).limit(1).for("update");
      if (!store) return { skip: "missing_store" };
      const plan = partialCodDraftRepairPlan(order, store);
      if ("skip" in plan || !plan.changed) return plan;
      if (apply) {
        const metadata = { ...plan.metadata, partialCodBackfillOriginal: (order.metadata as any)?.partialCodBackfillOriginal ?? {
          paymentMode: order.paymentMode, codAmount: order.codAmount,
          storeOrder: (order.metadata as any)?.storeOrder ?? null,
          partialCodSnapshot: (order.metadata as any)?.partialCodSnapshot ?? null,
        } };
        await tx.update(orders).set({ paymentMode: "cod", codAmount: String(plan.cod), metadata, updatedAt: new Date() })
          .where(and(eq(orders.id, id), isNull(orders.awb), isNull(orders.deletedAt), inArray(orders.status, ["draft", "ready_to_ship"])));
      }
      return plan;
    });
    if ("skip" in outcome) { const reason = outcome.skip!; summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1; }
    else if (outcome.changed) { summary.changed++; console.log(JSON.stringify({ id, total: outcome.total, cod: outcome.cod, action: apply ? "repaired" : "would_repair" })); }
    else summary.unchanged++;
  }
  console.log(JSON.stringify(summary));
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => disconnectDB());
