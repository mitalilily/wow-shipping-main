import { and, eq, inArray } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, trackingEvents } from "../db/schema.js";
import { trackingEventOrder } from "../db/trackingEventOrder.js";
import { resolveOrderStatus } from "../config/courierStatusMap.js";
import { courierExceptionFor, isCourierException } from "../utils/courierException.js";

type TrackingEventRow = typeof trackingEvents.$inferSelect;
type TrackingEventLike = Pick<TrackingEventRow, "eventTimestamp" | "createdAt">;

function eventTime(row: TrackingEventLike): number {
  return (row.eventTimestamp ?? row.createdAt)?.getTime?.() ?? 0;
}

function compareEventTimeDesc(a: TrackingEventLike, b: TrackingEventLike): number {
  const eventDiff = eventTime(b) - eventTime(a);
  if (eventDiff !== 0) return eventDiff;
  return (b.createdAt?.getTime?.() ?? 0) - (a.createdAt?.getTime?.() ?? 0);
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

function eventInstant(row: TrackingEventLike): string {
  const d = row.eventTimestamp ?? row.createdAt;
  return d?.toISOString?.() ?? "";
}

function displayStatus(
  order: { serviceProvider: string | null },
  row: Pick<TrackingEventRow, "statusCode" | "statusText" | "remarks" | "courierEventCode">,
): string {
  if (isCourierException(order.serviceProvider ?? "", row.statusText ?? "", row.remarks ?? "")) return "courier_exception";
  const mapped = resolveOrderStatus(
    order.serviceProvider ?? "",
    row.statusText ?? row.statusCode ?? "",
    row.remarks ?? "",
    row.courierEventCode ?? row.statusCode ?? undefined,
  );
  return mapped ?? row.statusCode ?? row.statusText ?? "tracking_update";
}

function scanKey(
  orderId: string,
  statusCode: string,
  row: Pick<
    TrackingEventRow,
    "statusText" | "remarks" | "location" | "courierEventCode" | "eventTimestamp" | "createdAt"
  >,
): string {
  const instant = eventInstant(row);
  const physicalScanKey = [
    orderId,
    normalizeText(row.remarks),
    normalizeText(row.location),
    instant,
  ].join("|");
  if (instant && (row.remarks || row.location)) return physicalScanKey;

  return [
    orderId,
    statusCode,
    normalizeText(row.statusText),
    normalizeText(row.remarks),
    normalizeText(row.location),
    normalizeText(row.courierEventCode),
    instant,
  ].join("|");
}

/**
 * Tracking timelines should show shipment progress, not transport mechanics.
 * Older data can contain the same scan twice (webhook + polling), and older
 * rows used courier codes as `statusCode`. Normalize both at read time so past
 * orders immediately render one visible row per courier scan, not one row per
 * broad shipment status. A journey can have many different `in_transit` scans.
 */
export async function listVisibleTrackingEvents(orderId: string, userId?: string): Promise<TrackingEventRow[]> {
  const order = await db.query.orders.findFirst({
    where: userId ? and(eq(orders.id, orderId), eq(orders.userId, userId)) : eq(orders.id, orderId),
    columns: { id: true, serviceProvider: true },
  });
  if (!order) return [];

  const rows = await db
    .select()
    .from(trackingEvents)
    .where(eq(trackingEvents.orderId, orderId))
    .orderBy(...trackingEventOrder);

  const bestByScan = new Map<string, TrackingEventRow>();
  for (const row of rows) {
    const statusCode = displayStatus(order, row);
    const exception = courierExceptionFor(order.serviceProvider ?? "", row.statusText ?? "", row.remarks ?? "",
      row.location, row.eventTimestamp, (row.rawPayload ?? {}) as Record<string, any>);
    const visibleRow = { ...row, statusCode, statusText: exception?.statusText ?? row.statusText,
      remarks: exception?.activity ?? row.remarks, source: null };
    const key = scanKey(orderId, statusCode, visibleRow);
    const previous = bestByScan.get(key);
    if (!previous || compareEventTimeDesc(visibleRow, previous) < 0) {
      bestByScan.set(key, visibleRow);
    }
  }

  return [...bestByScan.values()].sort(compareEventTimeDesc);
}

export async function findDuplicateTrackingEvents(): Promise<Array<{ keep_id: string; delete_id: string }>> {
  const rows = await db
    .select({
      id: trackingEvents.id,
      orderId: trackingEvents.orderId,
      serviceProvider: orders.serviceProvider,
      statusCode: trackingEvents.statusCode,
      statusText: trackingEvents.statusText,
      remarks: trackingEvents.remarks,
      location: trackingEvents.location,
      courierEventCode: trackingEvents.courierEventCode,
      eventTimestamp: trackingEvents.eventTimestamp,
      createdAt: trackingEvents.createdAt,
    })
    .from(trackingEvents)
    .innerJoin(orders, eq(orders.id, trackingEvents.orderId))
    .orderBy(trackingEvents.orderId, ...trackingEventOrder);

  const keepByKey = new Map<string, typeof rows[number]>();
  const duplicates: Array<{ keep_id: string; delete_id: string }> = [];

  for (const row of rows) {
    const status = displayStatus(row, row);
    const key = scanKey(row.orderId, status, row);
    const previous = keepByKey.get(key);
    if (!previous) {
      keepByKey.set(key, row);
      continue;
    }
    if (compareEventTimeDesc(row, previous) < 0) {
      duplicates.push({ keep_id: row.id, delete_id: previous.id });
      keepByKey.set(key, row);
    } else {
      duplicates.push({ keep_id: previous.id, delete_id: row.id });
    }
  }

  return duplicates;
}

export async function deleteTrackingEvents(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  await db.delete(trackingEvents).where(inArray(trackingEvents.id, ids));
  return ids.length;
}
