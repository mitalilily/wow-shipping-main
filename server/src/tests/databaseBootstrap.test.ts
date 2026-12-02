import test from "node:test";
import assert from "node:assert/strict";
import { getTableName, is, type SQL } from "drizzle-orm";
import { PgDialect, PgTable, type PgDatabase } from "drizzle-orm/pg-core";
import * as schema from "../db/schema.js";
import { initializeDatabase } from "../db/initialize.js";

function existingDatabase(tables: string[]) {
  const queries: string[] = [];
  const transaction = {
    async execute(statement: SQL) {
      const query = new PgDialect().sqlToQuery(statement).sql;
      queries.push(query);
      if (query.includes("pg_advisory_xact_lock")) return { rows: [] };
      if (query.includes("FROM pg_tables")) return { rows: tables.map((tablename) => ({ tablename })) };
      throw new Error("Unexpected database access during startup: " + query);
    },
  };
  return {
    database: { transaction: async (run: (value: typeof transaction) => Promise<unknown>) => run(transaction) } as unknown as PgDatabase<any>,
    queries,
  };
}

test("restarting an initialized installation never applies a schema diff", async () => {
  const tables = Object.values(schema).filter((value) => is(value, PgTable)).map(getTableName);
  const fixture = existingDatabase([...tables, "label_download_receipts", "label_download_tracking_state"]);
  assert.equal(await initializeDatabase(fixture.database), "existing");
  assert.equal(fixture.queries.length, 2);
});

test("a partial business schema is rejected without altering existing tables", async () => {
  const fixture = existingDatabase(["users", "label_download_receipts"]);
  await assert.rejects(initializeDatabase(fixture.database), /partial application schema/);
  assert.equal(fixture.queries.length, 2);
});
