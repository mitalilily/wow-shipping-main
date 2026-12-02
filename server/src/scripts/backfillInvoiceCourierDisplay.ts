/**
 * Rebuilds cached shipment-invoice PDFs with the customer-facing courier name.
 *
 * Older invoices rendered `orders.serviceProvider`, which is an internal
 * aggregator route (such as Shiprocket). The generator now resolves the
 * selected courier and falls back to the WOW Shipping brand for unmapped legacy
 * rows. This script only overwrites the existing PDF object; it never changes
 * an order, AWB, shipment rate, payment, tracking event, or accounting record.
 *
 * Defaults to dry-run. Use --apply to overwrite the cached PDFs. Optional
 * --order-id=<uuid> and --limit=<number> make a targeted/ranged repair safe.
 */
import "dotenv/config";
import { and, eq, sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { orders } from "../db/schema.js";
import { generateInvoice } from "../services/documents/invoiceGenerator.js";
import { uploadDocument } from "../services/storage.js";
import logger from "../config/logger.js";

const TAG = "[BackfillInvoiceCourierDisplay]";

function arg(name: string): string | null {
  const prefix = `--${name}=`;
  const inline = process.argv.find((value) => value.startsWith(prefix));
  if (inline) return inline.slice(prefix.length).trim() || null;
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1]?.trim() || null : null;
}

const apply = process.argv.includes("--apply");
const orderId = arg("order-id");
const requestedLimit = Number(arg("limit") ?? 0);
const limit = Number.isInteger(requestedLimit) && requestedLimit > 0 ? requestedLimit : undefined;
const requestedConcurrency = Number(arg("concurrency") ?? 6);
// PDF rendering plus S3 upload is IO-heavy. A small bounded pool dramatically
// shortens a platform-wide repair while leaving headroom for live documents.
const concurrency = Number.isInteger(requestedConcurrency)
  ? Math.min(Math.max(requestedConcurrency, 1), 10)
  : 6;

async function main() {
  await connectDB();

  const conditions = [sql`${orders.metadata} ->> 'invoiceUrl' IS NOT NULL`];
  if (orderId) conditions.push(eq(orders.id, orderId));

  let candidates = await db
    .select()
    .from(orders)
    .where(and(...conditions))
    .orderBy(orders.createdAt);
  if (limit) candidates = candidates.slice(0, limit);

  console.log(`${TAG} Found ${candidates.length} cached shipment invoice(s)${orderId ? ` for order=${orderId}` : ""}.`);

  if (!apply) {
    console.log(`${TAG} Dry run only. Re-run with --apply to regenerate the listed PDFs.`);
    return;
  }

  let rebuilt = 0;
  const failures: string[] = [];
  let cursor = 0;
  const rebuildOne = async () => {
    while (true) {
      const index = cursor++;
      const order = candidates[index];
      if (!order) return;
      const metadata = (order.metadata ?? {}) as Record<string, unknown>;
      const invoiceUrl = typeof metadata.invoiceUrl === "string" ? metadata.invoiceUrl : null;
      if (!invoiceUrl) continue;

      try {
        const buffer = await generateInvoice(order);
        await uploadDocument(invoiceUrl, buffer, "application/pdf");
        rebuilt += 1;
        if (rebuilt % 100 === 0 || rebuilt === candidates.length) {
          console.log(`${TAG} Progress rebuilt=${rebuilt}/${candidates.length} failed=${failures.length}.`);
        }
      } catch (error) {
        const message = `${order.orderId}: ${(error as Error).message}`;
        failures.push(message);
        logger.error(`${TAG} Failed ${message}`);
      }
    }
  };
  console.log(`${TAG} Applying with concurrency=${concurrency}.`);
  await Promise.all(Array.from({ length: Math.min(concurrency, candidates.length) }, rebuildOne));

  console.log(`${TAG} Completed rebuilt=${rebuilt} failed=${failures.length}.`);
  if (failures.length) {
    for (const failure of failures) console.error(`${TAG} ${failure}`);
    process.exitCode = 1;
  }
}

main().finally(() => disconnectDB().catch(() => {}));
