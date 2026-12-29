import { db } from "../config/db.js";
import { b2bZones } from "../db/schema.js";
import { b2bGeographicGroups } from "../utils/b2bGeographicZone.js";

/** Keep the admin zone catalogue aligned with the geographic lookup used for live B2B quotes. */
export async function ensureB2bZoneCatalog(database = db): Promise<number> {
  const zones = Object.entries(b2bGeographicGroups).map(([code, group]) => ({
    code,
    name: `Zone ${code}`,
    description: [
      group.cities?.length ? `Cities: ${group.cities.join(", ")}` : "",
      group.states?.length ? `States: ${group.states.join(", ")}` : "",
    ].filter(Boolean).join("; "),
  }));
  const inserted = await database.insert(b2bZones).values(zones)
    .onConflictDoNothing({ target: b2bZones.code })
    .returning({ id: b2bZones.id });
  return inserted.length;
}
