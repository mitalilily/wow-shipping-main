import { and, eq, inArray } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders } from "../db/schema.js";
import { manifestOrders, type ManifestResult } from "./manifestService.js";
import { AppError } from "../utils/AppError.js";

/**
 * Bulk manifest guard.
 *
 * There is deliberately no ceiling on the selection size, no same-courier rule
 * and no B2C-only rule. Sellers manifest a whole day's despatch in one go and
 * every limit here was a guess about their volume that turned into "why can't I
 * select all of them?". What is left is the only thing this function can
 * usefully assert: every id in the request is a real order belonging to the
 * caller.
 *
 * A mixed selection is fine — the manifest PDF is split brand-wise (one
 * numbered section per courier brand, each on its own page) and pickups are
 * raised per order — and so is a large one: any order a courier rejects is
 * reported individually in `errors` and left in its previous status.
 */
export async function bulkManifestOrders(
  orderIds: string[],
  userId: string,
): Promise<ManifestResult> {
  // De-duplicate first: the count check below is what proves every selected id
  // belongs to this seller, and a repeated id would otherwise fail it.
  const ids = [...new Set(orderIds)];
  if (ids.length === 0) {
    throw new AppError(400, "No order IDs provided");
  }

  const rows = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(inArray(orders.id, ids), eq(orders.userId, userId)));

  if (rows.length !== ids.length) {
    throw new AppError(404, "One or more orders were not found");
  }

  return manifestOrders(ids, userId);
}

/** @deprecated Kept for callers still using the B2C-era name. */
export const bulkManifestB2COrders = bulkManifestOrders;
