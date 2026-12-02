import { Package, Building2, UserRound, FileText } from "lucide-react";
import { ORDER_STATUS_CONFIG } from "@/lib/ordersConfig";
import type { Order } from "@/lib/ordersApi";

// ── Page labels ──

export const PAGE_LABELS: Record<string, { title: string; description: string; icon: React.ReactNode }> = {
  all: {
    title: "Orders",
    description: "Manage and track all your shipping orders",
    icon: <Package className="w-8 h-8 text-primary" />,
  },
  b2b: {
    title: "B2B Orders",
    description: "Manage your business-to-business shipments",
    icon: <Building2 className="w-8 h-8 text-primary" />,
  },
  b2c: {
    title: "B2C Orders",
    description: "Manage your business-to-consumer shipments",
    icon: <UserRound className="w-8 h-8 text-primary" />,
  },
  draft: {
    title: "Draft Orders",
    description: "Saved orders with no courier yet — select them to book and ship in bulk",
    icon: <FileText className="w-8 h-8 text-primary" />,
  },
};

// ── Filter options ──

export const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "All Statuses" },
  { value: "confirmed", label: "Confirmed" },
  { value: "pending_label", label: "Pending label" },
  { value: "rto", label: "RTO" },
  ...Object.entries(ORDER_STATUS_CONFIG).map(([value, { label }]) => ({ value, label })),
];

export const PAYMENT_OPTIONS = [
  { value: "", label: "All Payments" },
  { value: "prepaid", label: "Prepaid" },
  { value: "cod", label: "COD" },
];

// ── Status helpers ──

const CANCELLABLE_STATUSES = ["created", "processing", "booked", "pickup_initiated"];
const MANIFESTABLE_STATUSES = ["created", "booked"];

/**
 * Stored status for a saved-but-not-booked order. "Draft" is only the
 * seller-facing label — the column value must stay `ready_to_ship`.
 */
export const DRAFT_STATUS = "ready_to_ship";

/** A saved-but-not-booked draft (info captured, no courier/AWB yet). */
export function isDraft(order: Order): boolean {
  return (order.status === DRAFT_STATUS || (order.status as string) === "draft") && !order.awb;
}

export function canManifest(order: Order): boolean {
  return (
    !!order.awb &&
    !order.manifestUrl &&
    !order.serviceProvider?.startsWith("manual") &&
    MANIFESTABLE_STATUSES.includes(order.status)
  );
}

export function canCancel(order: Order): boolean {
  return CANCELLABLE_STATUSES.includes(order.status);
}
