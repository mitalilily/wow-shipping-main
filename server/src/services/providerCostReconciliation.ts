import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, providerShipmentCosts } from "../db/schema.js";
import logger from "../config/logger.js";
import { resolveAccountForOrder } from "./providers/index.js";
import { ShiprocketProvider } from "./providers/ShiprocketProvider.js";

const TAG = "[ProviderCostReconciliation]";

type Json = Record<string, unknown>;

function object(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}

function money(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/,/g, "");
  if (!normalized || /^(n\/?a|-|null)$/i.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export type ShiprocketCommercialAmounts = {
  forwardCost: number;
  rtoCost: number;
  codCost: number;
  totalCost: number;
  available: boolean;
};

/**
 * Map only Shiprocket's shipment-commercial fields.  Seller rate-card values
 * are intentionally not accepted here: missing carrier data must remain
 * missing rather than being silently replaced with seller revenue.
 */
export function parseShiprocketCommercialAmounts(commercial: unknown): ShiprocketCommercialAmounts {
  const charges = object(object(commercial).charges);
  const forward = money(charges.freight_charges) ?? money(charges.applied_weight_amount);
  const rto = money(charges.charged_weight_amount_rto) ?? money(charges.applied_weight_amount_rto);
  const cod = money(charges.cod_charges);
  const available = commercial !== null && commercial !== undefined && (forward !== null || rto !== null || cod !== null);
  const forwardCost = forward ?? 0;
  const rtoCost = rto ?? 0;
  const codCost = cod ?? 0;
  return {
    forwardCost,
    rtoCost,
    codCost,
    totalCost: Math.round((forwardCost + rtoCost + codCost) * 100) / 100,
    available,
  };
}

function date(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value.includes("T") ? value : value.replace(" ", "T") + "+05:30");
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function shipmentIdFromTracking(payload: unknown): string | null {
  const tracking = object(object(payload).tracking_data);
  const first = Array.isArray(tracking.shipment_track) ? object(tracking.shipment_track[0]) : {};
  const id = first.shipment_id;
  return id == null || id === "" ? null : String(id);
}

/** Reconcile one existing Shiprocket shipment with Shiprocket's shipment API. */
export async function reconcileShiprocketProviderCost(order: typeof orders.$inferSelect): Promise<"available" | "unavailable" | "skipped"> {
  if (order.serviceProvider !== "shiprocket" || !order.awb) return "skipped";
  const account = await resolveAccountForOrder(order);
  if (!account || account.slug !== "shiprocket") return "skipped";

  const provider = new ShiprocketProvider(account);
  const meta = object(order.metadata);
  let shipmentId = meta.providerShipmentId == null ? null : String(meta.providerShipmentId);
  if (!shipmentId) shipmentId = shipmentIdFromTracking(await provider.trackOrder(order.awb));

  const commercial = shipmentId ? await provider.getShipmentCommercials(shipmentId) : null;
  const { forwardCost, rtoCost, codCost, totalCost, available } = parseShiprocketCommercialAmounts(commercial);
  const now = new Date();

  await db.insert(providerShipmentCosts).values({
    orderId: order.id,
    provider: "shiprocket",
    providerShipmentId: shipmentId,
    awb: order.awb,
    forwardCost: String(forwardCost),
    rtoCost: String(rtoCost),
    codCost: String(codCost),
    otherCost: "0",
    totalCost: String(totalCost),
    availability: available ? "available" : "unavailable",
    source: "shiprocket.shipments.api",
    providerInvoiceNo: typeof commercial?.invoice_no === "string" ? commercial.invoice_no : null,
    providerInvoiceDate: date(commercial?.invoice_date),
    providerUpdatedAt: now,
    rawPayload: commercial,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: providerShipmentCosts.orderId,
    set: {
      providerShipmentId: shipmentId,
      awb: order.awb,
      forwardCost: String(forwardCost),
      rtoCost: String(rtoCost),
      codCost: String(codCost),
      otherCost: "0",
      totalCost: String(totalCost),
      availability: available ? "available" : "unavailable",
      source: "shiprocket.shipments.api",
      providerInvoiceNo: typeof commercial?.invoice_no === "string" ? commercial.invoice_no : null,
      providerInvoiceDate: date(commercial?.invoice_date),
      providerUpdatedAt: now,
      rawPayload: commercial,
      updatedAt: now,
    },
  });
  return available ? "available" : "unavailable";
}

/** Bounded, idempotent API reconciliation suitable for cron and backfills. */
export async function reconcileShiprocketProviderCosts(limit = 50, offset = 0, paceMs = 0) {
  const rows = await db.select().from(orders)
    .where(and(eq(orders.serviceProvider, "shiprocket"), isNotNull(orders.awb), isNull(orders.deletedAt)))
    .orderBy(asc(orders.awbAssignedAt), asc(orders.id))
    .limit(Math.min(Math.max(limit, 1), 500))
    .offset(Math.max(offset, 0));
  let available = 0;
  let unavailable = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      if (await reconcileShiprocketProviderCost(row) === "available") available += 1;
      else unavailable += 1;
    } catch (error) {
      failed += 1;
      logger.warn(`${TAG} Failed order=${row.orderId} awb=${row.awb}: ${(error as Error).message}`);
    }
    // Shiprocket's own tracking worker is intentionally paced at one request a
    // second.  Historical jobs pass that same pace; normal cron/booking calls
    // remain quick and never block shipment creation.
    if (paceMs > 0) await new Promise((resolve) => setTimeout(resolve, paceMs));
  }
  return { selected: rows.length, available, unavailable, failed };
}

/** Keep recent bookings synchronised while the full historical job runs. */
export async function reconcileRecentShiprocketProviderCosts(limit = 50) {
  const rows = await db.select().from(orders)
    .where(and(eq(orders.serviceProvider, "shiprocket"), isNotNull(orders.awb), isNull(orders.deletedAt)))
    .orderBy(desc(orders.awbAssignedAt), desc(orders.id))
    .limit(Math.min(Math.max(limit, 1), 100));
  let available = 0;
  let unavailable = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      if (await reconcileShiprocketProviderCost(row) === "available") available += 1;
      else unavailable += 1;
    } catch (error) {
      failed += 1;
      logger.warn(`${TAG} Recent reconciliation failed order=${row.orderId} awb=${row.awb}: ${(error as Error).message}`);
    }
  }
  return { selected: rows.length, available, unavailable, failed };
}
