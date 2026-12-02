import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, trackingEvents, rtoEvents, walletTransactions } from "../db/schema.js";
import { resolveOrderStatus } from "../config/courierStatusMap.js";
import { courierExceptionFor, isCourierException } from "../utils/courierException.js";
import { mergeOrderMetadata } from "../utils/orderMetadata.js";

/** Reviewed, zero-charge correction only. No courier, email or money operations. */
export async function repairCourierException(awb: string, apply = false) {
  return db.transaction(async tx => {
    if (apply) await tx.execute(sql`SELECT id FROM orders WHERE awb=${awb} FOR UPDATE`);
    const [order] = await tx.select().from(orders).where(and(eq(orders.awb, awb), eq(orders.serviceProvider, "shiprocket"),isNull(orders.deletedAt)));
    if (!order) return { awb, changed: false, reason: "Order not found" };
    const events = await tx.select().from(trackingEvents).where(eq(trackingEvents.orderId, order.id));
    const at = (e: typeof events[number]) => (e.eventTimestamp ?? e.createdAt).getTime();
    events.sort((a,b) => at(b)-at(a) || b.createdAt.getTime()-a.createdAt.getTime());
    const bad = events.filter(e => isCourierException("shiprocket", e.statusText ?? "", e.remarks ?? ""));
    const latest = events[0];
    if (!latest || !bad.includes(latest) || order.status !== "rto_initiated") {
      return { awb, changed: false, reason: "No current false-RTO exception to repair" };
    }
    const genuineRto = events.some(e => !bad.includes(e) && resolveOrderStatus("shiprocket", e.statusText ?? "",
      e.remarks ?? "", e.courierEventCode ?? undefined)?.startsWith("rto_"));
    const meta = (order.metadata ?? {}) as Record<string, any>;
    const [debit] = await tx.select({ id: walletTransactions.id }).from(walletTransactions)
      .where(and(eq(walletTransactions.ref, order.id), sql`lower(${walletTransactions.reason}) like '%rto%'`)).limit(1);
    if (genuineRto || meta.rtoBilled || Number(meta.rtoCharges ?? 0) !== 0 || debit) {
      return { awb, changed: false, reason: "Protected: genuine RTO or financial history requires review" };
    }
    const previous = events.find(e => at(e) <= at(latest) && !bad.includes(e)
      && resolveOrderStatus("shiprocket", e.statusText ?? "", e.remarks ?? "", e.courierEventCode ?? undefined));
    const restored = previous && resolveOrderStatus("shiprocket", previous.statusText ?? "", previous.remarks ?? "", previous.courierEventCode ?? undefined);
    if (!restored || ["delivered","lost","cancelled"].includes(restored)) return { awb, changed: false, reason: "No safe prior movement state" };
    const exception = courierExceptionFor("shiprocket", latest.statusText ?? "", latest.remarks ?? "", latest.location,
      latest.eventTimestamp, (latest.rawPayload ?? {}) as Record<string, any>)!;
    const falseRto = (await tx.select().from(rtoEvents).where(eq(rtoEvents.orderId, order.id)))
      .filter(e => isCourierException("shiprocket", e.status ?? "", e.reason ?? ""));
    if (falseRto.some(e => Number(e.rtoCharges ?? 0) !== 0)) return { awb, changed: false, reason: "Protected: charged RTO record" };
    if (apply) {
      const evidence = { ...(meta.statusDateEvidence ?? {}) };
      for (const [status, value] of Object.entries(evidence)) {
        if (status.startsWith("rto_") && bad.some(e => e.eventTimestamp?.toISOString() === (value as any)?.at)) delete evidence[status];
      }
      const repairedAt = new Date().toISOString();
      await tx.update(orders).set({ status: restored, courierStatus: exception.statusText.slice(0,64), updatedAt: new Date(),
        metadata: mergeOrderMetadata({ courierException: exception, courierStatusScanAt: exception.at,
          statusDateEvidence: evidence, rtoStatus: null,
          courierExceptionRepair: { at: repairedAt, previousStatus: order.status, restoredStatus: restored,
            tracking: bad.map(e=>({ id:e.id, previousStatusCode:e.statusCode })),
            rto: falseRto.map(e=>({id:e.id, previousPhase:e.phase, previousStatus:e.status})) } }) }).where(eq(orders.id, order.id));
      for (const e of bad) await tx.update(trackingEvents).set({ statusCode: "courier_exception" }).where(eq(trackingEvents.id, e.id));
      // Keep the original record/payload for audit, but no longer count it as
      // evidence of an actual return. No ledger rows are deleted or refunded.
      for (const e of falseRto) await tx.update(rtoEvents).set({ phase: "voided_exception" }).where(eq(rtoEvents.id, e.id));
    }
    return { awb, changed: true, apply, from: order.status, to: restored, label: exception.label,
      statusText: exception.statusText, scanAt: exception.at, correctedEvents: bad.length, voidedRtoRecords: falseRto.length };
  });
}
