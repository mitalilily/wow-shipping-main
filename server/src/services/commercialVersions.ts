import { sql } from "drizzle-orm";
import { db } from "../config/db.js";

export type CommercialVersion = { id: string; kind: string; source_id: string; revision: number; payload: Record<string, any>; event: string; effective_at: Date };
export async function currentCommercialVersion(kind: string, sourceId: string) {
  const result = await db.execute(sql`SELECT * FROM commercial_pricing_versions WHERE kind=${kind} AND source_id=${sourceId}::uuid AND event<>'snapshot' ORDER BY revision DESC LIMIT 1`);
  const row = result.rows[0] as CommercialVersion | undefined;
  return row?.event === "delete" ? undefined : row;
}
export async function commercialVersionById(id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return undefined;
  return (await db.execute(sql`SELECT * FROM commercial_pricing_versions WHERE id=${id}::uuid`)).rows[0] as CommercialVersion | undefined;
}
export async function archiveCommercialSnapshot(kind: string, sourceId: string, payload: unknown, capturedAt: string) {
  return String((await db.execute(sql`SELECT commercial_write_version(${kind},${sourceId}::uuid,${JSON.stringify(payload)}::jsonb,'snapshot',${capturedAt}::timestamptz) AS id`)).rows[0].id);
}
export function camelPayload(payload: Record<string, any>): Record<string, any> {
  return Object.fromEntries(Object.entries(payload).map(([key, value]) => [key.replace(/_([a-z])/g, (_match, ch: string) => ch.toUpperCase()), value]));
}
