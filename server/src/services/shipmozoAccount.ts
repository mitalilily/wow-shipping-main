import { shipmozoDomesticType } from "../utils/shipmozoDomesticClass.js";
import { eq, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { db } from "../config/db.js";
import { serviceProviders, platformSettings, couriers } from "../db/schema.js";
import { sealInternational, openInternational } from "./international.js";
import {
  ShipmozoClient,
  shipmozoArray,
  type ShipmozoKeys,
} from "./shipmozo.js";
import { AppError } from "../utils/AppError.js";

const CONFIG = "courier.shipmozo.account.v1";
export type ShipmozoAccount = ShipmozoKeys & {
  enabled: boolean;
  accountId: string;
};
export async function shipmozoConfig(): Promise<ShipmozoAccount | null> {
  const row = await db.query.platformSettings.findFirst({
    where: eq(platformSettings.key, CONFIG),
  });
  return row
    ? JSON.parse(openInternational((row.value as any).encrypted, CONFIG))
    : null;
}
export async function saveShipmozoConfig(input: any) {
  if (
    !input ||
    typeof input !== "object" ||
    ["publicKey", "privateKey"].some(
      (key) => input[key] !== undefined && typeof input[key] !== "string",
    )
  )
    throw new AppError(400, "Enter valid public and private API keys");
  if (!!input.publicKey?.trim() !== !!input.privateKey?.trim())
    throw new AppError(
      400,
      "Enter both API keys together, or leave both blank to keep the saved pair",
    );
  const old = await shipmozoConfig();
  const data: ShipmozoAccount = {
    publicKey: input.publicKey?.trim() || old?.publicKey || "",
    privateKey: input.privateKey?.trim() || old?.privateKey || "",
    enabled: input.enabled === true,
    accountId: old?.accountId || "",
  };
  for (const value of [data.publicKey, data.privateKey])
    if (!/^[A-Za-z0-9_-]{8,200}$/.test(value))
      throw new AppError(400, "Both Shipmozo API keys are required");
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${CONFIG},0))`,
    );
    const previous = await tx.query.serviceProviders.findFirst({
      where: eq(serviceProviders.slug, "shipmozo"),
    });
    const marker = {
      fields: [],
      description: "API keys are managed in the Shipmozo credential card",
      values: { configured: "true" },
    };
    if (previous) {
      data.accountId = previous.id;
      await tx
        .update(serviceProviders)
        .set({
          isActive: data.enabled,
          pollTracking: true,
          credentials: { b2c: marker, b2b: { ...marker, sameAsB2c: true } },
          updatedAt: new Date(),
        })
        .where(eq(serviceProviders.id, previous.id));
    } else {
      const [account] = await tx
        .insert(serviceProviders)
        .values({
          slug: "shipmozo",
          name: "Shipmozo",
          isActive: data.enabled,
          pollTracking: true,
          credentials: { b2c: marker, b2b: { ...marker, sameAsB2c: true } },
        })
        .returning();
      data.accountId = account.id;
    }
    const value = {
      encrypted: sealInternational(JSON.stringify(data), CONFIG),
    };
    await tx
      .insert(platformSettings)
      .values({ key: CONFIG, value })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value, updatedAt: new Date() },
      });
  });
}
export async function shipmozoAccount() {
  const account = await shipmozoConfig();
  if (!account || !account.enabled)
    throw new AppError(
      503,
      "An administrator must configure and enable Shipmozo first",
    );
  const provider = await db.query.serviceProviders.findFirst({
    where: eq(serviceProviders.id, account.accountId),
  });
  if (!provider?.isActive)
    throw new AppError(503, "Shipmozo provider is inactive");
  return { account, client: new ShipmozoClient(account) };
}
export async function shipmozoConfigured() {
  try {
    await shipmozoAccount();
    return true;
  } catch {
    return false;
  }
}
export const shipmozoFingerprint = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export async function shipmozoWarehouse(
  client: ShipmozoClient,
  accountId: string,
  pickup: any,
) {
  // Never reuse a default warehouse belonging to a different WOW seller.
  const fingerprint = shipmozoFingerprint(pickup);
  const key = `shipmozo.warehouse.${accountId}.${fingerprint}`;
  const saved = await db.query.platformSettings.findFirst({
    where: eq(platformSettings.key, key),
  });
  if ((saved?.value as any)?.id) return String((saved!.value as any).id);
  const data = await client.call("createWarehouse", {
    address_title: `WOW${fingerprint.slice(0, 24)}`,
    name: pickup.contactName,
    phone: pickup.phone.replace(/\D/g, "").slice(-10),
    ...(pickup.email ? { email: pickup.email } : {}),
    address_line_one: pickup.addressLine1,
    ...(pickup.addressLine2 ? { address_line_two: pickup.addressLine2 } : {}),
    pin_code: pickup.pincode,
  });
  if (!data?.warehouse_id)
    throw new AppError(502, "Warehouse confirmation is missing");
  const value = { id: String(data.warehouse_id) };
  await db
    .insert(platformSettings)
    .values({ key, value })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: { value, updatedAt: new Date() },
    });
  return value.id;
}
export async function importShipmozoCouriers(
  rates: any[],
  businessType: "b2c" | "b2b" | "international",
  accountId: string,
) {
  let count = 0;
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${"shipmozo.catalog." + accountId},0))`,
    );
    for (const rate of rates) {
      if (!rate?.id || typeof rate.name !== "string" || !rate.name.trim())
        continue;
      const resolvedType = businessType === "international" ? businessType : shipmozoDomesticType(rate.name);
      const existing = (
        await tx.execute(
          sql`SELECT id,business_type FROM couriers WHERE service_provider='shipmozo' AND meta_data->>'serviceProviderId'=${accountId} AND meta_data->>'courierId'=${String(rate.id)} LIMIT 1`,
        )
      ).rows[0] as any;
      const metaData = {
        serviceProviderId: accountId,
        courierId: String(rate.id),
        pickupsAutomaticallyScheduled: rate.pickups_automatically_scheduled,
      };
      if (existing)
        await tx
          .update(couriers)
          .set({
            name: rate.name,
            businessType: [
              ...new Set([...(existing.business_type || []).filter((t: string) => resolvedType === "international" || !["b2b", "b2c"].includes(t)), resolvedType]),
            ],
            metaData: sql`coalesce(${couriers.metaData},'{}'::jsonb)||${JSON.stringify(metaData)}::jsonb`,
            updatedAt: new Date(),
          })
          .where(eq(couriers.id, existing.id));
      else
        await tx.insert(couriers).values({
          name: rate.name,
          serviceProvider: "shipmozo",
          businessType: [resolvedType],
          isEnabled: true,
          metaData,
        });
      count++;
    }
  });
  return count;
}
