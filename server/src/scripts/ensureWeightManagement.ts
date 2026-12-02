import { sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";

// Deployment-safe schema bootstrap for the additive weight-management tables.
// It is idempotent and deliberately separate from the legacy migration journal,
// which predates the production deploy workflow.
await connectDB();
await db.execute(sql.raw(`
CREATE TABLE IF NOT EXISTS "weight_discrepancies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "order_id" uuid REFERENCES "orders"("id") ON DELETE SET NULL, "awb" varchar(64) NOT NULL, "order_number" varchar(128),
  "courier_partner" text, "product_name" text, "sku" text, "quantity" integer NOT NULL DEFAULT 1,
  "applied_weight" double precision, "courier_dead_weight" double precision, "courier_volumetric_weight" double precision,
  "courier_charged_weight" double precision, "dimensions" jsonb, "excess_weight" double precision, "excess_charge" numeric(14,2) NOT NULL DEFAULT 0,
  "status" varchar(32) NOT NULL DEFAULT 'new', "auto_submit_at" timestamptz, "dispute_reason" text, "dispute_remarks" text,
  "accepted_at" timestamptz, "accepted_by" uuid REFERENCES "users"("id") ON DELETE SET NULL, "resolved_at" timestamptz,
  "evidence_keys" jsonb NOT NULL DEFAULT '[]'::jsonb, "metadata" jsonb, "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "weight_discrepancies_user_status_idx" ON "weight_discrepancies" ("user_id", "status", "updated_at");
CREATE INDEX IF NOT EXISTS "weight_discrepancies_awb_idx" ON "weight_discrepancies" ("awb");
CREATE INDEX IF NOT EXISTS "weight_discrepancies_auto_submit_idx" ON "weight_discrepancies" ("auto_submit_at");
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "dimensions" jsonb;
-- Existing installations may have the original table but not every column
-- added by the operational discrepancy workflow. Keep this migration additive
-- so creates never fail merely because the table predates the current UI.
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "order_id" uuid REFERENCES "orders"("id") ON DELETE SET NULL;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "order_number" varchar(128);
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "courier_partner" text;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "product_name" text;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "sku" text;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "quantity" integer NOT NULL DEFAULT 1;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "applied_weight" double precision;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "courier_dead_weight" double precision;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "courier_volumetric_weight" double precision;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "courier_charged_weight" double precision;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "excess_weight" double precision;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "excess_charge" numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "status" varchar(32) NOT NULL DEFAULT 'new';
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "auto_submit_at" timestamptz;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "dispute_reason" text;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "dispute_remarks" text;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "accepted_at" timestamptz;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "accepted_by" uuid REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "resolved_at" timestamptz;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "evidence_keys" jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "metadata" jsonb;
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "created_at" timestamptz NOT NULL DEFAULT now();
ALTER TABLE "weight_discrepancies" ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now();
CREATE TABLE IF NOT EXISTS "weight_discrepancy_history" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "discrepancy_id" uuid NOT NULL REFERENCES "weight_discrepancies"("id") ON DELETE CASCADE,
  "actor_id" uuid REFERENCES "users"("id") ON DELETE SET NULL, "action" varchar(48) NOT NULL, "remarks" text, "metadata" jsonb, "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "weight_discrepancy_history_idx" ON "weight_discrepancy_history" ("discrepancy_id", "created_at");
CREATE TABLE IF NOT EXISTS "weight_freezes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "product_id" varchar(128), "product_name" text, "sku" text, "channel" text, "order_count" integer NOT NULL DEFAULT 0,
  "current_weight" double precision, "status" varchar(32) NOT NULL DEFAULT 'not_requested', "auto_submit_at" timestamptz,
  "requested_at" timestamptz, "accepted_at" timestamptz, "defreeze_at" timestamptz, "evidence_keys" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "metadata" jsonb, "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "weight_freezes_user_status_idx" ON "weight_freezes" ("user_id", "status", "updated_at");
CREATE INDEX IF NOT EXISTS "weight_freezes_product_idx" ON "weight_freezes" ("user_id", "product_id");
`));
console.log("Weight-management schema is ready");
await disconnectDB();
