CREATE TYPE "public"."store_integration_status" AS ENUM('connecting', 'active', 'disconnected', 'error', 'reauth_required');--> statement-breakpoint
CREATE TYPE "public"."store_platform" AS ENUM('woocommerce', 'shopify');--> statement-breakpoint
CREATE TABLE "store_integrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"platform" "store_platform" NOT NULL,
	"name" text NOT NULL,
	"store_url" text NOT NULL,
	"status" "store_integration_status" DEFAULT 'connecting' NOT NULL,
	"credentials" text,
	"store_info" jsonb DEFAULT '{}'::jsonb,
	"webhook_ids" jsonb DEFAULT '[]'::jsonb,
	"settings" jsonb DEFAULT '{}'::jsonb,
	"last_sync_at" timestamp with time zone,
	"last_successful_sync_at" timestamp with time zone,
	"last_failed_sync_at" timestamp with time zone,
	"sync_started_at" timestamp with time zone,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "store_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"integration_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"platform" "store_platform" NOT NULL,
	"external_order_id" varchar(128) NOT NULL,
	"external_order_number" varchar(128),
	"order_id" uuid,
	"normalized" jsonb,
	"external_status" varchar(64),
	"financial_status" varchar(64),
	"fulfillment_status" varchar(64),
	"external_updated_at" timestamp with time zone,
	"sync_status" varchar(32) DEFAULT 'imported' NOT NULL,
	"last_error" text,
	"tracking_pushed_at" timestamp with time zone,
	"tracking_push_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "store_sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"integration_id" uuid NOT NULL,
	"trigger" varchar(32) NOT NULL,
	"status" varchar(32) DEFAULT 'running' NOT NULL,
	"orders_fetched" integer DEFAULT 0 NOT NULL,
	"orders_created" integer DEFAULT 0 NOT NULL,
	"orders_updated" integer DEFAULT 0 NOT NULL,
	"orders_skipped" integer DEFAULT 0 NOT NULL,
	"orders_failed" integer DEFAULT 0 NOT NULL,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "store_webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"integration_id" uuid NOT NULL,
	"platform" "store_platform" NOT NULL,
	"topic" varchar(64) NOT NULL,
	"external_event_id" varchar(191) NOT NULL,
	"external_order_id" varchar(128),
	"payload" jsonb,
	"status" varchar(32) DEFAULT 'received' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "store_integrations" ADD CONSTRAINT "store_integrations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_orders" ADD CONSTRAINT "store_orders_integration_id_store_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."store_integrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_orders" ADD CONSTRAINT "store_orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_orders" ADD CONSTRAINT "store_orders_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_sync_runs" ADD CONSTRAINT "store_sync_runs_integration_id_store_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."store_integrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_webhook_events" ADD CONSTRAINT "store_webhook_events_integration_id_store_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."store_integrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "store_integrations_user_idx" ON "store_integrations" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "store_integrations_platform_store_idx" ON "store_integrations" USING btree ("platform","store_url");--> statement-breakpoint
CREATE UNIQUE INDEX "store_integrations_live_store_uq" ON "store_integrations" USING btree ("platform","store_url") WHERE status <> 'disconnected';--> statement-breakpoint
CREATE UNIQUE INDEX "store_orders_external_uq" ON "store_orders" USING btree ("integration_id","external_order_id");--> statement-breakpoint
CREATE INDEX "store_orders_order_idx" ON "store_orders" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "store_orders_user_idx" ON "store_orders" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "store_sync_runs_integration_idx" ON "store_sync_runs" USING btree ("integration_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "store_webhook_events_event_uq" ON "store_webhook_events" USING btree ("integration_id","external_event_id");--> statement-breakpoint
CREATE INDEX "store_webhook_events_integration_idx" ON "store_webhook_events" USING btree ("integration_id","received_at");--> statement-breakpoint
CREATE INDEX "store_webhook_events_status_idx" ON "store_webhook_events" USING btree ("status");