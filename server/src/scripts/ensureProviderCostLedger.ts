import { sql } from "drizzle-orm";
import { db } from "../config/db.js";

/** Additive production-safe schema bootstrap for courier billing reconciliation. */
export async function ensureProviderCostLedgerSchema(): Promise<void> {
  await db.execute(sql.raw(`
    CREATE TABLE IF NOT EXISTS provider_shipment_costs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      provider varchar(64) NOT NULL,
      provider_shipment_id varchar(128),
      awb varchar(64) NOT NULL,
      forward_cost numeric(14,2) NOT NULL DEFAULT 0,
      rto_cost numeric(14,2) NOT NULL DEFAULT 0,
      cod_cost numeric(14,2) NOT NULL DEFAULT 0,
      other_cost numeric(14,2) NOT NULL DEFAULT 0,
      total_cost numeric(14,2) NOT NULL DEFAULT 0,
      availability varchar(24) NOT NULL DEFAULT 'unavailable',
      source varchar(64) NOT NULL,
      provider_invoice_no text,
      provider_invoice_date timestamptz,
      provider_updated_at timestamptz,
      raw_payload jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS provider_shipment_costs_order_uq ON provider_shipment_costs(order_id);
    CREATE INDEX IF NOT EXISTS provider_shipment_costs_provider_awb_idx ON provider_shipment_costs(provider, awb);
  `));
}
