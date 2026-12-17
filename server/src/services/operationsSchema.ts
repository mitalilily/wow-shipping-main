import { sql } from "drizzle-orm";
import { db } from "../config/db.js";

// Kept outside the original schema bootstrap: an existing installation is never diffed.
export const OPERATIONS_SCHEMA = `
CREATE TABLE IF NOT EXISTS wowshipping_recipients (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 first_name text NOT NULL, last_name text NOT NULL DEFAULT '', phone text NOT NULL,
 alternate_phone text NOT NULL DEFAULT '', email text NOT NULL DEFAULT '', gst_number text NOT NULL DEFAULT '',
 addresses jsonb NOT NULL CHECK (jsonb_typeof(addresses)='array'), is_active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS wowshipping_recipients_seller ON wowshipping_recipients(user_id,created_at);
ALTER TABLE wowshipping_recipients ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
CREATE TABLE IF NOT EXISTS wowshipping_warehouse_profiles (
 warehouse_id uuid PRIMARY KEY REFERENCES pickup_addresses(id) ON DELETE CASCADE,
 company_name text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS wowshipping_pickup_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 warehouse_id uuid NOT NULL REFERENCES pickup_addresses(id), courier_id uuid NOT NULL REFERENCES couriers(id),
 reference text NOT NULL UNIQUE, package_count integer NOT NULL CHECK(package_count>0),
 pickup_date date NOT NULL, pickup_time text NOT NULL, order_ids jsonb NOT NULL,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','processing','requested','partial','failed','completed','cancelled')),
 result jsonb NOT NULL DEFAULT '{}', created_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS wowshipping_pickups_seller ON wowshipping_pickup_requests(user_id,pickup_date);
CREATE TABLE IF NOT EXISTS wowshipping_contact_enquiries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, email text NOT NULL, phone text NOT NULL DEFAULT '',
 company text NOT NULL DEFAULT '', monthly_volume text NOT NULL DEFAULT '', business_model text NOT NULL DEFAULT '',
 subject text NOT NULL, message text NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected')),
 review_note text NOT NULL DEFAULT '', reviewed_by uuid REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS wowshipping_enquiries_status ON wowshipping_contact_enquiries(status,created_at);
CREATE TABLE IF NOT EXISTS wowshipping_recharge_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 amount numeric(12,2) NOT NULL CHECK(amount>=1 AND amount<=500000), reference text NOT NULL UNIQUE,
 notes text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','rejected')),
 review_note text NOT NULL DEFAULT '', reviewed_by uuid REFERENCES users(id), transaction_id uuid REFERENCES wallet_transactions(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS wowshipping_recharges_seller ON wowshipping_recharge_requests(user_id,status,created_at);
ALTER TABLE wowshipping_recharge_requests ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'bank' CHECK(payment_method IN ('bank','upi'));
ALTER TABLE wowshipping_recharge_requests DROP CONSTRAINT IF EXISTS wowshipping_recharge_requests_status_check;
ALTER TABLE wowshipping_recharge_requests ADD CONSTRAINT wowshipping_recharge_requests_status_check CHECK(status IN ('pending','paid','rejected','cancelled'));
ALTER TABLE wowshipping_recharge_requests DROP CONSTRAINT IF EXISTS wowshipping_recharge_requests_reference_key;
CREATE INDEX IF NOT EXISTS wowshipping_recharges_reference ON wowshipping_recharge_requests ((regexp_replace(upper(reference),'[^A-Z0-9]','','g'))) WHERE status IN ('pending','paid');
CREATE TABLE IF NOT EXISTS wowshipping_recharge_receipts (
 request_id uuid PRIMARY KEY REFERENCES wowshipping_recharge_requests(id) ON DELETE CASCADE,
 mime text NOT NULL CHECK(mime IN ('image/png','image/jpeg','application/pdf')),
 digest text NOT NULL, encrypted_data text NOT NULL);
CREATE TABLE IF NOT EXISTS wowshipping_operations_events (
 id bigserial PRIMARY KEY, actor_id uuid NOT NULL REFERENCES users(id), seller_id uuid REFERENCES users(id),
 resource text NOT NULL, resource_id uuid NOT NULL, action text NOT NULL, details jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS wowshipping_whatsapp_deliveries (
 dedupe_key text PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id),event text NOT NULL,reference text NOT NULL,
 status text NOT NULL,provider_id text,error text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
`;

export async function ensureOperationsSchema(database = db) {
  await database.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended('wowshipping-operations-v1',0))`,
    );
    // Each statement is checked-in DDL, never request data.
    for (const statement of OPERATIONS_SCHEMA.split(";").filter((s) =>
      s.trim(),
    ))
      await tx.execute(sql.raw(statement));
  });
}
