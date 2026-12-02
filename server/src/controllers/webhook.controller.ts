import crypto from "crypto";
import type { Request, Response } from "express";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { webhookDeliveries, webhooks } from "../db/schema.js";
import {
  WEBHOOK_EVENT_CATALOG,
  WEBHOOK_EVENTS,
  replayWebhookDelivery,
  sendTestWebhook,
  type WebhookEventType,
} from "../services/webhook.js";
import { validateWebhookEndpoint } from "../utils/webhookEndpoint.js";

const MAX_ENDPOINTS = 5;

function maskSecret(secret: string | null): string | null {
  if (!secret) return null;
  return `whsec_${"•".repeat(8)}${secret.slice(-4)}`;
}

function publicWebhook(endpoint: typeof webhooks.$inferSelect, revealSecret = false) {
  return { ...endpoint, events: WEBHOOK_EVENTS, secret: revealSecret ? endpoint.secret : maskSecret(endpoint.secret) };
}

function pagination(req: Request) {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  return { page, limit, offset: (page - 1) * limit };
}

export async function handleListWebhookEvents(_req: Request, res: Response) {
  res.json({ success: true, apiVersion: "v1", events: WEBHOOK_EVENT_CATALOG });
}

export async function handleListWebhooks(req: Request, res: Response) {
  const list = await db.select().from(webhooks).where(eq(webhooks.userId, req.userId!)).orderBy(desc(webhooks.createdAt));
  res.json({ success: true, webhooks: list.map((item) => publicWebhook(item)) });
}

export async function handleGetWebhook(req: Request, res: Response) {
  const endpoint = await db.query.webhooks.findFirst({ where: and(eq(webhooks.id, req.params.id), eq(webhooks.userId, req.userId!)) });
  if (!endpoint) return void res.status(404).json({ success: false, error: "Webhook not found" });
  res.json({ success: true, webhook: publicWebhook(endpoint) });
}

export async function handleCreateWebhook(req: Request, res: Response) {
  const url = await validateWebhookEndpoint(req.body?.url);
  if (!url) return void res.status(400).json({ success: false, error: "A publicly reachable HTTPS endpoint URL is required" });
  const description = typeof req.body?.description === "string" ? req.body.description.trim() || null : null;

  try {
    const endpoint = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${req.userId!}))`);
      const [total] = await tx.select({ value: count() }).from(webhooks).where(eq(webhooks.userId, req.userId!));
      if (Number(total?.value ?? 0) >= MAX_ENDPOINTS) return null;
      const [created] = await tx.insert(webhooks).values({
        userId: req.userId!, url, description, events: WEBHOOK_EVENTS,
        secret: `whsec_${crypto.randomBytes(32).toString("hex")}`,
      }).returning();
      return created;
    });
    if (!endpoint) return void res.status(409).json({ success: false, error: `You can register up to ${MAX_ENDPOINTS} webhook endpoints` });
    res.status(201).json({ success: true, webhook: publicWebhook(endpoint, true) });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      return void res.status(409).json({ success: false, error: "An endpoint with this URL is already registered" });
    }
    throw error;
  }
}

export async function handleUpdateWebhook(req: Request, res: Response) {
  const existing = await db.query.webhooks.findFirst({ where: and(eq(webhooks.id, req.params.id), eq(webhooks.userId, req.userId!)) });
  if (!existing) return void res.status(404).json({ success: false, error: "Webhook not found" });
  const patch: Partial<typeof webhooks.$inferInsert> = { updatedAt: new Date() };
  if (req.body?.url !== undefined) {
    const url = await validateWebhookEndpoint(req.body.url);
    if (!url) return void res.status(400).json({ success: false, error: "A publicly reachable HTTPS endpoint URL is required" });
    patch.url = url;
  }
  if (req.body?.description !== undefined) patch.description = String(req.body.description ?? "").trim() || null;
  if (req.body?.isActive !== undefined) patch.isActive = req.body.isActive;
  patch.events = WEBHOOK_EVENTS;
  try {
    const [endpoint] = await db.update(webhooks).set(patch).where(and(eq(webhooks.id, req.params.id), eq(webhooks.userId, req.userId!))).returning();
    res.json({ success: true, webhook: publicWebhook(endpoint) });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") return void res.status(409).json({ success: false, error: "An endpoint with this URL is already registered" });
    throw error;
  }
}

export async function handleDeleteWebhook(req: Request, res: Response) {
  const removed = await db.delete(webhooks).where(and(eq(webhooks.id, req.params.id), eq(webhooks.userId, req.userId!))).returning({ id: webhooks.id });
  if (!removed.length) return void res.status(404).json({ success: false, error: "Webhook not found" });
  res.json({ success: true });
}

export async function handleRotateWebhookSecret(req: Request, res: Response) {
  const [endpoint] = await db.update(webhooks).set({
    secret: `whsec_${crypto.randomBytes(32).toString("hex")}`,
    updatedAt: new Date(),
  }).where(and(eq(webhooks.id, req.params.id), eq(webhooks.userId, req.userId!))).returning();
  if (!endpoint) return void res.status(404).json({ success: false, error: "Webhook not found" });
  res.json({ success: true, webhook: publicWebhook(endpoint, true) });
}

export async function handleTestWebhook(req: Request, res: Response) {
  const endpoint = await db.query.webhooks.findFirst({ where: and(eq(webhooks.id, req.params.id), eq(webhooks.userId, req.userId!)) });
  if (!endpoint) return void res.status(404).json({ success: false, error: "Webhook not found" });
  const requested = req.body?.event ?? "webhook.ping";
  if (requested !== "webhook.ping" && !WEBHOOK_EVENTS.includes(requested)) {
    return void res.status(400).json({ success: false, error: "Invalid webhook event" });
  }
  const delivery = await sendTestWebhook(endpoint, requested as WebhookEventType | "webhook.ping");
  res.json({ success: true, delivered: delivery?.status === "success", delivery });
}

async function listDeliveries(req: Request, res: Response, webhookId?: string) {
  const { page, limit, offset } = pagination(req);
  const conditions = [eq(webhookDeliveries.userId, req.userId!)];
  if (webhookId) conditions.push(eq(webhookDeliveries.webhookId, webhookId));
  if (typeof req.query.status === "string" && ["pending", "retrying", "success", "failed"].includes(req.query.status)) {
    conditions.push(eq(webhookDeliveries.status, req.query.status));
  }
  if (typeof req.query.event === "string" && req.query.event) conditions.push(eq(webhookDeliveries.event, req.query.event));
  const where = and(...conditions);
  const [totalRows, rows] = await Promise.all([
    db.select({ value: count() }).from(webhookDeliveries).where(where),
    db.select().from(webhookDeliveries).where(where).orderBy(desc(webhookDeliveries.createdAt)).offset(offset).limit(limit),
  ]);
  const total = Number(totalRows[0]?.value ?? 0);
  res.json({ success: true, deliveries: rows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
}

export async function handleListAllDeliveries(req: Request, res: Response) {
  await listDeliveries(req, res);
}

export async function handleListDeliveries(req: Request, res: Response) {
  const endpoint = await db.query.webhooks.findFirst({ where: and(eq(webhooks.id, req.params.id), eq(webhooks.userId, req.userId!)) });
  if (!endpoint) return void res.status(404).json({ success: false, error: "Webhook not found" });
  await listDeliveries(req, res, endpoint.id);
}

export async function handleReplayDelivery(req: Request, res: Response) {
  const queued = await replayWebhookDelivery(req.params.deliveryId, req.userId!);
  if (!queued) return void res.status(404).json({ success: false, error: "Delivery not found" });
  res.status(202).json({ success: true, message: "Redelivery queued - it will be attempted immediately" });
}
