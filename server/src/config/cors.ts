import type { CorsOptions } from "cors";
import { getAllowedOrigins } from "./brand.js";

/** REST and realtime requests must use the same credentialed origin policy. */
export function getCorsOptions(): CorsOptions {
  const allowedOrigins = getAllowedOrigins();
  return {
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error("CORS not allowed"));
    },
    credentials: true,
  };
}
