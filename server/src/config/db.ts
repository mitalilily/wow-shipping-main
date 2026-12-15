import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import logger from "./logger.js";
import * as schema from "../db/schema.js";
import { postgresConfig } from "./postgres.js";

const { Pool } = pg;

let pool: pg.Pool | null = null;
export let db: ReturnType<typeof drizzle<typeof schema>>;

export async function connectDB(): Promise<void> {
  pool = new Pool(postgresConfig());
  await pool.query("SELECT 1");
  db = drizzle(pool, { schema });
  logger.info("Postgres connected");
}

export async function disconnectDB(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
