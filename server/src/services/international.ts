import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { db } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import { INTERNATIONAL_CARRIERS } from "./internationalValidation.js";

// Additive, separately versioned module. The original installation bootstrap
// intentionally never diffs an existing application's tables.
export async function ensureInternationalSchema(
  database: PgDatabase<any, any, any> = db,
) {
  await database.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended('wowshipping-international-v1', 0))`,
    );
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_international_profiles (
      user_id uuid NOT NULL REFERENCES users(id), section text NOT NULL, encrypted_data text NOT NULL,
      status text NOT NULL DEFAULT 'draft', review_note text NOT NULL DEFAULT '', revision integer NOT NULL DEFAULT 1,
      updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, section))`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_international_documents (
      id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL, name text NOT NULL,
      mime text NOT NULL, size integer NOT NULL, encrypted_data text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`);
    await tx.execute(
      sql`CREATE INDEX IF NOT EXISTS wowshipping_international_documents_user ON wowshipping_international_documents(user_id)`,
    );
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_international_assignments (
      user_id uuid PRIMARY KEY REFERENCES users(id), carriers jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_international_orders (
      id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), reference text NOT NULL UNIQUE,
      carrier text NOT NULL, status text NOT NULL DEFAULT 'draft', awb text, encrypted_data text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`);
    await tx.execute(
      sql`CREATE INDEX IF NOT EXISTS wowshipping_international_orders_user ON wowshipping_international_orders(user_id, created_at)`,
    );
    await tx.execute(
      sql`ALTER TABLE wowshipping_international_orders ADD COLUMN IF NOT EXISTS courier_name text, ADD COLUMN IF NOT EXISTS courier_logo text`,
    );
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_international_rates (
      id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), carrier text NOT NULL, country text NOT NULL,
      service text NOT NULL, base_weight numeric NOT NULL, base_price numeric NOT NULL, step_weight numeric NOT NULL,
      step_price numeric NOT NULL, max_weight numeric NOT NULL, transit_days text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(user_id, carrier, country, service))`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_international_charges (
      order_id uuid PRIMARY KEY REFERENCES wowshipping_international_orders(id), user_id uuid NOT NULL REFERENCES users(id),
      carrier text NOT NULL, quote_id text NOT NULL, provider_cost numeric(14,2) NOT NULL CHECK(provider_cost>0),
      selling_price numeric(14,2) NOT NULL CHECK(selling_price>0), markup_percent numeric NOT NULL CHECK(markup_percent>=0),
      status text NOT NULL CHECK(status IN ('reserved','confirmed')), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`);
    await tx.execute(
      sql`ALTER TABLE wowshipping_international_charges ADD COLUMN IF NOT EXISTS plan_slug text`,
    );
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_international_plan_couriers (
      plan_slug text NOT NULL, courier_id uuid NOT NULL REFERENCES couriers(id) ON DELETE CASCADE,
      markup_percent numeric CHECK(markup_percent>=0 AND markup_percent<=1000), revision uuid NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(plan_slug,courier_id))`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wow_purchase_cards (
      courier_id uuid PRIMARY KEY REFERENCES couriers(id) ON DELETE CASCADE,
      binding text NOT NULL, revision uuid NOT NULL, config jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now())`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wow_purchase_history (
      courier_id uuid NOT NULL, revision uuid PRIMARY KEY, config jsonb NOT NULL, binding text NOT NULL,
      actor_id uuid, changed_at timestamptz NOT NULL DEFAULT now())`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wow_purchase_areas (
      id bigserial PRIMARY KEY, courier_id uuid NOT NULL REFERENCES couriers(id) ON DELETE CASCADE,
      country text NOT NULL, code text NOT NULL, locality text NOT NULL, mode text NOT NULL,
      kind text NOT NULL, zone text NOT NULL, version uuid NOT NULL,
      UNIQUE(courier_id,country,code,locality,mode,kind))`);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS wow_area_lookup ON wow_purchase_areas(courier_id,country,mode,code)`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wow_area_revisions (
      courier_id uuid PRIMARY KEY REFERENCES couriers(id) ON DELETE CASCADE, revision uuid NOT NULL)`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_international_manual_rates (
      id uuid PRIMARY KEY, plan_slug text NOT NULL, courier_id uuid NOT NULL REFERENCES couriers(id),
      country varchar(2) NOT NULL, shipment_type text NOT NULL CHECK(shipment_type IN ('documents','goods')),
      base_weight numeric NOT NULL CHECK(base_weight>0), base_cost numeric NOT NULL CHECK(base_cost>0),
      step_weight numeric NOT NULL CHECK(step_weight>0), step_cost numeric NOT NULL CHECK(step_cost>=0),
      max_weight numeric NOT NULL CHECK(max_weight>=base_weight), divisor numeric NOT NULL CHECK(divisor>0),
      revision uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(plan_slug,courier_id,country,shipment_type))`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_international_courier_responses (
      id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES wowshipping_international_orders(id) ON DELETE CASCADE,
      actor_id uuid NOT NULL, carrier text NOT NULL, operation text NOT NULL, encrypted_response text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now())`);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS wow_international_courier_response_order
      ON wowshipping_international_courier_responses(order_id, created_at DESC)`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_international_audit (
      id bigserial PRIMARY KEY, actor_id uuid NOT NULL REFERENCES users(id), seller_id uuid NOT NULL REFERENCES users(id),
      action text NOT NULL, resource text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_demo_sessions (
      session_hash text PRIMARY KEY, user_id uuid NOT NULL UNIQUE REFERENCES users(id), expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now())`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_international_tracking (
      id bigserial PRIMARY KEY, order_id uuid NOT NULL REFERENCES wowshipping_international_orders(id),
      user_id uuid NOT NULL REFERENCES users(id), stage integer NOT NULL, status text NOT NULL, title text NOT NULL,
      description text NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(), UNIQUE(order_id,stage))`);
    await tx.execute(sql`ALTER TABLE wowshipping_international_tracking ADD COLUMN IF NOT EXISTS fingerprint text`);
    await tx.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS wow_international_tracking_event_unique
      ON wowshipping_international_tracking(order_id, fingerprint) WHERE fingerprint IS NOT NULL`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_international_tracking_sync (
      order_id uuid PRIMARY KEY REFERENCES wowshipping_international_orders(id) ON DELETE CASCADE,
      next_poll_at timestamptz NOT NULL DEFAULT now(), lease_until timestamptz,
      failures integer NOT NULL DEFAULT 0, last_error text NOT NULL DEFAULT '',
      last_checked_at timestamptz)`);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS wow_international_tracking_sync_due
      ON wowshipping_international_tracking_sync(next_poll_at, lease_until)`);
    await tx.execute(
      sql`ALTER TABLE wowshipping_international_orders ADD COLUMN IF NOT EXISTS demo_booking jsonb`,
    );
    await tx.execute(
      sql`ALTER TABLE wowshipping_demo_sessions DROP CONSTRAINT IF EXISTS wowshipping_demo_sessions_user_id_key`,
    );
    await tx.execute(
      sql`CREATE INDEX IF NOT EXISTS wowshipping_demo_sessions_user ON wowshipping_demo_sessions(user_id)`,
    );
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_demo_credentials (
      identifier text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), password_hash text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now())`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_demo_workspaces (
      user_id uuid PRIMARY KEY REFERENCES users(id), data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`);
  });
}

function key() {
  if (!process.env.STORE_CREDENTIALS_KEY)
    throw new AppError(503, "Document encryption is not configured");
  return createHash("sha256")
    .update(`wowshipping:international:v1:${process.env.STORE_CREDENTIALS_KEY}`)
    .digest();
}
export function sealInternational(data: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([
    cipher.update(data, "utf8"),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), encrypted]
    .map((b) => b.toString("base64"))
    .join(".");
}
export function openInternational(value: string, context: string) {
  const [iv, tag, data] = value.split(".").map((x) => Buffer.from(x, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString(
    "utf8",
  );
}
export async function rows<T = any>(
  query: ReturnType<typeof sql>,
): Promise<T[]> {
  return ((await db.execute(query)) as any).rows;
}
export async function assignedInternationalCarriers(
  userId: string,
  database: Pick<PgDatabase<any, any, any>, "execute"> = db,
): Promise<string[]> {
  const [assignment] = (
    (await database.execute(
      sql`SELECT carriers FROM wowshipping_international_assignments WHERE user_id=${userId}::uuid`,
    )) as any
  ).rows;
  return assignment ? assignment.carriers : [...INTERNATIONAL_CARRIERS];
}
export async function internationalAudit(
  actor: string,
  seller: string,
  action: string,
  resource: string,
) {
  await db.execute(
    sql`INSERT INTO wowshipping_international_audit(actor_id,seller_id,action,resource) VALUES(${actor}::uuid,${seller}::uuid,${action},${resource})`,
  );
}
