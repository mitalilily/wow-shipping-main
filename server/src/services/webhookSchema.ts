import { sql } from "drizzle-orm";
import { db } from "../config/db.js";

/** Keep legacy deployments compatible even when migrations are run manually. */
export async function ensureWebhookDeliveryAuditSchema(): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "webhook_deliveries"
      ADD COLUMN IF NOT EXISTS "replay_count" integer DEFAULT 0 NOT NULL
  `);
  await db.execute(sql`
    ALTER TABLE "webhook_deliveries"
      ADD COLUMN IF NOT EXISTS "attempt_history" jsonb DEFAULT '[]'::jsonb NOT NULL
  `);
}
