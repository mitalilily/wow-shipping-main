/** Dry-run by default. Repairs stored billing CSV dates, never DB timestamps,
 * invoice totals, PDFs, wallets or orders. Original bytes are backed up before
 * overwriting, and successful repairs are idempotent.
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { isNotNull } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { billingInvoices } from "../db/schema.js";
import { downloadDocument, uploadDocument } from "../services/storage.js";
import { repairBillingCsvMidnightDates } from "../utils/repairCsvMidnight.js";

const apply = process.argv.includes("--apply");
const sha = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
async function main() {
  await connectDB();
  const invoices = await db.select({ id: billingInvoices.id, key: billingInvoices.csvUrl })
    .from(billingInvoices).where(isNotNull(billingInvoices.csvUrl));
  let affected = 0, repairedRows = 0, failed = 0;
  for (const invoice of invoices) {
    const key = invoice.key;
    if (!key) continue;
    try {
      const original = await downloadDocument(key);
      const text = original.buffer.toString("utf8");
      if (!Buffer.from(text, "utf8").equals(original.buffer)) throw new Error("CSV is not lossless UTF-8");
      const result = repairBillingCsvMidnightDates(text);
      if (!result.repairedRows) continue;
      affected++;
      repairedRows += result.repairedRows;
      if (apply) {
        const backupKey = `repairs/csv-midnight-v1/${sha(key)}/${sha(original.buffer)}.csv`;
        await uploadDocument(backupKey, original.buffer, original.contentType);
        const backup = await downloadDocument(backupKey);
        if (!backup.buffer.equals(original.buffer)) throw new Error("Backup verification failed");
        const current = await downloadDocument(key);
        if (!current.buffer.equals(original.buffer)) throw new Error("CSV changed during repair; retry after review");
        const fixed = Buffer.from(result.content, "utf8");
        await uploadDocument(key, fixed, original.contentType);
        const verified = await downloadDocument(key);
        if (!verified.buffer.equals(fixed)) throw new Error(`Repair verification failed; original available at ${backupKey}`);
        console.log(JSON.stringify({ invoiceId: invoice.id, repairedRows: result.repairedRows, backupKey }));
      } else console.log(JSON.stringify({ invoiceId: invoice.id, affectedRows: result.repairedRows }));
    } catch (error) {
      failed++;
      console.error(JSON.stringify({ invoiceId: invoice.id, error: (error as Error).message }));
    }
  }
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", scanned: invoices.length, affected, repairedRows, failed }));
  if (failed) process.exitCode = 1;
}
main().catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => disconnectDB());
