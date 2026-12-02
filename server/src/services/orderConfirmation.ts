import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, orderNotDeleted } from "../db/schema.js";
import { AppError } from "../utils/AppError.js";

export const unbookedOrder = and(inArray(orders.status, ["ready_to_ship", "draft"]), isNull(orders.awb))!;
export const hasSellerConfirmation = sql`coalesce(${orders.metadata}->'sellerConfirmation'->>'confirmedAt', '') <> ''`;

export async function confirmSellerOrder(id: string, userId: string, actorId = userId) {
  // Atomic predicate and merge, with no courier or financial side effects.
  const [order] = await db.update(orders).set({
    metadata: sql`coalesce(${orders.metadata}, '{}'::jsonb) || jsonb_build_object('sellerConfirmation',
      CASE WHEN ${hasSellerConfirmation} THEN ${orders.metadata}->'sellerConfirmation'
      ELSE jsonb_build_object('confirmedAt', ${new Date().toISOString()}::text, 'confirmedBy', ${actorId}::text) END)`,
    updatedAt: new Date(),
  }).where(and(eq(orders.id, id), eq(orders.userId, userId), orderNotDeleted, unbookedOrder)).returning();
  if (!order) throw new AppError(409, "Only your unbooked, active draft orders can be confirmed. Refresh the list.");
  return order;
}

/** Idempotent undo, only while still a seller-owned draft with no booking claim. */
export async function undoSellerConfirmation(id: string, userId: string, actorId = userId) {
  const at = new Date().toISOString();
  const [order] = await db.update(orders).set({
    metadata: sql`coalesce(${orders.metadata},'{}'::jsonb) || CASE WHEN ${hasSellerConfirmation} THEN
      jsonb_build_object('sellerConfirmation',jsonb_build_object('undoneAt',${at}::text,'undoneBy',${actorId}::text),
        'sellerConfirmationHistory',coalesce(${orders.metadata}->'sellerConfirmationHistory','[]'::jsonb) ||
          jsonb_build_array(${orders.metadata}->'sellerConfirmation' || jsonb_build_object('undoneAt',${at}::text,'undoneBy',${actorId}::text)))
      ELSE '{}'::jsonb END`,
    updatedAt: new Date(),
  }).where(and(eq(orders.id,id),eq(orders.userId,userId),orderNotDeleted,unbookedOrder,
    sql`not exists(select 1 from booking_attempts b where b.draft_order_id=${orders.id}
      and b.status in ('in_progress','awb_pending','unknown','provider_accepted'))`)).returning();
  if(!order) throw new AppError(409,"Only your unbooked draft can be undone. A booking in progress or pending reconciliation cannot be undone. Refresh the list.");
  return order;
}
