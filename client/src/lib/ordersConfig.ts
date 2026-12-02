import type { OrderStatus } from "./ordersTypes";

/**
 * The Draft Orders page. Its own route, not a `?status=` filter — so the
 * sidebar can switch between /orders, /orders/draft, /orders/b2c and
 * /orders/b2b without any of them being a mode of another. Every "saved to
 * drafts" path lands here.
 */
export const DRAFT_ORDERS_ROUTE = "/orders/draft";

export const ORDER_STATUS_CONFIG: Record<
  OrderStatus,
  { label: string; className: string }
> = {
  // "Pending" owns amber — it is the one state that is waiting on the seller.
  // ready_to_ship (a parked draft) and processing move off amber so the three
  // don't read as the same badge.
  // Seller-facing name is "Draft" everywhere (sidebar, orders tab, bulk upload)
  // — the stored status stays `ready_to_ship`.
  ready_to_ship: { label: "Draft", className: "bg-violet-500/10 text-violet-600 border-violet-500/25" },
  created: { label: "Pending", className: "bg-amber-500/15 text-amber-600 border-amber-500/30" },
  processing: { label: "Processing", className: "bg-cyan-500/10 text-cyan-600 border-cyan-500/25" },
  booked: { label: "Booked", className: "bg-sky-500/10 text-sky-500 border-sky-500/20" },
  pickup_initiated: { label: "Pickup Initiated", className: "bg-indigo-500/10 text-indigo-500 border-indigo-500/20" },
  shipped: { label: "Shipped", className: "bg-indigo-500/10 text-indigo-500 border-indigo-500/20" },
  in_transit: { label: "In Transit", className: "bg-purple-500/10 text-purple-500 border-purple-500/20" },
  out_for_delivery: {
    label: "Out for Delivery",
    className: "bg-teal-500/10 text-teal-500 border-teal-500/20",
  },
  delivered: { label: "Delivered", className: "bg-emerald-500/10 text-emerald-500 border-emerald-500/20" },
  ndr: { label: "NDR", className: "bg-rose-500/10 text-rose-500 border-rose-500/20" },
  rto_initiated: {
    label: "RTO Initiated",
    className: "bg-orange-500/10 text-orange-500 border-orange-500/20",
  },
  rto_in_transit: {
    label: "RTO In Transit",
    className: "bg-fuchsia-500/10 text-fuchsia-500 border-fuchsia-500/20",
  },
  rto_delivered: {
    label: "RTO Delivered",
    className: "bg-red-500/10 text-red-500 border-red-500/20",
  },
  cancelled: { label: "Cancelled", className: "bg-gray-500/10 text-gray-500 border-gray-500/20" },
  lost: { label: "Lost", className: "bg-red-500/10 text-red-500 border-red-500/20" },
};
