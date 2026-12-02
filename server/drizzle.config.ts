import { config as loadEnv } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Config } from "drizzle-kit";
import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import * as schema from "./src/db/schema";

// Explicitly load server/.env relative to this file so drizzle-kit's TS
// loader picks it up regardless of cwd.
const here = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: resolve(here, ".env") });

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is not set. Add it to server/.env or export it before running drizzle-kit.",
  );
}

export default {
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dialect: "postgresql",
  // Runtime bootstraps also own tracking/receipt tables outside this schema.
  // Leave those tables untouched instead of treating them as rename candidates.
  tablesFilter: Object.values(schema).filter((value) => is(value, PgTable)).map(getTableName),
  dbCredentials: {
    url: process.env.DATABASE_URL,
    // Private-network connections use the default. Enable TLS explicitly when
    // connecting through a provider's public database endpoint.
    ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : false,
  },
  // Existing installations require reviewed migrations, never unattended diffs.
  strict: true,
  verbose: false,
} satisfies Config;
