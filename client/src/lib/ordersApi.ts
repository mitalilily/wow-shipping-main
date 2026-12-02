import { api } from "./api";
import { downloadBlob } from "./utils";
import { toast } from "sonner";
import type { Order, OrderRate, CreateOrderPayload, DraftOrderPayload, TrackingEvent } from "./ordersTypes";
import type { AvailableCourier } from "./ratesApi";

// Re-export types for backward compatibility
export type { Order, OrderStatus, OrderAddress, OrderProduct, OrderRate, CreateOrderPayload, DraftOrderPayload, TrackingEvent } from "./ordersTypes";

export interface OrderStats {
  selectedTotal?: number;
  selectedInTransit?: number;
  selectedDelivered?: number;
  selectedRto?: number;
  total: number;
  ready_to_ship: number;
  confirmed: number;
  pending_label: number;
  created: number;
  processing: number;
  booked: number;
  pickup_initiated: number;
  shipped: number;
  in_transit: number;
  out_for_delivery: number;
  delivered: number;
  ndr: number;
  rto_initiated: number;
  rto_in_transit: number;
  rto_delivered: number;
  rto: number;
  cancelled: number;
  lost: number;
  /** Sum of the seller's own order values, cancelled orders excluded. */
  orderValue: number;
  /** Shipping the seller was charged for those orders — their cost, not income. */
  shippingSpend: number;
}

export interface OrderListParams {
  courier?: string;
  draftsOnly?: boolean;
  search?: string;
  status?: string;
  orderType?: string;
  paymentType?: string;
  dateFrom?: string;
  dateTo?: string;
  datePreset?: "today";
  page?: number;
  limit?: number;
  sortField?: string;
  sortOrder?: "asc" | "desc";
}

export interface BulkCreateRowResult {
  rowNumber: number;
  orderId: string;
  success: boolean;
  order?: Order;
  error?: string;
}

export interface BulkCreateResponse {
  success: boolean;
  total: number;
  successCount: number;
  failedCount: number;
  results: BulkCreateRowResult[];
}

// ── Bulk book & ship (drafts) ──

/**
 * Upper bound on one bulk book & ship. Mirrors BULK_SHIP_MAX on the server,
 * where it guards the request timeout — booking is a live courier call per
 * order, run sequentially so wallet debits can't race.
 */
export const BULK_SHIP_MAX = 100;

/** Where a draft's pickup came from: its own, the chosen stand-in, or nowhere. */
export type PickupSource = "order" | "fallback" | "none";

/**
 * Batch-wide pickup choice. Sent identically to pricing and booking so an
 * order books from the address it was quoted from.
 */
export interface PickupChoice {
  pickupAddressId?: string;
  /** true → override every draft's own pickup; false → only fill in the missing ones. */
  applyPickupToAll?: boolean;
}

export interface DraftRateResult {
  /** The draft's `id` (not the seller's order number). */
  orderId: string;
  couriers: AvailableCourier[];
  /** Why this draft couldn't be priced — missing pickup, unserviceable route, … */
  error?: string;
  pickupSource: PickupSource;
}

export interface DraftPrioritySelectionResult extends DraftRateResult {
  /** The fixed courier selected before booking, not a booking-time fallback. */
  selectedCourierId?: string;
  priority?: number;
  priorityError?: string;
}

export interface ShipDraftItem {
  orderId: string;
  courierId: string;
  chargeableWeight?: number;
  rate: OrderRate;
  /** Stand-in pickup, applied only to drafts that have none of their own. */
  pickupAddressId?: string;
}

export interface ShipDraftResult {
  orderId: string;
  /** The seller's own order number. */
  reference?: string;
  success: boolean;
  order?: Order;
  error?: string;
}

export interface ShipDraftsResponse {
  success: boolean;
  total: number;
  successCount: number;
  failedCount: number;
  results: ShipDraftResult[];
}

export interface MergeDraftsResponse {
  success: boolean;
  mergedCount: number;
  sourceOrderIds: string[];
  order: Order;
}

export interface OrderListResponse {
  courierOptions?: string[];
  orders: Order[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  stats: OrderStats;
}

/**
 * Pull the server's real message out of a failed document download.
 *
 * `responseType: "blob"` applies to error responses too, so a 502 arrives as a
 * Blob of JSON and `err.message` degrades to "Request failed with status code
 * 502". That is useless for failures the seller is meant to act on — a carrier
 * that issues its own label (Amazon) explains in the body why the label could
 * not be fetched, and the toast must be able to show it.
 */
async function describeDownloadError(err: unknown): Promise<Error> {
  const data = (err as { response?: { data?: unknown } })?.response?.data;
  if (data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text());
      if (parsed?.error) return new Error(String(parsed.error));
    } catch {
      // Not JSON (or unreadable) — fall through to the axios message.
    }
  }
  return err instanceof Error ? err : new Error("Download failed");
}

/** GET a PDF, turning both error responses and JSON-in-a-blob into a real Error. */
async function getDocumentBlob(url: string, captureReceipt?: (id: string) => void): Promise<Blob> {
  let blob: Blob;
  try {
    const { data, headers } = await api.get(url, { responseType: "blob" });
    blob = data as Blob;
    if (headers["x-label-download-receipt"]) captureReceipt?.(String(headers["x-label-download-receipt"]));
  } catch (err) {
    throw await describeDownloadError(err);
  }
  // A 200 carrying JSON is still a failure — never save it as a .pdf.
  if (blob.type === "application/json") {
    throw await describeDownloadError({ response: { data: blob } });
  }
  return blob;
}

async function recordLabelDownload(receipt: string | undefined) {
  if (receipt) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { data } = await api.post(`/orders/label-downloads/${encodeURIComponent(receipt)}/ack`);
        if (data?.recorded !== true) throw new Error("Download status was not confirmed");
        return;
      }
      catch { /* Idempotent retry; the file has already started downloading. */ }
    }
  }
  toast.warning("Label downloaded, but its status could not be saved", {
    description: "Refresh the orders list. If it still says Pending label, download it again.",
  });
}

export const ordersApi = {
  unconfirm: async (id: string): Promise<Order> => {
    const { data } = await api.post(`/orders/${id}/unconfirm`);
    return data.order as Order;
  },
  confirm: async (id: string): Promise<Order> => {
    const { data } = await api.post(`/orders/${id}/confirm`);
    return data.order as Order;
  },
  create: async (data: CreateOrderPayload): Promise<Order> => {
    const { data: result } = await api.post("/orders", data);
    return result.order as Order;
  },

  getAll: async (params?: OrderListParams): Promise<OrderListResponse> => {
    const { data } = await api.get("/orders", { params });
    return data as OrderListResponse;
  },

  getById: async (id: string): Promise<Order> => {
    const { data } = await api.get(`/orders/${id}`);
    return data.order as Order;
  },

  // ── Draft orders ──

  saveDraft: async (payload: DraftOrderPayload): Promise<Order> => {
    const { data } = await api.post("/orders/draft", payload);
    return data.order as Order;
  },

  updateDraft: async (id: string, payload: DraftOrderPayload): Promise<Order> => {
    const { data } = await api.patch(`/orders/draft/${id}`, payload);
    return data.order as Order;
  },

  shipDraft: async (id: string, payload: CreateOrderPayload): Promise<Order> => {
    const { data } = await api.post(`/orders/draft/${id}/ship`, payload);
    return data.order as Order;
  },

  deleteDraft: async (id: string): Promise<void> => {
    await api.delete(`/orders/draft/${id}`);
  },

  /**
   * Delete a selection of drafts. Soft on the server — the rows leave every
   * list and count but aren't destroyed — and partial success is normal, so
   * the response is per-order.
   */
  bulkDeleteDrafts: async (
    orderIds: string[],
  ): Promise<{
    total: number;
    successCount: number;
    failedCount: number;
    results: Array<{ id: string; success: boolean; error?: string }>;
  }> => {
    const { data } = await api.post("/orders/draft/bulk-delete", { orderIds });
    return data;
  },

  mergeDrafts: async (orderIds: string[]): Promise<MergeDraftsResponse> => {
    const { data } = await api.post("/orders/merge-drafts", { orderIds });
    return data as MergeDraftsResponse;
  },

  cloneToDraft: async (id: string): Promise<Order> => {
    const { data } = await api.post(`/orders/${id}/clone-draft`);
    return data.order as Order;
  },

  bulkSaveDraft: async (
    orders: DraftOrderPayload[],
  ): Promise<{ total: number; successCount: number; failedCount: number; results: Array<{ orderId: string; success: boolean; id?: string; error?: string }> }> => {
    const { data } = await api.post("/orders/draft/bulk", { orders });
    return data;
  },

  /**
   * Serviceable couriers + prices for a set of drafts, in one call.
   *
   * Only ids go over the wire — the server reads each order's pickup pincode,
   * destination, weight and value off the row, so a half-loaded page can never
   * mis-price the batch. Rows that can't be priced carry a per-row `error`.
   * Generous timeout: pricing fans out to the providers' serviceability APIs.
   *
   * `pickupAddressId` is a stand-in used only for drafts that carry no pickup
   * address of their own (every draft saved by the bulk wizard before it began
   * recording one) — drafts that have one keep it.
   */
  draftRates: async (orderIds: string[], pickup: PickupChoice = {}): Promise<DraftRateResult[]> => {
    const { data } = await api.post(
      "/orders/draft-rates",
      { orderIds, ...pickup },
      { timeout: 180_000 },
    );
    return (data.results ?? []) as DraftRateResult[];
  },

  /**
   * Fetch fresh draft quotes and assign the first serviceable courier from the
   * seller's saved priority. The returned IDs are explicit and are used as-is
   * by booking; this endpoint never performs a booking fallback.
   */
  draftPrioritySelection: async (
    orderIds: string[],
    pickup: PickupChoice = {},
  ): Promise<DraftPrioritySelectionResult[]> => {
    const { data } = await api.post(
      "/orders/draft-priority-selection",
      { orderIds, ...pickup },
      { timeout: 180_000 },
    );
    return (data.results ?? []) as DraftPrioritySelectionResult[];
  },

  /**
   * Book a selection of drafts, each with its chosen courier. Booking is one
   * live courier call per order, so this runs long — and a partial success is
   * the normal case, not an error.
   */
  shipDrafts: async (
    items: ShipDraftItem[],
    pickup: PickupChoice = {},
  ): Promise<ShipDraftsResponse> => {
    const { data } = await api.post(
      "/orders/ship-drafts",
      { items, ...pickup },
      { timeout: 300_000 },
    );
    return data as ShipDraftsResponse;
  },

  downloadLabel: async (id: string, awb: string): Promise<void> => {
    let receipt: string | undefined;
    const data = await getDocumentBlob(`/orders/${id}/label`, id => { receipt = id; });
    downloadBlob(data, `label-${awb}.pdf`);
    await recordLabelDownload(receipt);
  },

  downloadInvoice: async (id: string, orderId: string): Promise<void> => {
    const data = await getDocumentBlob(`/orders/${id}/invoice`);
    downloadBlob(data, `invoice-${orderId}.pdf`);
  },

  /**
   * Every selected order's label in one PDF, a page each, in selection order.
   * Returns the order IDs that couldn't be printed (no AWB, generation failed)
   * so the caller can name them instead of leaving a silently short stack.
   */
  downloadBulkLabels: async (orderIds: string[]): Promise<{ count: number; skipped: string[] }> => {
    let res;
    try {
      res = await api.post("/orders/labels", { orderIds }, { responseType: "blob" });
    } catch (err) {
      throw await describeDownloadError(err);
    }
    if ((res.data as Blob).type === "application/json") {
      throw await describeDownloadError({ response: { data: res.data } });
    }
    downloadBlob(res.data, `labels-${new Date().toISOString().slice(0, 10)}.pdf`);
    await recordLabelDownload(res.headers["x-label-download-receipt"] ? String(res.headers["x-label-download-receipt"]) : undefined);
    const skipped = String(res.headers["x-skipped-orders"] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return { count: Number(res.headers["x-label-count"] ?? 0), skipped };
  },

  /**
   * Pickup manifest for one or many orders. The PDF is split brand-wise — one
   * numbered section per courier brand, each on its own page — so a mixed
   * selection is a valid request and needs no client-side grouping.
   */
  downloadManifest: async (orderIds: string[]): Promise<void> => {
    const { data } = await api.post("/orders/manifest", { orderIds }, { responseType: "blob" });
    downloadBlob(data, `manifest-${new Date().toISOString().slice(0, 10)}.pdf`);
  },

  // ── New lifecycle APIs ──

  manifestOrders: async (orderIds: string[]): Promise<{ ordersProcessed: number; errors: Array<{ awb: string; error: string }> }> => {
    const { data } = await api.post("/orders/manifest-orders", { orderIds });
    return data;
  },

  // ── Bulk B2C ──

  bulkCreate: async (orders: CreateOrderPayload[]): Promise<BulkCreateResponse> => {
    const { data } = await api.post("/orders/bulk-create", { orders });
    return data as BulkCreateResponse;
  },

  bulkCreateB2B: async (orders: CreateOrderPayload[]): Promise<BulkCreateResponse> => {
    const { data } = await api.post("/orders/bulk-create-b2b", { orders });
    return data as BulkCreateResponse;
  },

  bulkManifest: async (orderIds: string[]): Promise<{ ordersProcessed: number; errors: Array<{ awb: string; error: string }> }> => {
    const { data } = await api.post("/orders/bulk-manifest", { orderIds });
    return data;
  },

  downloadBulkTemplate: async (): Promise<void> => {
    const { data } = await api.get("/orders/bulk-template", { responseType: "blob" });
    downloadBlob(data, "b2c-bulk-upload-template.csv");
  },

  cancelOrder: async (id: string, reason?: string): Promise<Order> => {
    const { data } = await api.post(`/orders/${id}/cancel`, { reason });
    return data.order as Order;
  },

  /**
   * Cancel a selection. The server runs each order through the same single-order
   * cancel (refund included) and never aborts the batch, so the response is
   * per-order — a partial success is the normal case, not an error.
   */
  bulkCancel: async (
    orderIds: string[],
    reason?: string,
  ): Promise<{
    total: number;
    successCount: number;
    failedCount: number;
    results: Array<{ id: string; success: boolean; orderId?: string; error?: string }>;
  }> => {
    const { data } = await api.post("/orders/bulk-cancel", { orderIds, reason });
    return data;
  },

  getTracking: async (id: string): Promise<TrackingEvent[]> => {
    const { data } = await api.get(`/orders/${id}/tracking`);
    return data as TrackingEvent[];
  },

  // ── NDR ──

  listNdr: async (params?: { page?: number; limit?: number; search?: string; dateFrom?: string; dateTo?: string; sortField?: string; sortOrder?: string }): Promise<{ orders: Order[]; total: number }> => {
    const { data } = await api.get("/orders/ndr/list", { params });
    return data;
  },

  takeNdrAction: async (id: string, payload: { action: "reattempt" | "rto" | "reschedule"; remarks?: string; rescheduledDate?: string }): Promise<void> => {
    await api.post(`/orders/${id}/ndr-action`, payload);
  },

  // ── RTO ──

  listRto: async (params?: { page?: number; limit?: number; search?: string; rtoPhase?: string; dateFrom?: string; dateTo?: string; sortField?: string; sortOrder?: string }): Promise<{ orders: Order[]; total: number }> => {
    const { data } = await api.get("/orders/rto/list", { params });
    return data;
  },
};
