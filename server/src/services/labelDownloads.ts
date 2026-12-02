import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, orderNotDeleted } from "../db/schema.js";
import { AppError } from "../utils/AppError.js";

let schemaReady: Promise<void> | undefined;
export function ensureLabelDownloadSchema() {
  return schemaReady ??= (async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS label_download_receipts (
      id uuid PRIMARY KEY, user_id uuid NOT NULL, actor_id uuid,
      order_ids jsonb NOT NULL CHECK (jsonb_typeof(order_ids)='array'),
      source text NOT NULL CHECK (source IN ('single','bulk')),
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL DEFAULT (now()+interval '24 hours'),
      acknowledged_at timestamptz, acknowledged_by uuid
    )`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS label_download_receipts_user_created_idx ON label_download_receipts(user_id,created_at)`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS label_download_tracking_state (
      singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton), started_at timestamptz NOT NULL DEFAULT now()
    )`);
    await db.execute(sql`INSERT INTO label_download_tracking_state(singleton) VALUES(true) ON CONFLICT DO NOTHING`);
  })().catch(error => { schemaReady = undefined; throw error; });
}

/** Issued only for actual PDFs included in this response; never marks downloaded. */
export async function createLabelDownloadReceipt(userId: string, ids: string[], source: "single" | "bulk", actorId = userId) {
  await ensureLabelDownloadSchema();
  const unique = [...new Set(ids)];
  const owned = await db.select({ id: orders.id }).from(orders).where(and(
    eq(orders.userId, userId), inArray(orders.id, unique), orderNotDeleted,
    sql`${orders.awb} IS NOT NULL AND ${orders.awb} <> ''`,
  ));
  if (!unique.length || owned.length !== unique.length) throw new AppError(409, "Label orders changed. Refresh before downloading.");
  const id = randomUUID();
  await db.execute(sql`INSERT INTO label_download_receipts(id,user_id,actor_id,order_ids,source)
    VALUES(${id}::uuid,${userId}::uuid,${actorId}::uuid,${JSON.stringify(unique)}::jsonb,${source})`);
  return id;
}

/** Browser calls only after receiving the PDF and invoking its download action. */
export async function acknowledgeLabelDownload(id: string, userId: string, actorId = userId) {
  await ensureLabelDownloadSchema();
  return db.transaction(async tx => {
    const receipt = (await tx.execute(sql`SELECT * FROM label_download_receipts WHERE id=${id}::uuid AND user_id=${userId}::uuid FOR UPDATE`)).rows[0];
    if (!receipt) throw new AppError(404, "Label download receipt not found");
    if (receipt.acknowledged_at) return { recorded: true, alreadyRecorded: true };
    if (new Date(receipt.expires_at as string).getTime() <= Date.now()) throw new AppError(410, "Label download receipt expired. Download the label again.");
    const at = new Date().toISOString();
    const ids = receipt.order_ids as string[];
    await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.userId, userId), inArray(orders.id, ids)))
      .orderBy(asc(orders.id)).for("update");
    await tx.update(orders).set({ metadata: sql`coalesce(${orders.metadata}, '{}'::jsonb) || jsonb_build_object(
      'labelDownloadedAt', coalesce(nullif(${orders.metadata}->>'labelDownloadedAt',''), ${at}::text),
      'labelLastDownloadedAt', ${at}::text,
      'labelDownloadEvidence', coalesce(${orders.metadata}->'labelDownloadEvidence', ${JSON.stringify({ kind: "browser_download_started", receiptId: id })}::jsonb))`,
    }).where(and(eq(orders.userId, userId), inArray(orders.id, ids)));
    await tx.execute(sql`UPDATE label_download_receipts SET acknowledged_at=${at}::timestamptz,acknowledged_by=${actorId}::uuid WHERE id=${id}::uuid`);
    return { recorded: true, alreadyRecorded: false };
  });
}
