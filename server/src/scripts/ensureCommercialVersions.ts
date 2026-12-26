import { sql } from "drizzle-orm";
import { db } from "../config/db.js";

/** Append-only definitions. Baselines start NOW, never pretend to be history. */
export async function ensureCommercialVersions(): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql.raw(`
      SELECT pg_advisory_xact_lock(hashtextextended('wowshipping-commercial-schema-v1',0));
      ALTER TABLE b2c_pricing ADD COLUMN IF NOT EXISTS live_margin_percent numeric(6,2)
        CHECK (live_margin_percent BETWEEN 0 AND 1000);
      CREATE TABLE IF NOT EXISTS commercial_pricing_versions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL,
        source_id uuid NOT NULL, revision integer NOT NULL, payload jsonb NOT NULL,
        fingerprint text NOT NULL, event text NOT NULL,
        effective_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        database_actor text NOT NULL DEFAULT current_user,
        CONSTRAINT commercial_versions_revision_uq UNIQUE(kind,source_id,revision)
      );
      CREATE INDEX IF NOT EXISTS commercial_versions_source_idx ON commercial_pricing_versions(kind,source_id,revision DESC);
      CREATE INDEX IF NOT EXISTS commercial_versions_payload_idx ON commercial_pricing_versions USING gin(payload);
      CREATE INDEX IF NOT EXISTS order_pricing_version_idx ON orders ((metadata->'pricingAuditSnapshot'->>'pricingCardVersionId'));
      CREATE INDEX IF NOT EXISTS order_assignment_version_idx ON orders ((metadata->'pricingAuditSnapshot'->>'sellerAssignmentVersionId'));
      CREATE INDEX IF NOT EXISTS order_legacy_pricing_version_idx ON orders ((metadata->'pricingVersionLink'->>'pricingCardVersionId'));
      CREATE OR REPLACE FUNCTION commercial_write_version(k text, sid uuid, data jsonb, ev text, at_time timestamptz DEFAULT clock_timestamp()) RETURNS uuid LANGUAGE plpgsql AS $$
      DECLARE previous commercial_pricing_versions%ROWTYPE; result_id uuid; next_revision integer; digest text;
      BEGIN
        PERFORM pg_advisory_xact_lock(hashtextextended('commercial:'||k||':'||sid::text,0));
        digest := md5((data - 'updated_at' - 'created_at')::text);
        IF ev='snapshot' THEN
          SELECT id INTO result_id FROM commercial_pricing_versions WHERE kind=k AND source_id=sid AND fingerprint=digest AND event<>'delete'
            AND effective_at<=at_time+interval '1 millisecond' ORDER BY effective_at,revision LIMIT 1;
          IF result_id IS NOT NULL THEN RETURN result_id; END IF;
        ELSE
          SELECT * INTO previous FROM commercial_pricing_versions WHERE kind=k AND source_id=sid AND event<>'snapshot' ORDER BY revision DESC LIMIT 1;
          IF previous.id IS NOT NULL AND previous.fingerprint=digest AND previous.event<>'delete' AND ev<>'delete' THEN RETURN previous.id; END IF;
        END IF;
        SELECT coalesce(max(revision),0)+1 INTO next_revision FROM commercial_pricing_versions WHERE kind=k AND source_id=sid;
        INSERT INTO commercial_pricing_versions(kind,source_id,revision,payload,fingerprint,event,effective_at)
          VALUES(k,sid,next_revision,data,digest,ev,at_time) RETURNING id INTO result_id;
        RETURN result_id;
      END $$;
      CREATE OR REPLACE FUNCTION commercial_capture_change() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE data jsonb; old_data jsonb;
      BEGIN
        IF TG_OP='DELETE' THEN data:=to_jsonb(OLD); ELSE data:=to_jsonb(NEW); END IF;
        IF TG_TABLE_NAME='users' THEN data:=jsonb_build_object('id',data->'id','plan',coalesce(data->'plan','"basic"'::jsonb)); END IF;
        IF TG_OP='UPDATE' THEN
          old_data:=to_jsonb(OLD);
          IF TG_TABLE_NAME='users' THEN old_data:=jsonb_build_object('id',old_data->'id','plan',coalesce(old_data->'plan','"basic"'::jsonb)); END IF;
          IF (data - 'updated_at' - 'created_at')=(old_data - 'updated_at' - 'created_at') THEN RETURN NEW; END IF;
        END IF;
        PERFORM commercial_write_version(TG_TABLE_NAME,(data->>'id')::uuid,data,lower(TG_OP));
        IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
      END $$;
      CREATE OR REPLACE FUNCTION commercial_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Commercial pricing versions are immutable'; END $$;
      DROP TRIGGER IF EXISTS commercial_versions_immutable ON commercial_pricing_versions;
      CREATE TRIGGER commercial_versions_immutable BEFORE UPDATE OR DELETE ON commercial_pricing_versions FOR EACH ROW EXECUTE FUNCTION commercial_versions_immutable();
    `));
    for (const table of ["plans", "users", "b2c_pricing", "b2b_zone_rates", "b2b_additional_charges"]) {
      await tx.execute(sql.raw(`
        DROP TRIGGER IF EXISTS commercial_version_capture ON ${table};
        CREATE TRIGGER commercial_version_capture AFTER INSERT OR UPDATE OR DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION commercial_capture_change();
        SELECT commercial_write_version('${table}',t.id,${table === "users" ? "jsonb_build_object('id',t.id,'plan',coalesce(t.plan,'basic'))" : "to_jsonb(t)"},'baseline')
          FROM ${table} t WHERE NOT EXISTS(SELECT 1 FROM commercial_pricing_versions v WHERE v.kind='${table}' AND v.source_id=t.id AND v.event<>'snapshot');
      `));
    }
  });
}
