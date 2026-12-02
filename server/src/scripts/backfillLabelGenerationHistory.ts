// Preserve known historical generation without inventing a historical timestamp.
import { and, isNotNull, sql } from "drizzle-orm";
import { db, connectDB, disconnectDB } from "../config/db.js";
import { orders } from "../db/schema.js";
const apply = process.argv.includes("--apply");
try {
  await connectDB();
  const where = and(isNotNull(orders.labelUrl), sql`${orders.labelUrl} <> ''`, sql`coalesce(${orders.metadata}->>'labelGenerated', '') <> 'true'`);
  const eligible = (await db.select({ id: orders.id }).from(orders).where(where)).length;
  let changed = 0;
  if (apply) changed = (await db.update(orders).set({ metadata: sql`coalesce(${orders.metadata}, '{}'::jsonb) || '{"labelGenerated":true,"labelGenerationHistorySource":"existing_label_url"}'::jsonb` }).where(where).returning({ id: orders.id })).length;
  console.log(JSON.stringify({ apply, eligible, changed, note: "Existing label URL evidence only; no timestamps fabricated, no booking/wallet/label uploads" }));
} finally { await disconnectDB(); }
