import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../config/db.js";
import logger from "../config/logger.js";
import { rows } from "./international.js";
import { m5cAccount } from "./m5cAccounts.js";
import { m5cBookingFor } from "../routes/m5cSeller.js";
import { skynetAccount } from "./skynetAccount.js";
import { skynetBookingFor } from "../routes/skynetSeller.js";
import { skynetTrackingView } from "./skynet.js";

type TrackedOrder = { id: string; user_id: string; carrier: "m5c" | "skynet"; awb: string; status: string };
export type CarrierScan = { title: string; description: string; occurredAt: string; status: string };

export function internationalTrackingStatus(value: string): string | null {
  const s = value.trim().toLowerCase().replace(/[_-]+/g, " ");
  if (/\b(delivered|shipment delivered)\b/.test(s) && !/not delivered|undelivered/.test(s)) return "delivered";
  if (/\b(out for delivery|ofd)\b/.test(s)) return "out_for_delivery";
  if (/\b(customs|clearance)\b/.test(s)) return "customs";
  if (/\b(in transit|transit|shipped|departed|arrived at hub)\b/.test(s)) return "in_transit";
  if (/\b(picked up|pickup complete|collected)\b/.test(s)) return "picked_up";
  return null;
}

export function normalizeInternationalTracking(carrier: TrackedOrder["carrier"], raw: any): { status: string; scans: CarrierScan[] } {
  if (carrier === "skynet") {
    const view = skynetTrackingView(raw);
    const scanStatus = view.events.find((event: any) => internationalTrackingStatus(String(event.title || "")))?.title;
    return {
      status: internationalTrackingStatus(view.status) ? view.status : String(scanStatus || view.status),
      scans: view.events.map((event: any) => ({
        title: String(event.title || "Carrier update"),
        description: String(event.description || ""),
        occurredAt: String(event.occurred_at || ""),
        status: String(event.title || view.status),
      })),
    };
  }
  // M5C has returned both PascalCase and camelCase wrappers across accounts;
  // some responses wrap the payload in data/Data and put the event list on the
  // detail row. Flatten those documented variants before translating scans.
  const root = Array.isArray(raw) ? raw[0] : raw?.data ?? raw?.Data ?? raw ?? {};
  const details = root.trackDetails ?? root.TrackDetails ?? root.trackingDetails ?? root.TrackingDetails;
  const detail = Array.isArray(details) ? details.at(-1) : details;
  const eventValue = root.Event ?? root.event ?? root.Events ?? root.events ?? detail?.Event ?? detail?.Events;
  const events = Array.isArray(eventValue) ? eventValue : eventValue ? [eventValue] : [];
  const scans = events.map((event: any) => ({
    title: String(event.EventDescription ?? event.eventDescription ?? event.Status ?? event.status ?? event.strAction ?? "Carrier update"),
    description: String(event.Location ?? event.location ?? event.strOrigin ?? event.Remarks ?? event.remarks ?? ""),
    occurredAt: `${String(event.EventDate ?? event.eventDate ?? event.strActionDate ?? event.Date ?? "")} ${String(event.EventTime ?? event.eventTime ?? event.strActionTime ?? event.Time ?? "")}`.trim(),
    status: String(event.Status ?? event.status ?? event.strAction ?? event.EventDescription ?? detail?.Status ?? ""),
  }));
  const latest = scans.at(-1);
  return {
    status: String(detail?.Status ?? detail?.status ?? detail?.strAction ?? root.Status ?? root.status ?? root.CurrentStatus ?? latest?.status ?? latest?.title ?? ""),
    scans,
  };
}

function fingerprint(scan: CarrierScan): string {
  return createHash("sha256")
    .update(JSON.stringify([scan.title.trim(), scan.description.trim(), scan.occurredAt.trim()]))
    .digest("hex");
}

async function saveTracking(order: TrackedOrder, update: { status: string; scans: CarrierScan[] }) {
  await db.transaction(async (tx) => {
    const result = await tx.execute(sql`SELECT status FROM wowshipping_international_orders
      WHERE id=${order.id}::uuid AND awb=${order.awb} FOR UPDATE`);
    const current = (result as any).rows?.[0]?.status;
    if (!current || ["draft", "cancelled"].includes(current)) return;
    for (const scan of update.scans) {
      const key = fingerprint(scan);
      const date = new Date(scan.occurredAt);
      const occurredAt = Number.isNaN(date.getTime()) ? new Date() : date;
      await tx.execute(sql`INSERT INTO wowshipping_international_tracking
        (order_id,user_id,stage,status,title,description,occurred_at,fingerprint)
        SELECT ${order.id}::uuid,${order.user_id}::uuid,
          coalesce(max(stage),-1)+1,${scan.status.slice(0,200)},${scan.title.slice(0,500)},
          ${scan.description.slice(0,1000)},${occurredAt},${key}
        FROM wowshipping_international_tracking WHERE order_id=${order.id}::uuid
        ON CONFLICT DO NOTHING`);
    }
    const next = internationalTrackingStatus(update.status);
    const rank: Record<string, number> = {
      booked: 0, picked_up: 1, in_transit: 2, customs: 2,
      out_for_delivery: 3, delivered: 4,
    };
    if (next && (rank[next] ?? 0) > (rank[current] ?? 0)) {
      await tx.execute(sql`UPDATE wowshipping_international_orders SET status=${next},updated_at=now()
        WHERE id=${order.id}::uuid`);
    }
  });
}

async function claimDueOrders(limit: number): Promise<TrackedOrder[]> {
  await db.execute(sql`INSERT INTO wowshipping_international_tracking_sync(order_id)
    SELECT id FROM wowshipping_international_orders
    WHERE carrier IN ('m5c','skynet') AND awb IS NOT NULL
      AND (status IN ('booked','booking_pending','picked_up','in_transit','customs','out_for_delivery')
        OR (status='delivered' AND updated_at > now()-interval '7 days'))
    ON CONFLICT DO NOTHING`);
  const result = await db.execute(sql`WITH due AS (
    SELECT s.order_id FROM wowshipping_international_tracking_sync s
    JOIN wowshipping_international_orders o ON o.id=s.order_id
    WHERE s.next_poll_at<=now() AND (s.lease_until IS NULL OR s.lease_until<now())
      AND o.carrier IN ('m5c','skynet') AND o.awb IS NOT NULL
      AND (o.status IN ('booked','booking_pending','picked_up','in_transit','customs','out_for_delivery')
        OR (o.status='delivered' AND o.updated_at > now()-interval '7 days'))
    ORDER BY s.next_poll_at LIMIT ${limit} FOR UPDATE OF s SKIP LOCKED
  ) UPDATE wowshipping_international_tracking_sync s
    SET lease_until=now()+interval '30 minutes' FROM due
    WHERE s.order_id=due.order_id RETURNING s.order_id`);
  const ids = (result as any).rows?.map((row: any) => row.order_id) || [];
  if (!ids.length) return [];
  return (await rows(sql`SELECT id,user_id,carrier,awb,status FROM wowshipping_international_orders
    WHERE id IN ${sql`(${sql.join(ids.map((id: string) => sql`${id}::uuid`), sql`,`)})`}`)) as TrackedOrder[];
}

async function complete(order: TrackedOrder, error?: unknown) {
  const message = error instanceof Error ? error.message.slice(0, 400) : "Tracking lookup failed";
  if (error) {
    await db.execute(sql`UPDATE wowshipping_international_tracking_sync SET
      failures=failures+1, last_error=${message}, last_checked_at=now(),lease_until=NULL,
      next_poll_at=now()+least(interval '60 minutes',interval '5 minutes' * power(2,least(failures,4)))
      WHERE order_id=${order.id}::uuid`);
  } else {
    await db.execute(sql`UPDATE wowshipping_international_tracking_sync SET
      failures=0,last_error='',last_checked_at=now(),lease_until=NULL,
      next_poll_at=now()+${order.status === "delivered" ? 1440 : 5} * interval '1 minute'
      WHERE order_id=${order.id}::uuid`);
  }
}

export async function pollInternationalTracking(limit = 200) {
  const claimed = await claimDueOrders(limit);
  if (!claimed.length) return { claimed: 0, checked: 0, errors: 0 };
  const renewal = setInterval(() => {
    void db.execute(sql`UPDATE wowshipping_international_tracking_sync
      SET lease_until=now()+interval '30 minutes'
      WHERE order_id IN ${sql`(${sql.join(claimed.map((order) => sql`${order.id}::uuid`), sql`,`)})`}
        AND lease_until>now()`)
      .catch((error) => logger.error(`[InternationalTracking] Lease renewal failed: ${(error as Error).message}`));
  }, 60_000);
  renewal.unref();
  try {
  const groups = new Map<string, TrackedOrder[]>();
  const errors: string[] = [];
  for (const order of claimed) {
    try {
      const account = order.carrier === "m5c"
        ? `m5c:${(await m5cBookingFor(order.user_id, order.id)).accountCode}`
        : `skynet:${(await skynetBookingFor(order.user_id, order.id)).customerCode}`;
      groups.set(account, [...(groups.get(account) || []), order]);
    } catch (error) {
      errors.push(`${order.carrier}: ${String((error as Error).message)}`);
      await complete(order, error);
    }
  }
  const queues = [...groups.entries()];
  let cursor = 0;
  let checked = 0;
  const workers = Array.from({ length: Math.min(4, queues.length) }, async () => {
    while (cursor < queues.length) {
      const [key, orders] = queues[cursor++];
      let client: Awaited<ReturnType<typeof m5cAccount>>["client"] | Awaited<ReturnType<typeof skynetAccount>>["client"];
      try {
        if (key.startsWith("m5c:")) client = (await m5cAccount(key.slice(4))).client;
        else {
          const current = await skynetAccount();
          if (current.account.customerCode !== key.slice(7)) throw new Error("SkyNet booking account no longer matches the configured account");
          client = current.client;
        }
      } catch (error) {
        for (const order of orders) {
          errors.push(`${order.carrier}: ${String((error as Error).message)}`);
          await complete(order, error);
        }
        continue;
      }
      for (const order of orders) {
        try {
          const raw = order.carrier === "m5c"
            ? await (client as Awaited<ReturnType<typeof m5cAccount>>["client"]).call("tracking", { Awbno: order.awb })
            : await (client as Awaited<ReturnType<typeof skynetAccount>>["client"]).tracking(order.awb);
          const update = normalizeInternationalTracking(order.carrier, raw);
          await saveTracking(order, update);
          await complete(order);
          checked++;
        } catch (error) {
          errors.push(`${order.carrier}: ${String((error as Error).message)}`);
          await complete(order, error);
        }
      }
    }
  });
  await Promise.all(workers);
  if (errors.length) logger.warn(`[InternationalTracking] ${errors.length} lookup(s) failed: ${errors.slice(0, 3).join("; ")}`);
  return { claimed: claimed.length, checked, errors: errors.length };
  } finally {
    clearInterval(renewal);
  }
}
