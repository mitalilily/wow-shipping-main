import { sql } from "drizzle-orm";
import { orders } from "../db/schema.js";

// Download audit belongs to the download flow, not an older tracking/NDR/
// cancellation snapshot. Preserve the live values at the atomic UPDATE.
export const storedLabelDownloadAudit = sql`jsonb_strip_nulls(jsonb_build_object(
  'labelDownloadedAt', ${orders.metadata}->'labelDownloadedAt',
  'labelLastDownloadedAt', ${orders.metadata}->'labelLastDownloadedAt',
  'labelDownloadEvidence', ${orders.metadata}->'labelDownloadEvidence'))`;

export function mergeOrderMetadata(patch: Record<string, unknown>) {
  // Preserve the old JSON-save semantics for optional fields explicitly cleared
  // to undefined (e.g. a new NDR attempt clearing the previous next action).
  const cleared = Object.keys(patch).filter(key => patch[key] === undefined);
  const current = cleared.length
    ? sql`coalesce(${orders.metadata}, '{}'::jsonb) - ARRAY[${sql.join(cleared.map(key => sql`${key}`), sql`, `)}]::text[]`
    : sql`coalesce(${orders.metadata}, '{}'::jsonb)`;
  return sql`${current} || ${JSON.stringify(patch)}::jsonb || ${storedLabelDownloadAudit}`;
}
