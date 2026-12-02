ALTER TABLE "orders" ADD COLUMN "system_order_id" varchar(64);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "seller_code" varchar(32);--> statement-breakpoint

-- ─────────────────────────────────────────────────────────────────────────────
-- Identifier sequences.
--
-- Both codes are allocated from Postgres sequences rather than counted in the
-- application: nextval is atomic and never hands the same number to two
-- concurrent signups/bookings, and it does not give a number back when the
-- surrounding transaction rolls back — which is exactly the property we want
-- for an id that a courier has already been told about.
--
-- Prefixes here must match SELLER_CODE_PREFIX / SYSTEM_ORDER_PREFIX in
-- src/services/identifiers.ts.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE SEQUENCE IF NOT EXISTS "seller_code_seq" START WITH 10001 INCREMENT BY 1;--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "system_order_seq" START WITH 1 INCREMENT BY 1;--> statement-breakpoint

-- Backfill: every existing *owner* seller gets a code, numbered in signup order
-- so the oldest account is WOW-10001. Admins, admin-staff and team sub-users are
-- deliberately skipped — a team member belongs to the owner's company and shows
-- the owner's code.
WITH "ordered" AS (
  SELECT "id", row_number() OVER (ORDER BY "created_at", "id") AS "rn"
  FROM "users"
  WHERE "role" = 'user' AND "parent_user_id" IS NULL
)
UPDATE "users" u
SET "seller_code" = 'WOW-' || (10000 + o."rn")::text
FROM "ordered" o
WHERE u."id" = o."id" AND u."seller_code" IS NULL;--> statement-breakpoint

SELECT setval(
  'seller_code_seq',
  GREATEST(10000, (SELECT 10000 + count(*) FROM "users" WHERE "role" = 'user' AND "parent_user_id" IS NULL)),
  true
);--> statement-breakpoint

-- Backfill: give existing orders a system number too, in creation order, so the
-- column reads the same everywhere in the UI and in reports. Nothing is re-sent
-- to any courier for these — they were already booked under their seller order
-- number; the id only starts being used at booking time from here on.
WITH "ordered" AS (
  SELECT "id", row_number() OVER (ORDER BY "created_at", "id") AS "rn"
  FROM "orders"
)
UPDATE "orders" o
SET "system_order_id" = 'WOWO-' || lpad((ord."rn")::text, 8, '0')
FROM "ordered" ord
WHERE o."id" = ord."id" AND o."system_order_id" IS NULL;--> statement-breakpoint

SELECT setval('system_order_seq', GREATEST(1, (SELECT count(*) FROM "orders")), true);--> statement-breakpoint

CREATE UNIQUE INDEX "orders_system_order_uq" ON "orders" USING btree ("system_order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_seller_code_uq" ON "users" USING btree ("seller_code");
