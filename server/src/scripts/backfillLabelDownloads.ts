// Dry-run by default. Only acknowledged receipts or attributable successful
// single-label HTTP transfers; never generation flags, AWBs or unattributed bulk logs.
import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import { createGunzip } from "node:zlib";
import { createInterface } from "node:readline";
import path from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, connectDB, disconnectDB } from "../config/db.js";
import { orders, orderNotDeleted } from "../db/schema.js";
import { parseLabelTransfer, labelHistoryPatch, type DownloadHistoryEvidence } from "../utils/labelDownloadHistory.js";

const apply = process.argv.includes("--apply");
const directory = process.argv.find(arg => arg.startsWith("--nginx-directory="))?.split("=").slice(1).join("=");
const evidence = new Map<string, DownloadHistoryEvidence>();
let singleTransfers = 0, unattributableBulkTransfers = 0, acknowledgedReceipts = 0, changed = 0, matchedOrders = 0;
let ignoredPostTrackingTransfers = 0;
const merge = (id: string, at: string, kind: string, evidenceId: string) => {
  const old = evidence.get(id);
  if (!old) evidence.set(id, { firstAt: at, lastAt: at, kind, evidenceId });
  else {
    if (at < old.firstAt) { old.firstAt = at; old.kind = kind; old.evidenceId = evidenceId; }
    if (at > old.lastAt) old.lastAt = at;
  }
};
try {
  await connectDB();
  const stateExists = (await db.execute(sql`SELECT to_regclass('label_download_tracking_state') AS table_name`)).rows[0].table_name;
  const trackingStartedAt = stateExists
    ? new Date((await db.execute(sql`SELECT started_at FROM label_download_tracking_state WHERE singleton=true`)).rows[0].started_at as string).toISOString()
    : new Date().toISOString();
  if (apply && !stateExists) throw new Error("Initialize label-download tracking before applying the backfill");
  const exists = (await db.execute(sql`SELECT to_regclass('label_download_receipts') AS table_name`)).rows[0].table_name;
  if (exists) {
    const receipts = (await db.execute(sql`SELECT id,order_ids,acknowledged_at FROM label_download_receipts WHERE acknowledged_at IS NOT NULL`)).rows;
    acknowledgedReceipts = receipts.length;
    for (const receipt of receipts) for (const id of receipt.order_ids as string[]) {
      merge(id, new Date(receipt.acknowledged_at as string).toISOString(), "browser_download_started", String(receipt.id));
    }
  }
  if (directory) {
    const files = (await readdir(directory)).filter(name => /^access\.log(?:\.\d+(?:\.gz)?)?$/.test(name)).sort();
    for (const name of files) {
      const input = createReadStream(path.join(directory, name));
      const stream = name.endsWith(".gz") ? input.pipe(createGunzip()) : input;
      for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
        const parsed = parseLabelTransfer(line);
        if (!parsed) continue;
        // Once receipts are enabled, unacknowledged responses must NOT become
        // Downloaded through a later log backfill (including failed client ACKs).
        if (parsed.at >= trackingStartedAt) { ignoredPostTrackingTransfers++; continue; }
        if (parsed.bulk) { unattributableBulkTransfers++; continue; }
        singleTransfers++; merge(parsed.id!, parsed.at, "historical_http_200", parsed.evidenceId);
      }
    }
  }
  const ids = [...evidence.keys()];
  for (let offset = 0; offset < ids.length; offset += 250) {
    const rows = await db.select({ id: orders.id }).from(orders).where(and(inArray(orders.id, ids.slice(offset, offset + 250)), orderNotDeleted));
    for (const { id } of rows) await db.transaction(async tx => {
      const [order] = await tx.select().from(orders).where(and(eq(orders.id, id), orderNotDeleted)).for("update");
      if (!order) return;
      matchedOrders++;
      const patch = labelHistoryPatch(order.metadata, evidence.get(id)!);
      if (!patch) return;
      changed++;
      if (apply) await tx.update(orders).set({ metadata: sql`coalesce(${orders.metadata}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb` }).where(eq(orders.id, id));
    });
  }
  console.log(JSON.stringify({ apply, trackingStartedAt, singleTransfers, unattributableBulkTransfers, ignoredPostTrackingTransfers, acknowledgedReceipts, candidateOrders: ids.length,
    matchedOrders, changed, generationOnlyRecordsInferred: 0, note: "Download-start/HTTP-transfer evidence only; bulk log responses without order IDs are not inferred. No wallet/bookings/label generation changes." }));
} finally { await disconnectDB(); }
