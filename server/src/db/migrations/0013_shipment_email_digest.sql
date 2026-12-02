CREATE TABLE IF NOT EXISTS "shipment_digest_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "digest_date" date NOT NULL,
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "sent_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "shipment_digest_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shipment_digest_runs_user_date_uq" ON "shipment_digest_runs" USING btree ("user_id", "digest_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shipment_digest_runs_status_date_idx" ON "shipment_digest_runs" USING btree ("status", "digest_date");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shipment_digest_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "run_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "order_id" uuid NOT NULL,
  "event" varchar(64) NOT NULL,
  "order_number" varchar(128),
  "awb" varchar(64),
  "courier" text,
  "previous_status" varchar(32),
  "new_status" varchar(32),
  "location" text,
  "reason" text,
  "event_timestamp" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "shipment_digest_events_run_id_shipment_digest_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."shipment_digest_runs"("id") ON DELETE cascade,
  CONSTRAINT "shipment_digest_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade,
  CONSTRAINT "shipment_digest_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shipment_digest_events_dedupe_uq" ON "shipment_digest_events" USING btree ("run_id", "order_id", "event", "event_timestamp");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shipment_digest_events_run_created_idx" ON "shipment_digest_events" USING btree ("run_id", "created_at");
