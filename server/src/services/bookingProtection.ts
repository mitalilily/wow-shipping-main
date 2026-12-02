import { sql } from "drizzle-orm";
import { db } from "../config/db.js";

export type BookingAttemptStatus =
  | "in_progress"
  | "provider_accepted"
  | "succeeded"
  | "failed"
  | "awb_pending"
  | "unknown";

type AttemptRow = { id: string; status: BookingAttemptStatus; order_id: string | null; expires_at: Date | string | null };

export type BookingClaim =
  | { kind: "claimed"; attemptId: string }
  | { kind: "existing"; orderId: string }
  | { kind: "blocked"; message: string };

let schemaReady: Promise<void> | null = null;

/** The application does not auto-run drizzle migrations in production. */
export function ensureBookingProtectionSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS booking_attempts (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          booking_key text NOT NULL UNIQUE,
          user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          draft_order_id uuid REFERENCES orders(id) ON DELETE SET NULL,
          seller_order_id text NOT NULL,
          status varchar(32) NOT NULL DEFAULT 'in_progress',
          system_order_id varchar(64),
          provider_slug varchar(64),
          provider_order_id text,
          awb varchar(64),
          order_id uuid REFERENCES orders(id) ON DELETE SET NULL,
          error text,
          metadata jsonb,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          expires_at timestamptz
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS booking_attempts_user_idx ON booking_attempts(user_id, updated_at DESC)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS booking_attempts_status_idx ON booking_attempts(status, updated_at DESC)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS booking_attempts_pending_seller_idx ON booking_attempts(user_id,seller_order_id) WHERE status IN ('in_progress','awb_pending','unknown','provider_accepted')`);
      await db.execute(sql`ALTER TABLE booking_attempts ADD COLUMN IF NOT EXISTS provider_account_id text, ADD COLUMN IF NOT EXISTS provider_shipment_id text`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS provider_booking_blocks (
        account_id text PRIMARY KEY, reason text NOT NULL, retry_after timestamptz NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(), probe_attempt_id uuid
      )`);
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

function blockedMessage(status: BookingAttemptStatus): string {
  if (status === "unknown" || status === "provider_accepted") {
    return "Booking confirmation is pending for this order. Please refresh before trying again.";
  }
  return "Booking is already in progress for this order. Please wait for the result.";
}

/** INSERT is the serialization point, so concurrent requests cannot both call a courier. */
export async function claimBookingAttempt(input: {
  userId: string;
  draftId?: string;
  sellerOrderId: string;
  resumable?: boolean;
}): Promise<BookingClaim> {
  await ensureBookingProtectionSchema();
  const bookingKey = input.draftId ? `draft:${input.draftId}` : `order:${input.userId}:${input.sellerOrderId}`;
  // Deleting/recreating a local draft must not abandon an active remote shipment.
  const earlier = await db.execute(sql`SELECT id FROM booking_attempts WHERE user_id=${input.userId} AND seller_order_id=${input.sellerOrderId} AND booking_key<>${bookingKey}
    AND status IN ('in_progress','awb_pending','unknown','provider_accepted') LIMIT 1`);
  if (earlier.rows.length) return { kind: "blocked", message: "An earlier booking for this order is still pending. Contact support before creating another shipment." };
  const inserted = await db.execute(sql`
    INSERT INTO booking_attempts
      (booking_key, user_id, draft_order_id, seller_order_id, status, expires_at)
    VALUES (${bookingKey}, ${input.userId}, ${input.draftId ?? null}, ${input.sellerOrderId}, 'in_progress', now() + interval '30 minutes')
    ON CONFLICT (booking_key) DO NOTHING
    RETURNING id
  `);
  if (inserted.rows.length > 0) return { kind: "claimed", attemptId: String((inserted.rows[0] as { id: string }).id) };

  const current = await db.execute(sql`SELECT id, status, order_id, expires_at FROM booking_attempts WHERE booking_key = ${bookingKey} LIMIT 1`);
  const row = current.rows[0] as AttemptRow | undefined;
  if (!row) throw new Error("Booking protection record disappeared while claiming the order");
  if (row.status === "succeeded" && row.order_id) return { kind: "existing", orderId: row.order_id };
  const stale = input.resumable && row.status === "in_progress" && row.expires_at && new Date(row.expires_at).getTime() < Date.now();
  if (row.status === "failed" || (input.resumable && ["awb_pending", "unknown"].includes(row.status)) || stale) {
    const retried = await db.execute(sql`
      UPDATE booking_attempts
      SET status = 'in_progress', error = NULL, updated_at = now(), expires_at = now() + interval '30 minutes',
          metadata=coalesce(metadata,'{}'::jsonb)||${JSON.stringify({ previousStatus: row.status })}::jsonb,
          order_id = NULL
      WHERE id = ${row.id} AND status = ${row.status}
        AND (status<>'unknown' OR updated_at<now()-interval '2 minutes')
        AND (status<>'in_progress' OR expires_at<now())
      RETURNING id
    `);
    if (retried.rows.length > 0) return { kind: "claimed", attemptId: String((retried.rows[0] as { id: string }).id) };
    return { kind: "blocked", message: "Booking is being retried for this order. Please wait for the result." };
  }
  return { kind: "blocked", message: blockedMessage(row.status) };
}

export interface ShiprocketCheckpoint {
  systemOrderId: string;
  phase: string;
  providerOrderId?: string;
  shipmentId?: string;
  orderData?: unknown;
  recoveryRequired?: boolean;
  immutableFingerprint?: string;
  payloadVersion?: number;
}

/** Pin account, reference and payload before the first outbound mutation. */
export async function prepareShiprocketBooking(input: { attemptId: string; accountId: string; fingerprint: string; immutableFingerprint?: string; newSystemOrderId: string }): Promise<ShiprocketCheckpoint> {
  return db.transaction(async (tx) => {
    const row = (await tx.execute(sql`SELECT * FROM booking_attempts WHERE id=${input.attemptId} FOR UPDATE`)).rows[0] as any;
    if (!row || row.status !== "in_progress") throw new Error("Booking claim is no longer active");
    const meta = row.metadata ?? {};
    if (!row.system_order_id && !meta.shiprocketPhase && meta.previousStatus) {
      await tx.execute(sql`UPDATE booking_attempts SET status='unknown',error='Historical failed booking requires provider reconciliation',updated_at=now() WHERE id=${input.attemptId}`);
      return { systemOrderId: "", phase: "legacy_review" };
    }
    const phase = String(meta.shiprocketPhase ?? "not_started");
    const pinned = !["not_started", "rejected"].includes(phase);
    const changed = pinned && meta.requestFingerprint !== input.fingerprint;
    const recoverable = changed && row.provider_account_id === input.accountId && row.provider_order_id && row.provider_shipment_id &&
      input.immutableFingerprint && meta.immutableFingerprint === input.immutableFingerprint && !row.awb;
    if (pinned && (row.provider_account_id !== input.accountId || (changed && !recoverable))) {
      // Do not turn this mismatch into a fresh create on the next request.
      await tx.execute(sql`UPDATE booking_attempts SET status='awb_pending', error='Pending shipment details or account changed', updated_at=now() WHERE id=${input.attemptId}`);
      return { systemOrderId: "", phase: "mismatch" };
    }
    const systemOrderId = row.system_order_id || input.newSystemOrderId;
    const payloadVersion = pinned ? Number(meta.shiprocketPayloadVersion ?? 1) : 2;
    await tx.execute(sql`UPDATE booking_attempts SET system_order_id=${systemOrderId}, provider_slug='shiprocket', provider_account_id=${input.accountId}, metadata=${JSON.stringify({ ...meta, shiprocketPayloadVersion: payloadVersion, requestFingerprint: recoverable ? meta.requestFingerprint : input.fingerprint, ...(!pinned && input.immutableFingerprint ? { immutableFingerprint: input.immutableFingerprint } : {}), shiprocketPhase: pinned ? phase : "not_started" })}::jsonb WHERE id=${input.attemptId}`);
    return { systemOrderId, phase: pinned ? phase : "not_started", payloadVersion, providerOrderId: row.provider_order_id ?? undefined, shipmentId: row.provider_shipment_id ?? undefined, orderData: meta.orderData, immutableFingerprint: pinned ? meta.immutableFingerprint : input.immutableFingerprint, ...(recoverable ? { recoveryRequired: true } : {}) };
  });
}

/** Commit the new fingerprint only AFTER provider read-back verified the corrected address. */
export async function confirmShiprocketRecovery(attemptId: string, fingerprint: string): Promise<void> {
  const result = await db.execute(sql`UPDATE booking_attempts SET metadata=coalesce(metadata,'{}'::jsonb)||${JSON.stringify({ requestFingerprint: fingerprint, addressVerifiedAt: new Date().toISOString() })}::jsonb,updated_at=now()
    WHERE id=${attemptId} AND status='in_progress' AND provider_order_id IS NOT NULL AND provider_shipment_id IS NOT NULL AND awb IS NULL RETURNING id`);
  if (!result.rows.length) throw new Error("Pending shipment recovery claim is no longer active");
}

export async function checkpointShiprocket(attemptId: string, phase: string, created?: { orderId: string; shipmentId: string; orderData: unknown }): Promise<void> {
  const result = await db.execute(sql`UPDATE booking_attempts SET
    metadata=coalesce(metadata,'{}'::jsonb)||${JSON.stringify({ shiprocketPhase: phase, ...(created ? { orderData: created.orderData } : {}) })}::jsonb,
    provider_order_id=coalesce(${created?.orderId ?? null},provider_order_id),
    provider_shipment_id=coalesce(${created?.shipmentId ?? null},provider_shipment_id), updated_at=now()
    WHERE id=${attemptId} AND status='in_progress' RETURNING id`);
  if (!result.rows.length) throw new Error("Could not persist the shipment checkpoint");
}

export async function markShiprocketPending(attemptId: string, error: string, state: "rejected" | "awb_pending" | "unknown"): Promise<void> {
  await db.execute(sql`UPDATE booking_attempts SET status=${state === "rejected" ? "failed" : state}, error=${error.slice(0,2000)},
    metadata=CASE WHEN ${state}='rejected' THEN coalesce(metadata,'{}'::jsonb)||'{"shiprocketPhase":"rejected"}'::jsonb ELSE metadata END,
    updated_at=now(), expires_at=NULL WHERE id=${attemptId} AND status='in_progress'`);
}

/** One controlled probe per minute after a funding failure, across all couriers on the account. */
export async function claimProviderFundingProbe(accountId: string, attemptId: string): Promise<boolean> {
  const blocked = await db.execute(sql`SELECT account_id FROM provider_booking_blocks WHERE account_id=${accountId}`);
  if (!blocked.rows.length) return true;
  const probe = await db.execute(sql`UPDATE provider_booking_blocks SET retry_after=now()+interval '2 minutes', probe_attempt_id=${attemptId}, updated_at=now()
    WHERE account_id=${accountId} AND retry_after<=now() RETURNING account_id`);
  return probe.rows.length > 0;
}

export async function pauseProviderFunding(accountId: string, reason: string): Promise<boolean> {
  const result = await db.execute(sql`INSERT INTO provider_booking_blocks(account_id,reason,retry_after) VALUES(${accountId},${reason.slice(0,2000)},now()+interval '60 seconds')
    ON CONFLICT(account_id) DO UPDATE SET reason=excluded.reason,retry_after=excluded.retry_after,updated_at=now(),probe_attempt_id=NULL
    RETURNING (xmax=0) AS first_alert`);
  return result.rows[0]?.first_alert === true;
}

export async function clearProviderFunding(accountId: string, attemptId: string): Promise<void> {
  await db.execute(sql`DELETE FROM provider_booking_blocks WHERE account_id=${accountId} AND probe_attempt_id=${attemptId}`);
}

export async function markBookingProviderAccepted(input: {
  attemptId: string;
  systemOrderId: string;
  providerSlug: string;
  providerOrderId?: string | null;
  awb: string;
}): Promise<void> {
  await db.execute(sql`
    UPDATE booking_attempts
    SET status = 'provider_accepted', system_order_id = ${input.systemOrderId}, provider_slug = ${input.providerSlug},
        provider_order_id = ${input.providerOrderId ?? null}, awb = ${input.awb}, updated_at = now(), expires_at = NULL
    WHERE id = ${input.attemptId} AND status = 'in_progress'
  `);
}

export async function markBookingSucceeded(input: { attemptId: string; orderId: string; awb: string }): Promise<void> {
  await db.execute(sql`
    UPDATE booking_attempts SET status = 'succeeded', order_id = ${input.orderId}, awb = ${input.awb}, updated_at = now(), expires_at = NULL
    WHERE id = ${input.attemptId}
  `);
}

export async function markBookingFailed(attemptId: string, error: string): Promise<void> {
  await db.execute(sql`UPDATE booking_attempts SET status = 'failed', error = ${error.slice(0, 2000)}, updated_at = now(), expires_at = NULL WHERE id = ${attemptId} AND status = 'in_progress'`);
}

/** A timeout may mean the courier accepted the shipment; never blindly retry it. */
export async function markBookingUnknown(attemptId: string, error: string): Promise<void> {
  await db.execute(sql`UPDATE booking_attempts SET status = 'unknown', error = ${error.slice(0, 2000)}, updated_at = now(), expires_at = NULL WHERE id = ${attemptId} AND status = 'in_progress'`);
}
