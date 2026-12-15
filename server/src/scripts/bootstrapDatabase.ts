import "dotenv/config";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { initializeDatabase } from "../db/initialize.js";
import { postgresConfig } from "../config/postgres.js";

if (!process.env.DATABASE_URL?.trim()) throw new Error("DATABASE_URL is required");
const pool = new pg.Pool({
  ...postgresConfig(),
  max: 1,
});
try {
  const result = await initializeDatabase(drizzle(pool));
  console.log(result === "created"
    ? "[Database] Created the WOW Shipping application schema."
    : "[Database] Application schema already exists; no schema changes performed.");
} finally {
  await pool.end();
}
