import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { pickupAddresses, platformSettings, users, couriers } from "../db/schema.js";
import { sellerRateCardCouriers } from "./sellerRateCard.js";
import { assignedInternationalCarriers, sealInternational } from "./international.js";
import { validateInternationalOrder } from "./internationalValidation.js";
import { AppError } from "../utils/AppError.js";

export const INTERNATIONAL_BULK_LIMIT = 100;
export function normalizeInternationalBulkEnums(source: any) {
  const input = { ...source };
  const contents = String(input.shipmentType || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
  input.shipmentType = contents === "non document goods" || contents === "non document" ? "goods" : contents;
  if (!["documents", "goods"].includes(input.shipmentType))
    throw new AppError(400, "shipmentType: use documents or goods (Non-document goods in the form)");
  const purpose = String(input.preferences?.purpose || "").trim().toLowerCase();
  const acceptedPurpose: Record<string, string> = { gift: "Gift", sample: "Sample", commercial: "Commercial", "commercial sale": "Commercial", other: "Other", "other purpose": "Other" };
  if (!acceptedPurpose[purpose])
    throw new AppError(400, "purpose: use Gift, Sample, Commercial or Other");
  input.preferences = { ...input.preferences, purpose: acceptedPurpose[purpose] };
  const route = String(input.customsRoute || "").trim().toUpperCase();
  input.customsRoute = route === "OTHER" ? "Other" : route;
  if (!["CSB-III", "CSB-IV", "CSB-V", "Other"].includes(input.customsRoute))
    throw new AppError(400, "customsRoute: use CSB-III, CSB-IV, CSB-V or Other");
  return input;
}
export async function previewInternationalBulk(userId: string, rows: unknown, courierId: string) {
  if (!Array.isArray(rows) || !rows.length || rows.length > INTERNATIONAL_BULK_LIMIT)
    throw new AppError(400, `Upload between 1 and ${INTERNATIONAL_BULK_LIMIT} orders`);
  if (courierId && !/^[a-f0-9-]{36}$/i.test(courierId)) throw new AppError(400, "Select a courier service");
  const seller = await db.query.users.findFirst({ where: eq(users.id, userId) });
  const available = await sellerRateCardCouriers(userId, seller?.plan || "basic", []);
  if (courierId && !available.some(c => c.id === courierId && c.shippingType === "international"))
    throw new AppError(400, "Select an available international courier");
  const selected = courierId ? await db.query.couriers.findFirst({ where: eq(couriers.id, courierId) }) : null;
  const [assigned, pickups] = await Promise.all([
    assignedInternationalCarriers(userId),
    db.select({ id: pickupAddresses.id }).from(pickupAddresses)
      .where(and(eq(pickupAddresses.userId, userId), eq(pickupAddresses.isActive, true))),
  ]);
  const seen = new Set<string>();
  return rows.map((source, index) => {
    try {
      const input: any = normalizeInternationalBulkEnums({ ...(source as any), carrier: selected?.serviceProvider || "unassigned" });
      if (input.courierSettings && selected) input[selected.serviceProvider] = input.courierSettings;
      const data = validateInternationalOrder(input, false);
      if (data.carrier !== "unassigned" && !assigned.includes(data.carrier)) throw new AppError(403, "Courier is not assigned to this seller");
      if (!pickups.some(p => p.id === data.pickupAddressId)) throw new AppError(400, "Select your active pickup address");
      if (!data.orderId) throw new AppError(400, "Order reference is required for bulk import");
      if (seen.has(data.orderId)) throw new AppError(400, "Duplicate order reference in this file");
      seen.add(data.orderId);
      if (!data.name || !data.country || data.country === "IN" || !/^[A-Z]{2}$/.test(data.country))
        throw new AppError(400, "Enter recipient name and international country code");
      return { row: index + 2, data, error: null };
    } catch (error) {
      return { row: index + 2, data: null, error: (error instanceof AppError ? error.message : "Invalid order row").replace(/Shipmozo|M5C|SkyNet/gi, "courier") };
    }
  });
}

/** All selected rows are stored atomically; retries of the same batch return its original IDs. No courier purchase. */
export async function importInternationalBulk(userId: string, actorId: string, batchId: string, rows: unknown, courierId: string) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(batchId || ""))
    throw new AppError(400, "A valid import batch ID is required");
  const checked = await previewInternationalBulk(userId, rows, courierId);
  if (checked.some(r => r.error)) throw new AppError(400, "Fix the rejected rows or import only the valid rows");
  const fingerprint = createHash("sha256").update(JSON.stringify(checked.map(r => r.data))).digest("hex");
  const key = `international.bulk.${userId}.${batchId}`;
  return db.transaction(async tx => {
    await tx.insert(platformSettings).values({ key, value: { fingerprint } }).onConflictDoNothing();
    const journal = (await tx.execute(sql`SELECT value FROM platform_settings WHERE key=${key} FOR UPDATE`)).rows[0]?.value as any;
    if (journal.fingerprint !== fingerprint) throw new AppError(409, "This batch ID belongs to another upload; preview again");
    if (journal.orders) return { orders: journal.orders, replayed: true };
    const orders: Array<{ id: string; reference: string; orderId: string; status: string }> = [];
    for (const row of checked) {
      const id = randomUUID(), reference = `WOWI-${id.toUpperCase()}`;
      const data = row.data!;
      // Import idempotency is guaranteed by the batch journal, not by a paid booking.
      const encrypted = sealInternational(JSON.stringify(data), `${userId}:order:${id}`);
      await tx.execute(sql`INSERT INTO wowshipping_international_orders(id,user_id,reference,carrier,status,encrypted_data)
        VALUES(${id}::uuid,${userId}::uuid,${reference},${data.carrier},'draft',${encrypted})`);
      await tx.execute(sql`INSERT INTO wowshipping_international_audit(actor_id,seller_id,action,resource)
        VALUES(${actorId}::uuid,${userId}::uuid,'bulk-import-draft',${id})`);
      orders.push({ id, reference, orderId: data.orderId, status: "draft" });
    }
    await tx.update(platformSettings).set({ value: { fingerprint, orders }, updatedAt: new Date() }).where(eq(platformSettings.key, key));
    return { orders, replayed: false };
  });
}
