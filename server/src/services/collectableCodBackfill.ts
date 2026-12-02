import { isDeepStrictEqual } from "node:util";
import { shiprocketPaymentSnapshot } from "./providers/shiprocketPayments.js";

/** Add explicit audit without repricing, moving money, guessing an advance, or
 * rewriting already booked orders. Store import correction remains a separate,
 * more restrictive backfill. The authoritative saved local amounts are inputs.
 */
export function collectableCodBackfillPlan(order: Record<string, any>) {
  if (order.awb || order.deletedAt || !["draft", "ready_to_ship"].includes(order.status)) return { skip: "not_unbooked" };
  const total = Number(order.declaredValue), cod = Number(order.codAmount);
  if (order.paymentMode !== "cod" || order.declaredValue == null || order.codAmount == null ||
      !Number.isFinite(total) || !Number.isFinite(cod) || cod <= 0 || cod >= total) return { skip: "not_valid_partial" };
  const metadata = order.metadata ?? {}, financial = metadata.financialSnapshot;
  if (financial && (Number(financial.total) !== total || Number(financial.cod) !== cod)) return { skip: "conflicting_financial_snapshot" };
  const snapshot = shiprocketPaymentSnapshot({ orderAmount: total, codAmount: cod, paymentType: "cod", shippingCharges: 0, discount: 0 });
  const next = { ...metadata, localPaymentSnapshot: { version: 1, total, paid: snapshot.paid, cod },
    financialSnapshot: { ...(financial ?? {}), total, paid: snapshot.paid, cod } };
  return { total, cod, snapshot, metadata: next, changed: !isDeepStrictEqual(next, metadata) };
}
