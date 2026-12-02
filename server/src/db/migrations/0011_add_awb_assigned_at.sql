ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "awb_assigned_at" timestamp with time zone;

CREATE INDEX IF NOT EXISTS "orders_awb_assigned_at_idx"
  ON "orders" ("awb_assigned_at");
