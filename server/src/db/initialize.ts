import { getTableName, is, sql } from "drizzle-orm";
import { PgTable, type PgDatabase } from "drizzle-orm/pg-core";
import { createRequire } from "node:module";
import * as schema from "./schema.js";

const managedTables = Object.values(schema).filter((value) => is(value, PgTable)).map(getTableName);

/** Initialize a fresh installation without performing schema diffs on existing data. */
export async function initializeDatabase(database: PgDatabase<any, any, any>): Promise<"created" | "existing"> {
  return database.transaction(async (transaction) => {
    await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('wowshipping-initial-schema-v1', 0))`);
    const result = await transaction.execute(sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`) as { rows: Array<{ tablename: string }> };
    const present = new Set(result.rows.map((row) => row.tablename));
    const existing = managedTables.filter((name) => present.has(name));
    if (existing.length === managedTables.length) return "existing";
    if (existing.length) {
      throw new Error("The database has a partial application schema. Apply reviewed migrations before starting it.");
    }

    // This Drizzle version's ESM API bundles dynamic CommonJS dependencies.
    // Load its supported CommonJS entry only when initializing a fresh database.
    const { pushSchema } = createRequire(import.meta.url)("drizzle-kit/api") as typeof import("drizzle-kit/api");
    // drizzle-kit declares a schema-less database; the transaction supplies the
    // same execution API while retaining the application's relational schema.
    const plan = await pushSchema(schema, transaction as unknown as Parameters<typeof pushSchema>[1], ["public"], managedTables);
    const isAdditive = (statement: string) =>
      (/^\s*CREATE\s+(TYPE|TABLE|(?:UNIQUE\s+)?INDEX|SEQUENCE|SCHEMA)\b/i.test(statement) ||
        /^\s*ALTER\s+TABLE\s+[\s\S]+?\s+ADD\s+CONSTRAINT\b/i.test(statement)) &&
      !/\b(DROP|TRUNCATE)\b|(?:^|;)\s*(DELETE|UPDATE)\b/i.test(statement);
    if (plan.hasDataLoss || plan.statementsToExecute.some((statement) => !isAdditive(statement))) {
      throw new Error("Database initialization refused a plan that could modify existing data.");
    }
    await plan.apply();
    return "created";
  });
}
