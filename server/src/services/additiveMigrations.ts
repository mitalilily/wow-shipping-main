import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { db } from "../config/db.js";

export const ADDITIVE_MIGRATIONS = [
  "0007_add_platform_settings",
  "0008_add_cod_remittance_cycle_days",
  "0009_cod_remittance_batches",
  "0010_add_cod_remittance_cycle_types",
  "0011_add_awb_assigned_at",
  "0012_weight_management",
  "0013_shipment_email_digest",
  "0014_webhook_delivery_audit",
  "0015_seller_courier_priorities",
  "0016_pricing_quote_margins",
  "0017_shipmozo_domestic_class",
] as const;
async function runMigration(
  tx: { execute: (query: any) => Promise<unknown> },
  name: string,
) {
  const source = await readFile(
    new URL(`../db/migrations/${name}.sql`, import.meta.url),
    "utf8",
  );
  // The reviewed files contain one optional enum DO block followed by plain DDL.
  // Keep that block intact, but send all other statements individually so both
  // PostgreSQL drivers and the isolated test engine can execute them.
  const blocks = source.match(/DO \$\$[\s\S]*?\$\$;/g) ?? [];
  for (const block of blocks) await tx.execute(sql.raw(block));
  const ddl = source.replace(/DO \$\$[\s\S]*?\$\$;/g, "");
  for (const statement of ddl.split(";").filter((part) => part.trim()))
    await tx.execute(sql.raw(statement));
}

/** Replay only the reviewed, idempotent migrations after the current-schema bootstrap. */
export async function applyAdditiveMigrations(database = db) {
  return database.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended('wowshipping-additive-migrations-v1',0))`,
    );
    await runMigration(tx, "0007_add_platform_settings");
    const previous = await tx.execute(
      sql`SELECT value FROM platform_settings WHERE key='database.additive-migrations-v1'`,
    );
    const oldValue = previous.rows[0]?.value as Record<string, unknown> | undefined;
    const alreadyApplied = new Set(Array.isArray(oldValue?.migrations) ? oldValue.migrations as string[] : []);
    const pending = ADDITIVE_MIGRATIONS.slice(1).filter(migration => !alreadyApplied.has(migration));
    for (const migration of pending) {
      await runMigration(tx, migration);
    }
    const result = {
      completedAt: new Date().toISOString(),
      migrations: [...new Set([...(alreadyApplied.size ? alreadyApplied : ADDITIVE_MIGRATIONS.slice(0, 1)), ...pending])],
      baseline:
        "Current core schema; historical creation migrations 0000–0006 are not replayed on existing tables.",
    };
    await tx.execute(sql`INSERT INTO platform_settings(key,value) VALUES('database.additive-migrations-v1',${JSON.stringify(result)}::jsonb)
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`);
    return { applied: pending.length > 0, ...result };
  });
}
