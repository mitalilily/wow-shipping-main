import { readFile } from "node:fs/promises";
import { eq, isNull, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import {
  b2cZones,
  b2bZones,
  courierBrands,
  couriers,
  serviceProviders,
  locations,
  users,
  wallets,
  platformSettings,
} from "../db/schema.js";
import { serviceProviders as providerTemplates } from "../seeds/serviceProviders.js";
import { courierDefs } from "../seeds/couriers.js";
import { BRAND_SEEDS, matchBrandSlug } from "../seeds/courierBrands.js";
import { zones } from "../seeds/b2cZones.js";

const KEY = "reference-data.shipping-v1";
export type PincodeSeed = {
  pincode: string;
  city: string;
  state: string;
  tags: string[];
};
export async function seedReferenceData(
  database = db,
  suppliedRecords?: PincodeSeed[],
) {
  // Importing seed definitions never invokes their destructive legacy CLI routines.
  // This seed only inserts missing configuration and fills unmapped brand IDs.
  return database.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${KEY},0))`,
    );
    const done = await tx.query.platformSettings.findFirst({
      where: eq(platformSettings.key, KEY),
    });
    if (done)
      return { applied: false, ...(done.value as Record<string, unknown>) };
    const records =
      suppliedRecords ??
      (
        JSON.parse(
          await readFile(
            new URL("../assets/reference/pincodes.json", import.meta.url),
            "utf8",
          ),
        ) as { records: PincodeSeed[] }
      ).records;
    if (
      records.some(
        (row) => !/^\d{6}$/.test(row.pincode) || !row.city || !row.state,
      )
    )
      throw new Error("Invalid reference pincode record");
    const inserted: Record<string, number> = {
      providers: 0,
      couriers: 0,
      brands: 0,
      b2cZones: 0,
      b2bZones: 0,
      pincodes: 0,
      wallets: 0,
      brandMappings: 0,
    };
    const existingProviders = await tx
      .select({ slug: serviceProviders.slug })
      .from(serviceProviders);
    for (const template of providerTemplates) {
      if (
        existingProviders.some((row) => row.slug === template.serviceProvider)
      )
        continue;
      await tx
        .insert(serviceProviders)
        .values({
          slug: template.serviceProvider,
          name: template.displayName,
          isActive: false,
          credentials: {
            ...template.credentials,
            _meta: {
              displayName: template.displayName,
              description: template.description,
              logoUrl: template.logoUrl,
              status: "inactive",
            },
          },
        });
      inserted.providers++;
    }
    const existingCouriers = await tx
      .select({ name: couriers.name, provider: couriers.serviceProvider })
      .from(couriers);
    for (const definition of courierDefs) {
      if (
        existingCouriers.some(
          (row) =>
            row.name === definition.name &&
            row.provider === definition.serviceProvider,
        )
      )
        continue;
      await tx.insert(couriers).values(definition);
      inserted.couriers++;
    }
    for (const brand of BRAND_SEEDS)
      inserted.brands += (
        await tx
          .insert(courierBrands)
          .values({
            slug: brand.slug,
            name: brand.name,
            logoUrl: brand.logoUrl,
          })
          .onConflictDoNothing({ target: courierBrands.slug })
          .returning({ id: courierBrands.id })
      ).length;
    const brands = await tx
      .select({ id: courierBrands.id, slug: courierBrands.slug })
      .from(courierBrands);
    for (const courier of await tx
      .select({ id: couriers.id, name: couriers.name })
      .from(couriers)
      .where(isNull(couriers.brandId))) {
      const brand = brands.find((b) => b.slug === matchBrandSlug(courier.name));
      if (brand) {
        await tx
          .update(couriers)
          .set({ brandId: brand.id })
          .where(eq(couriers.id, courier.id));
        inserted.brandMappings++;
      }
    }
    for (const zone of zones)
      inserted.b2cZones += (
        await tx
          .insert(b2cZones)
          .values(zone)
          .onConflictDoNothing({ target: b2cZones.code })
          .returning({ id: b2cZones.id })
      ).length;
    for (const zone of [
      { code: "A", name: "Zone A — Metro" },
      { code: "B", name: "Zone B — Tier 1" },
      { code: "C", name: "Zone C — Tier 2" },
      { code: "D", name: "Zone D — Tier 3 / Semi-Urban" },
      { code: "E", name: "Zone E — Remote / Special" },
    ])
      inserted.b2bZones += (
        await tx
          .insert(b2bZones)
          .values(zone)
          .onConflictDoNothing({ target: b2bZones.code })
          .returning({ id: b2bZones.id })
      ).length;
    for (let offset = 0; offset < records.length; offset += 1000)
      inserted.pincodes += (
        await tx
          .insert(locations)
          .values(
            records
              .slice(offset, offset + 1000)
              .map((row) => ({ ...row, isActive: true })),
          )
          .onConflictDoNothing({ target: locations.pincode })
          .returning({ id: locations.id })
      ).length;
    const existingWallets = new Set(
      (await tx.select({ userId: wallets.userId }).from(wallets)).map(
        (row) => row.userId,
      ),
    );
    const sellers = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, "user"));
    for (const seller of sellers)
      if (!existingWallets.has(seller.id)) {
        await tx
          .insert(wallets)
          .values({ userId: seller.id, balance: "0", currency: "INR" })
          .onConflictDoNothing({ target: wallets.userId });
        inserted.wallets++;
      }
    const result = {
      completedAt: new Date().toISOString(),
      datasetPincodes: records.length,
      inserted,
    };
    await tx.insert(platformSettings).values({ key: KEY, value: result });
    return { applied: true, ...result };
  });
}
