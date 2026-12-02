import { shopifyOrderMismatch } from "./stores/orderReconciliation.js";
import { isDeepStrictEqual } from "node:util";

type RecordValue = Record<string, any>;
const money = (value: unknown): number | null => {
  if (value == null || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};

/** Pure repair plan. Never overwrite seller-edited merchandise or payment snapshots. */
export function partialCodDraftRepairPlan(order: RecordValue, store: RecordValue) {
  if (order.awb || order.deletedAt || !["draft", "ready_to_ship"].includes(order.status)) return { skip: "not_unbooked" };
  const normalized = store.normalized ?? {}, raw = normalized.raw ?? {};
  if (String(normalized.paymentStatus ?? raw.financial_status) !== "partially_paid") return { skip: "not_partial" };
  const total = money(normalized.totalAmount ?? raw.total_price);
  const cod = money(normalized.collectableAmount ?? raw.total_outstanding);
  if (total == null || cod == null || cod <= 0 || cod >= total) return { skip: "missing_or_invalid_store_split" };
  const metadata = order.metadata ?? {}, saved = metadata.financialSnapshot;
  const mismatch = shopifyOrderMismatch(normalized, order.items, order.declaredValue);
  if (mismatch || money(order.declaredValue) !== total) return { skip: "seller_edits_or_store_mismatch" };
  if (saved && (money(saved.total) !== total || money(saved.cod) !== cod)) return { skip: "seller_financial_snapshot" };
  const nextMetadata = { ...metadata, discountIncludedInTotal: true, bookingDiscount: 0,
    storeOrder: { ...(metadata.storeOrder ?? {}), totalAmount: total, outstandingAmount: cod, paymentStatus: "partially_paid" },
    partialCodSnapshot: { version: 1, total, paid: Math.round((total - cod) * 100) / 100, cod,
      source: "shopify_store_order", storeOrderId: store.id, sourceUpdatedAt: normalized.updatedAt ?? null },
  };
  // JSONB reorders object keys. Compare values rather than serialization order
  // so an already repaired draft is a genuine no-op on every later run.
  const changed = order.paymentMode !== "cod" || money(order.codAmount) !== cod || !isDeepStrictEqual(nextMetadata, metadata);
  return { total, cod, metadata: nextMetadata, changed };
}
