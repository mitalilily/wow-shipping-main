ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "cod_remittance_cycle_type" varchar(16) NOT NULL DEFAULT 'dplus',
  ADD COLUMN IF NOT EXISTS "cod_remittance_cycle_weekday" integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS "cod_remittance_cycle_hold_days" integer NOT NULL DEFAULT 7;

UPDATE "users"
SET
  "cod_remittance_cycle_type" = 'dplus',
  "cod_remittance_cycle_weekday" = 5,
  "cod_remittance_cycle_hold_days" = 7
WHERE
  "cod_remittance_cycle_type" IS NULL
  OR "cod_remittance_cycle_weekday" IS NULL
  OR "cod_remittance_cycle_hold_days" IS NULL;
