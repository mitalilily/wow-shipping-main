import { sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";

export async function ensureCreditBillingSchema() {
  await db.execute(sql.raw(`
CREATE TABLE IF NOT EXISTS "credit_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL UNIQUE REFERENCES "users"("id") ON DELETE CASCADE,
  "credit_limit" numeric(14,2) NOT NULL DEFAULT 0,
  "used_credit" numeric(14,2) NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "due_date" timestamptz,
  "statement_frequency" varchar(16) NOT NULL DEFAULT 'monthly',
  "statement_day" integer NOT NULL DEFAULT 1,
  "usage_alert_threshold_percent" integer NOT NULL DEFAULT 80,
  "settlement_modes" jsonb NOT NULL DEFAULT '["cod_deduction", "manual"]'::jsonb,
  "deleted_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE "credit_accounts" ADD COLUMN IF NOT EXISTS "deleted_at" timestamptz;
CREATE TABLE IF NOT EXISTS "credit_transactions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "account_id" uuid NOT NULL REFERENCES "credit_accounts"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE, "type" varchar(32) NOT NULL,
  "amount" numeric(14,2) NOT NULL, "balance_before" numeric(14,2) NOT NULL, "balance_after" numeric(14,2) NOT NULL,
  "reference_type" varchar(32), "reference_id" text, "reason" text, "metadata" jsonb, "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "credit_tx_account_created_idx" ON "credit_transactions" ("account_id", "created_at");
CREATE TABLE IF NOT EXISTS "cod_settlement_allocations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "remittance_ids" jsonb NOT NULL DEFAULT '[]'::jsonb, "total_remittance" numeric(14,2) NOT NULL,
  "credit_adjusted" numeric(14,2) NOT NULL DEFAULT 0, "bank_payout" numeric(14,2) NOT NULL DEFAULT 0,
  "utr_number" text, "mode" varchar(32) NOT NULL DEFAULT 'credit_adjustment',
  "admin_id" uuid REFERENCES "users"("id") ON DELETE SET NULL, "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "cod_settlement_allocations_user_created_idx" ON "cod_settlement_allocations" ("user_id", "created_at");
`));
}

if (process.argv[1]?.endsWith("ensureCreditBilling.ts") || process.argv[1]?.endsWith("ensureCreditBilling.js")) {
  await connectDB();
  await ensureCreditBillingSchema();
  console.log("Credit-billing schema is ready");
  await disconnectDB();
}
