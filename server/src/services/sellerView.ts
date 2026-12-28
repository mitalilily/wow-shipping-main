import { createHash, randomBytes, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { and, eq, sql } from "drizzle-orm";
import type { Request, Response } from "express";
import { db } from "../config/db.js";
import { adminAuditLogs, platformSettings, users } from "../db/schema.js";
import { UserRole } from "../models/User.js";
import { AppError } from "../utils/AppError.js";

const TICKET_LIFETIME_MS = 60_000;
const SESSION_LIFETIME_MS = 30 * 60_000;
const ticketKey = (ticket: string) => `seller-view-ticket:${createHash("sha256").update(ticket).digest("hex")}`;
const sessionKey = (id: string) => `seller-view-session:${id}`;

export async function createSellerViewTicket(adminId: string, sellerId: string) {
  await db.execute(sql`DELETE FROM platform_settings WHERE key LIKE 'seller-view-%'
    AND (value->>'expiresAt') ~ '^[0-9]+$'
    AND (value->>'expiresAt')::bigint < ${Date.now()}`);
  const seller = await db.query.users.findFirst({ where: eq(users.id, sellerId) });
  if (!seller?.isActive || seller.role !== UserRole.USER || seller.parentUserId)
    throw new AppError(404, "Active seller not found");
  const ticket = randomBytes(32).toString("base64url");
  await db.insert(platformSettings).values({
    key: ticketKey(ticket),
    value: { adminId, sellerId, expiresAt: Date.now() + TICKET_LIFETIME_MS },
  });
  return ticket;
}

export async function redeemSellerViewTicket(ticket: unknown) {
  if (typeof ticket !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(ticket))
    throw new AppError(400, "Invalid seller view link");
  const key = ticketKey(ticket);
  const sessionId = randomUUID();
  const expiresAt = Date.now() + SESSION_LIFETIME_MS;
  const result = await db.transaction(async tx => {
    const [row] = (await tx.execute(sql`SELECT value FROM platform_settings WHERE key=${key} FOR UPDATE`)).rows;
    const value = row?.value as { adminId?: string; sellerId?: string; expiresAt?: number } | undefined;
    if (!value?.adminId || !value.sellerId || !value.expiresAt || value.expiresAt < Date.now())
      throw new AppError(401, "Seller view link expired or already used");
    const [admin, seller] = await Promise.all([
      tx.query.users.findFirst({ where: eq(users.id, value.adminId) }),
      tx.query.users.findFirst({ where: eq(users.id, value.sellerId) }),
    ]);
    if (!admin?.isActive || admin.role !== UserRole.SUPERADMIN || !seller?.isActive ||
        seller.role !== UserRole.USER || seller.parentUserId)
      throw new AppError(403, "Seller view is no longer available");
    await tx.delete(platformSettings).where(eq(platformSettings.key, key));
    await tx.insert(platformSettings).values({
      key: sessionKey(sessionId),
      value: { adminId: admin.id, sellerId: seller.id, expiresAt },
    });
    return { adminId: admin.id, sellerId: seller.id };
  });
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new AppError(500, "Authentication is not configured");
  const accessToken = jwt.sign({ userId: result.sellerId, role: UserRole.USER,
    actorId: result.adminId, sellerViewSessionId: sessionId }, secret, { expiresIn: "30m" });
  return { accessToken, expiresAt: new Date(expiresAt).toISOString() };
}

export async function validateSellerViewSession(input: {
  sellerViewSessionId?: string; userId: string; actorId?: string;
}) {
  const id = input.sellerViewSessionId;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id) || !input.actorId)
    throw new AppError(401, "Seller view has expired");
  const row = await db.query.platformSettings.findFirst({ where: eq(platformSettings.key, sessionKey(id)) });
  const value = row?.value as { adminId?: string; sellerId?: string; expiresAt?: number } | undefined;
  if (!value || value.adminId !== input.actorId || value.sellerId !== input.userId ||
      !value.expiresAt || value.expiresAt < Date.now())
    throw new AppError(401, "Seller view has expired");
  const [admin, seller] = await Promise.all([
    db.query.users.findFirst({ where: and(eq(users.id, input.actorId), eq(users.isActive, true)) }),
    db.query.users.findFirst({ where: and(eq(users.id, input.userId), eq(users.isActive, true)) }),
  ]);
  if (admin?.role !== UserRole.SUPERADMIN || seller?.role !== UserRole.USER || seller.parentUserId)
    throw new AppError(401, "Seller view is no longer available");
  return { admin, seller };
}

export async function endSellerViewSession(id: string) {
  await db.delete(platformSettings).where(eq(platformSettings.key, sessionKey(id)));
}

export function auditSellerViewRequest(req: Request, res: Response, admin: { id: string; name?: string | null }, sellerId: string) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
  const path = req.originalUrl.split("?")[0].slice(0, 300);
  res.once("finish", () => {
    void db.insert(adminAuditLogs).values({
      actorAdminId: admin.id,
      actorRole: UserRole.SUPERADMIN,
      actorName: admin.name || "Admin",
      action: `seller_view.${req.method.toLowerCase()}`,
      targetType: "User",
      targetId: sellerId,
      sellerId,
      metadata: { path, status: res.statusCode },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    }).catch(() => {});
  });
}
