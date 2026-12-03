import { and, eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { pickupAddresses } from "../db/schema.js";
import { AppError } from "../utils/AppError.js";
import { getDemoWorkspace, mutateDemoWorkspace } from "./demoWorkspace.js";
const text = (v: unknown) =>
  String(v ?? "")
    .trim()
    .slice(0, 500);
export async function samplePickupForOrder(userId: string, id?: string) {
  const addresses = await db
    .select()
    .from(pickupAddresses)
    .where(
      and(
        eq(pickupAddresses.userId, userId),
        eq(pickupAddresses.isActive, true),
      ),
    );
  const selected = id
    ? addresses.find((row) => row.id === id)
    : addresses.find((row) => row.isPrimary) || addresses[0];
  if (!selected)
    throw new AppError(
      400,
      "Select an active pickup address from this demo workspace",
    );
  return selected;
}
function fields(data: any) {
  if (
    !text(data.nickname) ||
    !text(data.contactName) ||
    !text(data.addressLine1) ||
    !text(data.city) ||
    !text(data.state) ||
    !/^\d{6}$/.test(data.pincode) ||
    !/^\d{10}$/.test(data.phone)
  )
    throw new AppError(
      400,
      "Complete the sample address, contact details and six-digit pincode",
    );
  return {
    nickname: text(data.nickname),
    contactName: text(data.contactName),
    phone: text(data.phone),
    email: text(data.email),
    role: "warehouse_manager",
    addressLine1: text(data.addressLine1),
    addressLine2: text(data.addressLine2),
    landmark: text(data.landmark),
    city: text(data.city),
    state: text(data.state),
    pincode: text(data.pincode),
    country: "India",
    gstNumber: text(data.gstNumber),
    addressType: "pickup",
    isSameAsRto: data.isSameAsRto !== false,
    rtoAddress: data.isSameAsRto === false ? data.rtoAddress : null,
  };
}
export async function dispatchDemoPickupAddresses(
  req: any,
  res: any,
  userId: string,
): Promise<boolean> {
  const match = req.path.match(
    /^\/pickup-addresses(?:\/([a-f\d-]{36})(?:\/(primary|active))?)?$/i,
  );
  if (!match && req.path !== "/pickup-addresses/bulk") return false;
  const id = match?.[1],
    action = match?.[2],
    own = and(
      eq(pickupAddresses.userId, userId),
      id ? eq(pickupAddresses.id, id) : undefined,
    );
  const metadata = async (address: any, data: any) => {
    await mutateDemoWorkspace(userId, (s) => {
      s.settings ||= {};
      s.settings["pickup-metadata"] ||= {};
      s.settings["pickup-metadata"][address.id] = {
        openingTime: /^\d{2}:\d{2}$/.test(data.openingTime)
          ? data.openingTime
          : "09:00",
        closingTime: /^\d{2}:\d{2}$/.test(data.closingTime)
          ? data.closingTime
          : "18:00",
        addressTag: ["Home", "Work", "Warehouse", "Other"].includes(
          data.addressTag,
        )
          ? data.addressTag
          : "Home",
      };
    });
  };
  if (req.method === "GET") {
    const addresses = await db
      .select()
      .from(pickupAddresses)
      .where(own)
      .orderBy(pickupAddresses.createdAt);
    if (id && !addresses.length)
      throw new AppError(404, "Sample pickup address not found");
    const saved =
      (await getDemoWorkspace(userId)).settings?.["pickup-metadata"] || {};
    const decorated = addresses.map((address) => ({
      ...address,
      ...saved[address.id],
    }));
    res.json(id ? { address: decorated[0] } : { addresses: decorated });
    return true;
  }
  if (req.method === "POST" && !id) {
    const bulk = req.path.endsWith("/bulk"),
      inputs = bulk ? req.body.addresses : [req.body];
    if (!Array.isArray(inputs) || !inputs.length || inputs.length > 25)
      throw new AppError(400, "Choose between 1 and 25 sample addresses");
    const validated = inputs.map(fields);
    const addresses = await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`demo-pickup:${userId}`},0))`,
      );
      const existing = await tx
        .select({ id: pickupAddresses.id })
        .from(pickupAddresses)
        .where(eq(pickupAddresses.userId, userId));
      if (existing.length + validated.length > 25)
        throw new AppError(400, "The demo supports up to 25 pickup addresses");
      return tx
        .insert(pickupAddresses)
        .values(
          validated.map((v, i) => ({
            ...v,
            userId,
            isPrimary: !existing.length && i === 0,
          })),
        )
        .returning();
    });
    for (let i = 0; i < addresses.length; i++)
      await metadata(addresses[i], inputs[i]);
    res.json(
      bulk
        ? {
            message: "Sample addresses imported",
            created: addresses.length,
            addresses,
          }
        : { message: "Sample pickup address saved", address: addresses[0] },
    );
    return true;
  }
  if (!id) throw new AppError(405, "Unsupported sample address action");
  const [existing] = await db.select().from(pickupAddresses).where(own);
  if (!existing) throw new AppError(404, "Sample pickup address not found");
  if (req.method === "PUT") {
    const [address] = await db
      .update(pickupAddresses)
      .set({ ...fields({ ...existing, ...req.body }), updatedAt: new Date() })
      .where(own)
      .returning();
    await metadata(address, req.body);
    res.json({ message: "Sample pickup address updated", address });
    return true;
  }
  if (req.method === "PATCH" && action === "primary") {
    const address = await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`demo-pickup:${userId}`},0))`,
      );
      await tx
        .update(pickupAddresses)
        .set({ isPrimary: false })
        .where(eq(pickupAddresses.userId, userId));
      const [updated] = await tx
        .update(pickupAddresses)
        .set({ isPrimary: true, isActive: true, updatedAt: new Date() })
        .where(own)
        .returning();
      return updated;
    });
    res.json({ message: "Primary sample address updated", address });
    return true;
  }
  if (req.method === "PATCH" && action === "active") {
    if (existing.isPrimary)
      throw new AppError(409, "The primary pickup address must stay active");
    const [address] = await db
      .update(pickupAddresses)
      .set({ isActive: req.body.isActive === true, updatedAt: new Date() })
      .where(own)
      .returning();
    res.json({ message: "Sample address status updated", address });
    return true;
  }
  if (req.method === "DELETE") {
    if (existing.isPrimary)
      throw new AppError(
        409,
        "Choose another primary address before removing this one",
      );
    await db.delete(pickupAddresses).where(own);
    res.json({ message: "Sample pickup address removed" });
    return true;
  }
  throw new AppError(405, "Unsupported sample address action");
}
