ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "cod_remittance_cycle_days" integer NOT NULL DEFAULT 7;

UPDATE "users"
SET "cod_remittance_cycle_days" = 7
WHERE "cod_remittance_cycle_days" IS NULL;

