ALTER TABLE b2c_pricing ADD COLUMN IF NOT EXISTS live_rto_margin_percent numeric(6,2);
ALTER TABLE b2c_pricing ADD COLUMN IF NOT EXISTS live_rto_same_as_forward boolean NOT NULL DEFAULT true;
ALTER TABLE b2b_additional_charges ADD COLUMN IF NOT EXISTS forward_margin_percent numeric(6,2) NOT NULL DEFAULT 0;
ALTER TABLE b2b_additional_charges ADD COLUMN IF NOT EXISTS rto_margin_percent numeric(6,2) NOT NULL DEFAULT 0;
ALTER TABLE b2b_additional_charges ADD COLUMN IF NOT EXISTS rto_same_as_forward boolean NOT NULL DEFAULT true;
