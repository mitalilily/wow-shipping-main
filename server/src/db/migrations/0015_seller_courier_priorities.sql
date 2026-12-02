CREATE TABLE IF NOT EXISTS "seller_courier_priorities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "courier_id" uuid NOT NULL REFERENCES "couriers"("id") ON DELETE CASCADE,
  "priority" integer NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "seller_courier_priorities_user_courier_uq"
  ON "seller_courier_priorities" ("user_id", "courier_id");
CREATE INDEX IF NOT EXISTS "seller_courier_priorities_user_priority_idx"
  ON "seller_courier_priorities" ("user_id", "priority");
