import { and, asc, eq, isNotNull, or, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import {
  b2bAdditionalCharges,
  b2cPricing,
  couriers,
  sellerCourierPriorities,
  users,
} from "../db/schema.js";
import { AppError } from "../utils/AppError.js";

export type SellerPriorityCourier = {
  courierId: string;
  name: string;
  logo: string | null;
  priority: number;
};

let schemaReady: Promise<void> | null = null;

/**
 * Production does not automatically run Drizzle migrations. Keep the small,
 * additive table self-healing at boot just like booking_attempts so deploying
 * code and database support cannot get out of step.
 */
export function ensureCourierPrioritySchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS seller_courier_priorities (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          courier_id uuid NOT NULL REFERENCES couriers(id) ON DELETE CASCADE,
          priority integer NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        )
      `);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS seller_courier_priorities_user_courier_uq ON seller_courier_priorities(user_id, courier_id)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS seller_courier_priorities_user_priority_idx ON seller_courier_priorities(user_id, priority)`);
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

/** Couriers the seller can legitimately rank: enabled and present on their current B2C or B2B rate card. */
export async function availablePriorityCouriers(userId: string): Promise<Array<Omit<SellerPriorityCourier, "priority">>> {
  const seller = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { plan: true },
  });
  if (!seller) throw new AppError(404, "Seller account not found");

  const rows = await db
    .select({ courierId: couriers.id, name: sql<string>`coalesce(nullif(${couriers.metaData}->>'displayName',''),${couriers.name})`, logo: couriers.logo })
    .from(couriers)
    .leftJoin(b2cPricing, and(eq(b2cPricing.courierId, couriers.id), eq(b2cPricing.plan, seller.plan ?? "basic")))
    .leftJoin(
      b2bAdditionalCharges,
      and(
        eq(b2bAdditionalCharges.courierId, couriers.id),
        eq(b2bAdditionalCharges.plan, seller.plan ?? "basic"),
        eq(b2bAdditionalCharges.isActive, true),
      ),
    )
    .where(and(eq(couriers.isEnabled, true), or(isNotNull(b2cPricing.id), and(isNotNull(b2bAdditionalCharges.id), eq(couriers.serviceProvider, "shipmozo")))))
    .orderBy(asc(couriers.name));

  // A B2B rate card has one row per origin/destination zone; collapse that to
  // one courier in the seller-facing catalogue.
  return [...new Map(rows.map((row) => [row.courierId, row])).values()];
}

export async function getSellerCourierPriorities(userId: string): Promise<SellerPriorityCourier[]> {
  await ensureCourierPrioritySchema();
  const [available, saved] = await Promise.all([
    availablePriorityCouriers(userId),
    db
      .select({ courierId: sellerCourierPriorities.courierId, priority: sellerCourierPriorities.priority })
      .from(sellerCourierPriorities)
      .where(eq(sellerCourierPriorities.userId, userId))
      .orderBy(asc(sellerCourierPriorities.priority), asc(sellerCourierPriorities.createdAt)),
  ]);
  const availableById = new Map(available.map((courier) => [courier.courierId, courier]));
  const priority: SellerPriorityCourier[] = [];
  for (const savedCourier of saved) {
    const courier = availableById.get(savedCourier.courierId);
    if (courier) priority.push({ ...courier, priority: priority.length + 1 });
  }
  return priority;
}

/** IDs in live seller order. Route serviceability is evaluated later, per draft. */
export async function sellerPriorityCourierIds(userId: string): Promise<string[]> {
  return (await getSellerCourierPriorities(userId)).map((courier) => courier.courierId);
}

/** Replace, atomically, the seller's complete desired ordering. */
export async function setSellerCourierPriorities(userId: string, courierIds: string[]): Promise<SellerPriorityCourier[]> {
  await ensureCourierPrioritySchema();
  if (new Set(courierIds).size !== courierIds.length) {
    throw new AppError(400, "Each courier can only appear once in the priority list");
  }
  const available = await availablePriorityCouriers(userId);
  const availableIds = new Set(available.map((courier) => courier.courierId));
  const invalid = courierIds.find((id) => !availableIds.has(id));
  if (invalid) throw new AppError(400, "A courier in this list is not available on your current rate card");

  await db.transaction(async (tx) => {
    await tx.delete(sellerCourierPriorities).where(eq(sellerCourierPriorities.userId, userId));
    if (courierIds.length > 0) {
      await tx.insert(sellerCourierPriorities).values(
        courierIds.map((courierId, index) => ({ userId, courierId, priority: index + 1 })),
      );
    }
  });

  const byId = new Map(available.map((courier) => [courier.courierId, courier]));
  return courierIds.map((courierId, index) => ({ ...byId.get(courierId)!, priority: index + 1 }));
}
