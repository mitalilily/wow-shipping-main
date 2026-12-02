import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { users } from "../db/schema.js";
import logger from "../config/logger.js";

/**
 * Public identifiers allocated from Postgres sequences.
 *
 * Two things needed a number nobody else could hold:
 *
 *  - **Seller code** (`WOW-10001`) — the company id printed on reports and shown
 *    on both panels, so an admin can tell whose orders a row belongs to without
 *    matching on a business name that two sellers can share.
 *
 *  - **System order id** (`WOWO-00000123`) — the shipment number we hand the
 *    aggregator. The seller's own order number cannot do that job: aggregator
 *    accounts are shared by the whole platform and reject an order number they
 *    have already seen, so seller B booking "1001" failed because seller A once
 *    booked (and cancelled) "1001". The seller keeps tracking by their number;
 *    the courier sees ours.
 *
 * `nextval` rather than `MAX(...) + 1` on purpose: it is atomic across
 * concurrent bookings, and it does *not* return the number to the pool when the
 * surrounding transaction rolls back. A gap in the numbering is harmless; two
 * shipments sharing a number is not.
 *
 * The sequences and the backfill for pre-existing rows live in migration
 * `0004_legal_masque.sql` — the prefixes below must match the ones it writes.
 */

const SELLER_CODE_PREFIX = process.env.SELLER_CODE_PREFIX?.trim() || "WOW";
const SYSTEM_ORDER_PREFIX = process.env.SYSTEM_ORDER_PREFIX?.trim() || "WOWO";

type SequenceName = "seller_code_seq" | "system_order_seq";

/**
 * Start values used only if a sequence has to be created here — i.e. the
 * migration has not been applied. Matching it keeps a mis-ordered deploy from
 * handing out codes that collide with the backfilled ones.
 */
const SEQUENCE_START: Record<SequenceName, number> = {
  seller_code_seq: 10001,
  system_order_seq: 1,
};

/**
 * Created lazily (same pattern as the manifest number sequence in
 * services/documents) so a server that boots ahead of its migration still
 * allocates rather than throwing on every booking.
 */
const sequenceReady = new Map<SequenceName, Promise<void>>();

async function ensureSequence(sequence: SequenceName): Promise<void> {
  let pending = sequenceReady.get(sequence);
  if (!pending) {
    // sql.raw is safe here: `sequence` is one of the two literals above and
    // never comes from a request.
    pending = db
      .execute(sql.raw(`CREATE SEQUENCE IF NOT EXISTS ${sequence} START ${SEQUENCE_START[sequence]}`))
      .then(() => undefined)
      .catch((err) => {
        // Let the next call retry rather than caching a poisoned promise.
        sequenceReady.delete(sequence);
        throw err;
      });
    sequenceReady.set(sequence, pending);
  }
  await pending;
}

async function nextval(sequence: SequenceName): Promise<number> {
  await ensureSequence(sequence);
  const result = await db.execute<{ n: string }>(
    sql.raw(`SELECT nextval('${sequence}') AS n`),
  );
  const value = Number(result.rows[0]?.n ?? 0);
  if (!value || !Number.isFinite(value)) {
    throw new Error(`Sequence ${sequence} returned no value`);
  }
  return value;
}

/** Allocate the next seller / company code — e.g. "WOW-10001". */
export async function nextSellerCode(): Promise<string> {
  return `${SELLER_CODE_PREFIX}-${await nextval("seller_code_seq")}`;
}

/** Allocate the next internal shipment number — e.g. "WOWO-00000123". */
export async function nextSystemOrderId(): Promise<string> {
  const n = await nextval("system_order_seq");
  return `${SYSTEM_ORDER_PREFIX}-${String(n).padStart(8, "0")}`;
}

/**
 * Make sure an owner seller has a code, and return it.
 *
 * The migration backfills every account that existed when it ran and signup
 * allocates one for every account created after, so this is a safety net for
 * the rows in between (a signup that raced the deploy) and for accounts created
 * by paths that predate this feature. It is a no-op — one indexed read — once
 * the code is set.
 *
 * Team sub-users have no code of their own: they belong to the owner's company,
 * so the owner's code is returned for them.
 */
export async function ensureSellerCode(userId: string): Promise<string | null> {
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { id: true, sellerCode: true, role: true, parentUserId: true },
  });
  if (!user) return null;
  if (user.sellerCode) return user.sellerCode;

  // A team member shows their owner's code — never one of their own.
  if (user.parentUserId) return ensureSellerCode(user.parentUserId);
  if (user.role !== "user") return null;

  const code = await nextSellerCode();
  // Conditional on the column still being null so two concurrent requests can't
  // both write (the loser just re-reads the winner's code below).
  const [updated] = await db
    .update(users)
    .set({ sellerCode: code, updatedAt: new Date() })
    .where(and(eq(users.id, userId), isNull(users.sellerCode)))
    .returning({ sellerCode: users.sellerCode });

  if (updated?.sellerCode) {
    logger.info(`[Identifiers] Allocated seller code ${updated.sellerCode} to userId=${userId}`);
    return updated.sellerCode;
  }

  const current = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { sellerCode: true },
  });
  return current?.sellerCode ?? null;
}
