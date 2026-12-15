import { readFileSync } from "node:fs";
import type { PoolConfig } from "pg";

/** Use the same verified database transport for bootstrap and the running API. */
export function postgresConfig(environment = process.env): PoolConfig {
  const source = environment.DATABASE_URL;
  if (!source) throw new Error("DATABASE_URL is not defined");
  const url = new URL(source);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("DATABASE_URL must use PostgreSQL");
  const requested = url.searchParams.get("sslmode");
  const tls = environment.DATABASE_SSL === "true" || ["require", "verify-ca", "verify-full"].includes(requested || "");
  if (environment.DATABASE_SSL === "false" && requested && requested !== "disable") throw new Error("DATABASE_SSL conflicts with the connection SSL mode");
  if (requested && !["disable", "require", "verify-ca", "verify-full"].includes(requested)) throw new Error("Unsupported PostgreSQL SSL mode");
  for (const key of ["sslmode", "sslcert", "sslkey", "sslrootcert"]) url.searchParams.delete(key);
  const ca = environment.DATABASE_SSL_CA_FILE ? readFileSync(environment.DATABASE_SSL_CA_FILE, "utf8") : undefined;
  if (ca && !tls) throw new Error("DATABASE_SSL_CA_FILE requires database TLS");
  const max = Number(environment.DATABASE_POOL_SIZE || 10);
  if (!Number.isInteger(max) || max < 1 || max > 100) throw new Error("DATABASE_POOL_SIZE must be between 1 and 100");
  return { connectionString: url.href, max, ssl: tls ? { rejectUnauthorized: true, ...(ca ? { ca } : {}) } : false, connectionTimeoutMillis: 10000 };
}
