DO $$ BEGIN
  CREATE TYPE "cod_remittance_batch_status" AS ENUM ('upcoming', 'initiated', 'remitted', 'on_hold');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "cod_remittance_batches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "batch_number" varchar(64) NOT NULL,
  "expected_date" timestamp with time zone,
  "remittance_date" timestamp with time zone,
  "utr_number" text,
  "cod_available" numeric(14, 2) DEFAULT '0' NOT NULL,
  "deductions" numeric(14, 2) DEFAULT '0' NOT NULL,
  "remitted_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
  "remittance_method" varchar(32) DEFAULT 'Manual' NOT NULL,
  "status" "cod_remittance_batch_status" DEFAULT 'upcoming' NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "cod_remittance_batch_user_number_uq" UNIQUE("user_id", "batch_number")
);

ALTER TABLE "cod_remittances"
  ADD COLUMN IF NOT EXISTS "batch_id" uuid REFERENCES "cod_remittance_batches"("id") ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS "cod_remittance_batch_user_expected_idx" ON "cod_remittance_batches" ("user_id", "expected_date");
CREATE INDEX IF NOT EXISTS "cod_remittance_batch_status_expected_idx" ON "cod_remittance_batches" ("status", "expected_date");
CREATE INDEX IF NOT EXISTS "cod_batch_idx" ON "cod_remittances" ("batch_id");
