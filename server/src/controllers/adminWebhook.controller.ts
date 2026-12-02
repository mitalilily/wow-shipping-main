import type { Request, Response } from "express";
import { and, count, countDistinct, desc, eq, gte, ilike, or, sql, type SQL } from "drizzle-orm";
import { db } from "../config/db.js";
import { users, webhookDeliveries, webhooks } from "../db/schema.js";
import { replayWebhookDelivery, WEBHOOK_EVENT_CATALOG } from "../services/webhook.js";

function pageParams(req: Request) {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  return { page, limit, offset: (page - 1) * limit };
}

function statusCounts(rows: Array<{ status: string; value: number | string }>) {
  const result = { delivered: 0, failed: 0, pending: 0, retrying: 0 };
  for (const row of rows) {
    const value = Number(row.value);
    if (row.status === "success") result.delivered += value;
    else if (row.status === "failed") result.failed += value;
    else if (row.status === "retrying" || row.status === "delivering") result.retrying += value;
    else result.pending += value;
  }
  return result;
}

export async function handleAdminWebhookEvents(_req: Request, res: Response) {
  res.json({ success: true, apiVersion: "v1", events: WEBHOOK_EVENT_CATALOG });
}

export async function handleAdminWebhookDeliveries(req: Request, res: Response) {
  const { page, limit, offset } = pageParams(req);
  const conditions: SQL<unknown>[] = [];
  const status = String(req.query.status ?? "");
  if (status) conditions.push(eq(webhookDeliveries.status, status === "delivered" ? "success" : status));
  if (req.query.sellerId) conditions.push(eq(webhookDeliveries.userId, String(req.query.sellerId)));
  if (req.query.event) conditions.push(eq(webhookDeliveries.event, String(req.query.event)));
  const search = String(req.query.search ?? "").trim();
  if (search) {
    const needle = `%${search}%`;
    conditions.push(or(
      ilike(webhookDeliveries.url, needle),
      ilike(webhookDeliveries.event, needle),
      ilike(webhookDeliveries.error, needle),
      ilike(users.businessName, needle),
      ilike(users.name, needle),
      ilike(users.email, needle),
      sql`${webhookDeliveries.payload}->>'id' ILIKE ${needle}`,
      sql`${webhookDeliveries.payload}->'data'->>'order_id' ILIKE ${needle}`,
      sql`${webhookDeliveries.payload}->'data'->>'awb' ILIKE ${needle}`,
    )!);
  }
  const where = conditions.length ? and(...conditions) : undefined;

  const [totalRows, rows, grouped] = await Promise.all([
    db.select({ value: count() }).from(webhookDeliveries).leftJoin(users, eq(users.id, webhookDeliveries.userId)).where(where),
    db.select({
      id: webhookDeliveries.id,
      webhookId: webhookDeliveries.webhookId,
      event: webhookDeliveries.event,
      payload: webhookDeliveries.payload,
      url: webhookDeliveries.url,
      status: webhookDeliveries.status,
      attempts: webhookDeliveries.attempts,
      responseStatus: webhookDeliveries.responseStatus,
      responseBody: webhookDeliveries.responseBody,
      replayCount: webhookDeliveries.replayCount,
      attemptHistory: webhookDeliveries.attemptHistory,
      error: webhookDeliveries.error,
      nextRetryAt: webhookDeliveries.nextRetryAt,
      createdAt: webhookDeliveries.createdAt,
      updatedAt: webhookDeliveries.updatedAt,
      eventId: sql<string | null>`${webhookDeliveries.payload}->>'id'`,
      orderId: sql<string | null>`${webhookDeliveries.payload}->'data'->>'order_id'`,
      awb: sql<string | null>`${webhookDeliveries.payload}->'data'->>'awb'`,
      sellerId: users.id,
      sellerName: sql<string>`coalesce(${users.businessName}, ${users.name}, ${users.email}, 'Unknown seller')`,
      sellerEmail: users.email,
    }).from(webhookDeliveries).leftJoin(users, eq(users.id, webhookDeliveries.userId))
      .where(where).orderBy(desc(webhookDeliveries.createdAt)).offset(offset).limit(limit),
    db.select({ status: webhookDeliveries.status, value: count() }).from(webhookDeliveries)
      .leftJoin(users, eq(users.id, webhookDeliveries.userId)).where(where).groupBy(webhookDeliveries.status),
  ]);
  const total = Number(totalRows[0]?.value ?? 0);
  res.json({ success: true, deliveries: rows, stats: statusCounts(grouped), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
}

export async function handleAdminWebhookEndpoints(req: Request, res: Response) {
  const { page, limit, offset } = pageParams(req);
  const conditions: SQL<unknown>[] = [];
  if (req.query.sellerId) conditions.push(eq(webhooks.userId, String(req.query.sellerId)));
  if (req.query.state === "active") conditions.push(eq(webhooks.isActive, true));
  if (req.query.state === "paused") conditions.push(eq(webhooks.isActive, false));
  const search = String(req.query.search ?? "").trim();
  if (search) {
    const needle = `%${search}%`;
    conditions.push(or(ilike(webhooks.url, needle), ilike(webhooks.description, needle), ilike(users.businessName, needle), ilike(users.name, needle), ilike(users.email, needle))!);
  }
  const where = conditions.length ? and(...conditions) : undefined;
  const since = new Date(Date.now() - 24 * 60 * 60_000);
  const [totals, rows] = await Promise.all([
    db.select({ value: count() }).from(webhooks).leftJoin(users, eq(users.id, webhooks.userId)).where(where),
    db.select({
      id: webhooks.id, userId: webhooks.userId, url: webhooks.url, description: webhooks.description,
      isActive: webhooks.isActive, createdAt: webhooks.createdAt, updatedAt: webhooks.updatedAt,
      sellerName: sql<string>`coalesce(${users.businessName}, ${users.name}, ${users.email}, 'Unknown seller')`, sellerEmail: users.email,
      sent24h: sql<number>`(select count(*)::int from webhook_deliveries wd where wd.webhook_id = ${webhooks.id} and wd.created_at >= ${since})`,
      lastResultAt: sql<Date | null>`(select max(wd.updated_at) from webhook_deliveries wd where wd.webhook_id = ${webhooks.id})`,
    }).from(webhooks).leftJoin(users, eq(users.id, webhooks.userId)).where(where).orderBy(desc(webhooks.createdAt)).offset(offset).limit(limit),
  ]);
  const total = Number(totals[0]?.value ?? 0);
  res.json({ success: true, endpoints: rows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
}

export async function handleAdminWebhookHealth(req: Request, res: Response) {
  const hours = Math.min(168, Math.max(1, Number(req.query.hours) || 24));
  const since = new Date(Date.now() - hours * 60 * 60_000);
  const [groups, endpointGroups, failingCountRows, topErrors, failingEndpoints] = await Promise.all([
    db.select({ status: webhookDeliveries.status, value: count() }).from(webhookDeliveries).where(gte(webhookDeliveries.createdAt, since)).groupBy(webhookDeliveries.status),
    db.select({ isActive: webhooks.isActive, value: count() }).from(webhooks).groupBy(webhooks.isActive),
    db.select({ value: countDistinct(webhookDeliveries.webhookId) }).from(webhookDeliveries)
      .where(and(gte(webhookDeliveries.createdAt, since), eq(webhookDeliveries.status, "failed"))),
    db.select({ error: webhookDeliveries.error, count: count() }).from(webhookDeliveries)
      .where(and(gte(webhookDeliveries.createdAt, since), eq(webhookDeliveries.status, "failed")))
      .groupBy(webhookDeliveries.error).orderBy(desc(count())).limit(10),
    db.select({
      webhookId: webhooks.id,
      url: webhooks.url,
      sellerId: users.id,
      sellerName: sql<string>`coalesce(${users.businessName}, ${users.name}, ${users.email}, 'Unknown seller')`,
      failures: count(),
      lastFailureAt: sql<Date>`max(${webhookDeliveries.updatedAt})`,
    }).from(webhookDeliveries)
      .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
      .leftJoin(users, eq(users.id, webhooks.userId))
      .where(and(gte(webhookDeliveries.createdAt, since), eq(webhookDeliveries.status, "failed")))
      .groupBy(webhooks.id, webhooks.url, users.id, users.businessName, users.name, users.email)
      .orderBy(desc(count())).limit(10),
  ]);
  const stats = statusCounts(groups);
  const total = stats.delivered + stats.failed + stats.pending + stats.retrying;
  const settled = stats.delivered + stats.failed;
  const active = Number(endpointGroups.find((r) => r.isActive)?.value ?? 0);
  const paused = Number(endpointGroups.find((r) => !r.isActive)?.value ?? 0);
  res.json({
    success: true,
    windowHours: hours,
    totals: { total, delivered: stats.delivered, failed: stats.failed, pending: stats.pending + stats.retrying, successRate: settled ? Number(((stats.delivered / settled) * 100).toFixed(1)) : 100 },
    endpoints: { total: active + paused, active, paused, failing: Number(failingCountRows[0]?.value ?? 0) },
    topErrors: topErrors.map((row) => ({ error: row.error || "Unknown delivery error", count: Number(row.count) })),
    failingEndpoints: failingEndpoints.map((row) => ({ ...row, failures: Number(row.failures) })),
  });
}

export async function handleAdminToggleWebhook(req: Request, res: Response) {
  const [endpoint] = await db.update(webhooks).set({ isActive: req.body.isActive, updatedAt: new Date() }).where(eq(webhooks.id, req.params.id)).returning();
  if (!endpoint) return void res.status(404).json({ success: false, error: "Webhook not found" });
  res.json({ success: true, endpoint: { ...endpoint, secret: undefined } });
}

export async function handleAdminReplayWebhook(req: Request, res: Response) {
  if (!(await replayWebhookDelivery(req.params.deliveryId))) return void res.status(404).json({ success: false, error: "Delivery not found" });
  res.status(202).json({ success: true, message: "Redelivery queued" });
}
