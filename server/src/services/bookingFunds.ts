import { sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import type { CreateOrderInput } from "./orderCreation.js";

const money = (n: unknown) => Math.round(Number(n) * 100) / 100;

/** Durable holds on the existing attempt. Lock order: wallet -> credit ->
 * attempt. Ambiguous shipments never lose their hold merely due to age. */
export async function reserveBookingFunds(attemptId: string, userId: string, amount: number, quote: { rate: CreateOrderInput["rate"]; scope: string }, allowRecoveryChange = false) {
  await db.transaction(async tx => {
    const wallet = (await tx.execute(sql`SELECT id,balance FROM wallets WHERE user_id=${userId} FOR UPDATE`)).rows[0] as any;
    if (!wallet) throw new AppError(404, "Wallet not found for user");
    const credit = (await tx.execute(sql`SELECT credit_limit,is_active FROM credit_accounts WHERE user_id=${userId} AND deleted_at IS NULL FOR UPDATE`)).rows[0] as any;
    const attempt = (await tx.execute(sql`SELECT status,metadata FROM booking_attempts WHERE id=${attemptId} AND user_id=${userId} FOR UPDATE`)).rows[0] as any;
    if (!attempt || attempt.status !== "in_progress") throw new AppError(409, "Booking claim is no longer active");
    const existing = attempt.metadata?.walletReservation;
    if (existing?.state === "held") {
      if (money(existing.chargeAmount ?? existing.amount) === money(amount) && existing.scope === quote.scope) return;
      if (!allowRecoveryChange) throw new AppError(409, "A pending booking reserves a different shipping amount. Restore its original selection or contact support.");
    }
    const other = (await tx.execute(sql`SELECT coalesce(sum((metadata->'walletReservation'->>'amount')::numeric),0) AS amount FROM booking_attempts
      WHERE user_id=${userId} AND id<>${attemptId} AND metadata->'walletReservation'->>'state'='held' AND status NOT IN ('failed','succeeded')`)).rows[0] as any;
    const available = money(wallet.balance) + (credit?.is_active ? money(credit.credit_limit) : 0) - money(other.amount);
    // Keep enough for the original ambiguous shipment as well as the reviewed
    // recovery choice; a cheaper choice cannot release funds before reconciliation.
    const heldAmount = Math.max(money(amount), existing?.state === "held" ? money(existing.amount) : 0);
    if (heldAmount > available) throw new AppError(400, "Insufficient wallet balance after pending booking reservations");
    await tx.execute(sql`UPDATE booking_attempts SET metadata=coalesce(metadata,'{}'::jsonb)||${JSON.stringify({ walletReservation: { state: "held", amount: heldAmount, chargeAmount: money(amount), ...quote, reservedAt: existing?.reservedAt ?? new Date().toISOString() } })}::jsonb,updated_at=now() WHERE id=${attemptId}`);
  });
}

/** Caller holds wallet + credit locks. A confirmed, reserved shipment is an
 * assessed charge even if an admin has since recorded debt/reduced the limit. */
export async function consumeBookingFunds(tx: any, attemptId: string, userId: string, amount: number) {
  const row = (await tx.execute(sql`SELECT status,metadata FROM booking_attempts WHERE id=${attemptId} AND user_id=${userId} FOR UPDATE`)).rows[0] as any;
  const hold = row?.metadata?.walletReservation;
  if (row?.status !== "provider_accepted" || hold?.state !== "held" || money(hold.chargeAmount ?? hold.amount) !== money(amount) || money(hold.amount) < money(amount)) throw new AppError(409, "Confirmed booking wallet reservation could not be verified");
  await tx.execute(sql`UPDATE booking_attempts SET metadata=jsonb_set(metadata,'{walletReservation}',${JSON.stringify({ ...hold, state: "settled", settledAt: new Date().toISOString() })}::jsonb),updated_at=now() WHERE id=${attemptId}`);
}

/** Close only an unsent claim or a definitive rejection. Never release an
 * uncertain/accepted remote order to make a subsequent fresh create possible. */
export async function cleanupBookingFunds(attemptId: string) {
  await db.transaction(async tx => {
  await tx.execute(sql`UPDATE booking_attempts SET status='failed',expires_at=NULL,updated_at=now()
    WHERE id=${attemptId} AND status='in_progress' AND provider_order_id IS NULL AND provider_shipment_id IS NULL AND awb IS NULL
    AND coalesce(metadata->>'shiprocketPhase','not_started') IN ('not_started','rejected') AND coalesce(metadata->>'genericProviderRequested','false')<>'true'`);
  await tx.execute(sql`UPDATE booking_attempts SET metadata=jsonb_set(metadata,'{walletReservation,state}','"released"'::jsonb),updated_at=now()
    WHERE id=${attemptId} AND status='failed' AND metadata->'walletReservation'->>'state'='held'`);
  });
}
