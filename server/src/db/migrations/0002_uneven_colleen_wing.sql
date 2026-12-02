CREATE TABLE "courier_brands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(64) NOT NULL,
	"name" text NOT NULL,
	"logo_url" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "couriers" ADD COLUMN "brand_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "courier_brands_slug_uq" ON "courier_brands" USING btree ("slug");--> statement-breakpoint
ALTER TABLE "couriers" ADD CONSTRAINT "couriers_brand_id_courier_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."courier_brands"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "couriers_brand_idx" ON "couriers" USING btree ("brand_id");