DROP INDEX "orders_order_user_uq";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_order_user_uq" ON "orders" USING btree ("order_id","user_id") WHERE "orders"."deleted_at" is null;