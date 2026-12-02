/** Require this installation's configuration before connecting to any services. */
export function assertRuntimeConfig(): void {
  const required = ["DATABASE_URL", "JWT_SECRET", "CLIENT_URL", "ADMIN_URL", "API_PUBLIC_URL", "PORT"];
  const missing = required.filter((key) => !process.env[key]?.trim());
  if (missing.length) throw new Error(`Missing configuration: ${missing.join(", ")}`);

  for (const key of ["CLIENT_URL", "ADMIN_URL", "API_PUBLIC_URL"]) {
    const value = process.env[key]!.trim();
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
        url.pathname !== "/" || url.search || url.hash) {
      throw new Error(`${key} must be an HTTP(S) origin without credentials, a path or query`);
    }
  }

  const port = Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a valid port number");
}
