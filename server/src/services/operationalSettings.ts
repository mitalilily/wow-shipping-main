import { eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { platformSettings } from "../db/schema.js";
import { courierStatusMap } from "../config/courierStatusMap.js";
import { AppError } from "../utils/AppError.js";
import { object, text } from "./operationsValidation.js";
import { brand } from "../config/brand.js";

export const LABEL_FLAGS = [
  "showLogo",
  "hideCustomerMobile",
  "hideCustomerOrderBar",
  "hideGstNumber",
  "hidePickupAddress",
  "hideRtoAddress",
  "hideRtoName",
  "hidePickupMobile",
  "hideRtoMobile",
  "hidePickupName",
  "hideHsn",
  "hideSku",
  "hideQty",
  "hideTotalAmount",
  "hideOrderAmount",
  "hideProduct",
] as const;
export const INTERNAL_STATUSES = [
  "created",
  "processing",
  "booked",
  "pickup_initiated",
  "shipped",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "ndr",
  "rto_initiated",
  "rto_in_transit",
  "rto_delivered",
  "cancelled",
  "lost",
] as const;
export type PackageDefault = {
  weight: number;
  length: number;
  breadth: number;
  height: number;
  isActive: boolean;
};
export const settingDefaults: Record<string, any> = {
  general: {
    companyName: brand.name,
    email: brand.supportEmail,
    phone: "",
    address: "",
    website: "",
    gstin: "",
  },
  labels: Object.fromEntries(
    LABEL_FLAGS.map((key) => [key, key === "showLogo"]),
  ),
  dimensions: { rows: [] },
  status_mapping: { providers: {} },
};
export async function readOperationalSetting(kind: string, database = db) {
  if (!Object.hasOwn(settingDefaults, kind))
    throw new AppError(404, "Setting not found");
  const row = await database.query.platformSettings.findFirst({
    where: eq(platformSettings.key, `operations.${kind}`),
  });
  return row?.value ?? settingDefaults[kind];
}
export function validateOperationalSetting(kind: string, input: unknown) {
  const p = object(input);
  if (kind === "general")
    return {
      companyName: text(p.companyName, "Company name"),
      email: text(p.email, "Email", false, 254),
      phone: text(p.phone, "Phone", false, 32),
      address: text(p.address, "Address", false, 1000),
      website: text(p.website, "Website", false, 254),
      gstin: text(p.gstin, "GSTIN", false, 15),
    };
  if (kind === "labels")
    return Object.fromEntries(
      LABEL_FLAGS.map((key) => {
        if (typeof p[key] !== "boolean")
          throw new AppError(400, `Invalid ${key}`);
        return [key, p[key]];
      }),
    );
  if (kind === "dimensions") {
    if (!Array.isArray(p.rows) || p.rows.length > 100)
      throw new AppError(400, "Add at most 100 package defaults");
    const rows = p.rows.map((row: any) => {
      const r = object(row),
        clean: any = {};
      for (const key of ["weight", "length", "breadth", "height"]) {
        const n = Number(r[key]);
        if (!Number.isFinite(n) || n <= 0 || n > 1000000)
          throw new AppError(
            400,
            "Package dimensions and weight must be positive",
          );
        clean[key] = n;
      }
      clean.isActive = r.isActive !== false;
      return clean as PackageDefault;
    });
    if (new Set(rows.map((r) => r.weight)).size !== rows.length)
      throw new AppError(400, "Each weight slab must be unique");
    return { rows: rows.sort((a, b) => a.weight - b.weight) };
  }
  if (kind === "status_mapping") {
    const providers = object(p.providers),
      clean: Record<string, Record<string, string>> = {};
    for (const [provider, values] of Object.entries(providers)) {
      if (!Object.hasOwn(courierStatusMap, provider))
        throw new AppError(400, "Unknown courier provider");
      const entries = Object.entries(object(values));
      if (entries.length > 500)
        throw new AppError(400, "Too many status mappings");
      clean[provider] = {};
      for (const [key, value] of entries) {
        const k = text(key, "Courier status", true, 100);
        if (!INTERNAL_STATUSES.includes(value as any))
          throw new AppError(400, "Invalid internal shipment status");
        if (
          Object.keys(clean[provider]).some(
            (existing) => existing.toLowerCase() === k.toLowerCase(),
          )
        )
          throw new AppError(400, "A courier status may be mapped only once");
        clean[provider][k] = String(value);
      }
    }
    return { providers: clean };
  }
  throw new AppError(404, "Setting not found");
}
export async function saveOperationalSetting(
  kind: string,
  input: unknown,
  actorId: string,
  database = db,
) {
  const value = validateOperationalSetting(kind, input);
  await database.transaction(async (tx) => {
    await tx
      .insert(platformSettings)
      .values({ key: `operations.${kind}`, value })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value, updatedAt: new Date() },
      });
    await tx.execute(
      sql`INSERT INTO wowshipping_operations_events(actor_id,resource,resource_id,action,details) VALUES(${actorId},'settings',${actorId},${kind},'{}'::jsonb)`,
    );
  });
  if (kind === "status_mapping")
    applyStatusOverrides(
      value as { providers: Record<string, Record<string, any>> },
    );
  return value;
}
const originalMaps = structuredClone(courierStatusMap);
function applyStatusOverrides(value: {
  providers: Record<string, Record<string, any>>;
}) {
  for (const provider of Object.keys(originalMaps))
    courierStatusMap[provider] = {
      ...originalMaps[provider],
      ...(value.providers[provider] ?? {}),
    };
}
export async function loadStatusOverrides() {
  applyStatusOverrides((await readOperationalSetting("status_mapping")) as any);
}
export async function packageDefaults(
  userId?: string,
  database = db,
): Promise<PackageDefault[]> {
  let value: any;
  if (userId)
    value = (
      await database.query.platformSettings.findFirst({
        where: eq(platformSettings.key, `seller.${userId}.dimensions`),
      })
    )?.value;
  value ??= await readOperationalSetting("dimensions", database);
  return (value.rows ?? [])
    .filter((r: PackageDefault) => r.isActive)
    .sort((a: PackageDefault, b: PackageDefault) => a.weight - b.weight);
}
export async function labelDefaults(database = db) {
  return (await readOperationalSetting("labels", database)) as Record<
    (typeof LABEL_FLAGS)[number],
    boolean
  >;
}
