// Opt-in, read-only checks against existing records. No bookings, emails,
// financial writes or object-storage uploads are performed.
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { streamOrdersAsCsv, streamAdminReportAsCsv, getAdminReportDefinitions } from "../services/reports.service.js";
import { handleExportUserTransactions } from "../controllers/wallet.controller.js";
import { handleExportRemittances } from "../controllers/adminCodRemittance.controller.js";
import { handleExportMyRemittances } from "../controllers/codRemittance.controller.js";
import { formatIstDateTime } from "../utils/istDate.js";

if (process.env.CSV_EXPORT_QA !== "1") throw new Error("Run with CSV_EXPORT_QA=1");
const url = new URL(process.env.DATABASE_URL!);
url.searchParams.set("options", `${url.searchParams.get("options") ?? ""} -c default_transaction_read_only=on`.trim());
process.env.DATABASE_URL = url.toString();
function response() {
  let body = "";
  const res = {
    setHeader() {},
    write(chunk: string) { body += chunk; return true; },
    end() {},
    send(chunk: string) { body += chunk; },
  };
  return { res: res as never, body: () => body };
}
function validDates(body: string) {
  const values = body.match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/g) ?? [];
  for (const value of values) assert.match(value, /^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/);
  assert.ok(values.length > 0, "No timestamp values found");
  return values.length;
}
try {
  await connectDB();
  assert.equal((await db.execute(sql`SHOW default_transaction_read_only`)).rows[0].default_transaction_read_only, "on");
  const targetRows = (await db.execute(sql`SELECT o.order_id, o.user_id, o.created_at,
    (SELECT normalized->>'createdAt' FROM store_orders WHERE order_id=o.id ORDER BY updated_at DESC LIMIT 1) AS store_created
    FROM orders o JOIN users u ON u.id=o.user_id WHERE
    (u.seller_code='WOW-10017' AND o.order_id IN ('#AC73474','#AC73473')) OR
    (u.seller_code='WOW-10026' AND o.order_id='#2209')`)).rows;
  assert.equal(targetRows.length, 3);
  for (const row of targetRows) {
    const expected = `${row.order_id},${formatIstDateTime(row.store_created as string)},${formatIstDateTime(row.created_at as Date)}`;
    for (const userId of [null, String(row.user_id)]) {
      const out = response();
      await streamOrdersAsCsv({ userId, fieldKeys: ["orderId", "orderDate", "createdAt"], filters: { search: String(row.order_id), userId: String(row.user_id) }, res: out.res });
      assert.ok(out.body().includes(expected), `Missing corrected order row ${row.order_id}`);
      validDates(out.body());
    }
  }
  console.log("PASS: admin/seller report CSVs for all three highlighted orders and both date columns");
  const seller = String(targetRows.find((row) => row.order_id === "#AC73474")!.user_id);
  const req = { params: { userId: seller }, query: { limit: "100" }, userId: seller } as never;
  for (const [name, handler] of [
    ["wallet", handleExportUserTransactions],
    ["admin remittances", handleExportRemittances], ["seller remittances", handleExportMyRemittances],
  ] as const) {
    const out = response();
    await handler(req, out.res);
    console.log(`PASS: ${name} CSV (${validDates(out.body())} timestamps)`);
  }
  const table = (await getAdminReportDefinitions()).find((d) => d.sourceLabel === "wallet_transactions" || d.id === "table:wallet_transactions");
  assert.ok(table, "Wallet table report definition missing");
  const out = response();
  await streamAdminReportAsCsv({ reportType: table.id, fieldKeys: ["created_at"], filters: {}, res: out.res });
  console.log(`PASS: generic admin table CSV (${validDates(out.body())} timestamps)`);
} finally {
  await disconnectDB();
}
