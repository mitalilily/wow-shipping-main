import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { ordersApi, type CreateOrderPayload, type DraftOrderPayload, type TrackingEvent, type OrderListParams, type BulkCreateResponse, type ShipDraftItem, type PickupChoice } from "@/lib/ordersApi";
import { toast } from "sonner";

export const ORDERS_QUERY_KEY = ["orders"] as const;
export function useUndoConfirmOrder() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: ordersApi.unconfirm,
    onSuccess: () => { queryClient.invalidateQueries({queryKey:ORDERS_QUERY_KEY}); toast.success("Confirmation undone",{description:"Order returned to New as a draft."}); },
    onError: (error:Error) => toast.error("Couldn't undo confirmation",{description:error.message}),
  });
}
export function useConfirmOrder() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: ordersApi.confirm,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      toast.success("Order confirmed", { description: "Still a draft — book it individually or in bulk when ready." });
    },
    onError: (error: Error) => toast.error("Couldn't confirm order", { description: error.message }),
  });
}

/**
 * Booking confirmation line for a seller-facing toast.
 *
 * Sellers must only ever see the courier's own name (`courierName`, resolved
 * from couriers.name) — never `serviceProvider`, which is the aggregator /
 * provider slug behind the white label. When the courier name is missing we
 * show the AWB alone rather than leaking the provider as a fallback.
 */
function bookingSummary(order: { awb?: string | null; courierName?: string | null }): string {
  const awb = order.awb ? `AWB: ${order.awb}` : "";
  return order.courierName ? [awb, order.courierName].filter(Boolean).join(" — ") : awb;
}

// ── Draft orders ──

export function useSaveDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id?: string; payload: DraftOrderPayload }) =>
      id ? ordersApi.updateDraft(id, payload) : ordersApi.saveDraft(payload),
    onSuccess: (_order, { id }) => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      toast.success(id ? "Draft updated" : "Saved to drafts", {
        description: "You can ship it later from the Orders page.",
      });
    },
    onError: (error: Error) => {
      toast.error("Couldn't save draft", { description: error.message });
    },
  });
}

export function useShipDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: CreateOrderPayload }) =>
      ordersApi.shipDraft(id, payload),
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      toast.success("Order booked", { description: bookingSummary(order) });
    },
    onError: (error: Error) => {
      toast.error("Failed to ship order", { description: error.message });
    },
  });
}

/**
 * Book a selection of drafts in one go.
 *
 * Partial success is the normal outcome — one unserviceable order shouldn't
 * read as a failed batch — so the toast names how many booked and surfaces the
 * first real reason for the rest.
 */
export function useShipDrafts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ items, pickup }: { items: ShipDraftItem[]; pickup?: PickupChoice }) =>
      ordersApi.shipDrafts(items, pickup),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      // Every booking debits the wallet, so the header figure is stale.
      queryClient.invalidateQueries({ queryKey: ["wallet"] });
      if (result.failedCount === 0) {
        toast.success(`${result.successCount} order${result.successCount !== 1 ? "s" : ""} booked`, {
          description: "Labels are ready — manifest them when you're set to hand over.",
        });
      } else {
        toast.warning(`${result.successCount} booked, ${result.failedCount} failed`, {
          description: result.results.find((r) => !r.success)?.error,
        });
      }
    },
    onError: (error: Error) => {
      toast.error("Bulk booking failed", { description: error.message });
    },
  });
}

export function useDeleteDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => ordersApi.deleteDraft(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      toast.success("Draft deleted");
    },
    onError: (error: Error) => {
      toast.error("Couldn't delete draft", { description: error.message });
    },
  });
}

export function useBulkDeleteDrafts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderIds: string[]) => ordersApi.bulkDeleteDrafts(orderIds),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      if (result.failedCount === 0) {
        toast.success(`${result.successCount} draft${result.successCount !== 1 ? "s" : ""} deleted`);
      } else {
        toast.warning(`${result.successCount} deleted, ${result.failedCount} couldn't be`, {
          description: result.results.find((r) => !r.success)?.error,
        });
      }
    },
    onError: (error: Error) => {
      toast.error("Couldn't delete drafts", { description: error.message });
    },
  });
}

export function useMergeDrafts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderIds: string[]) => ordersApi.mergeDrafts(orderIds),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      toast.success(`${result.mergedCount} drafts merged`, {
        description: `Merged into ${result.order.orderId}. Review it once, then ship.`,
      });
    },
    onError: (error: Error) => {
      toast.error("Couldn't merge drafts", { description: error.message });
    },
  });
}

export function useCloneOrderToDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) => ordersApi.cloneToDraft(orderId),
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      toast.success("Shipment cloned to draft", {
        description: `${order.orderId} is ready to review and ship.`,
      });
    },
    onError: (error: Error) => {
      toast.error("Couldn't clone shipment", { description: error.message });
    },
  });
}

export function useCreateOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateOrderPayload) => ordersApi.create(payload),
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      toast.success("Order created successfully", { description: bookingSummary(order) });
    },
    onError: (error: Error) => {
      toast.error("Failed to create order", {
        description: error.message,
      });
    },
  });
}

export function useOrders(params?: OrderListParams) {
  return useQuery({
    queryKey: [...ORDERS_QUERY_KEY, "list", params],
    queryFn: () => ordersApi.getAll(params),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

export function useOrder(id: string) {
  return useQuery({
    queryKey: [...ORDERS_QUERY_KEY, id],
    queryFn: () => ordersApi.getById(id),
    enabled: !!id,
  });
}

export function useBulkCreateOrders() {
  const queryClient = useQueryClient();
  return useMutation<BulkCreateResponse, Error, CreateOrderPayload[]>({
    mutationFn: (orders) => ordersApi.bulkCreate(orders),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      if (result.failedCount === 0) {
        toast.success(`${result.successCount} order${result.successCount !== 1 ? "s" : ""} created`);
      } else {
        toast.warning(`${result.successCount} succeeded, ${result.failedCount} failed`, {
          description: "Check the results below for per-row errors.",
        });
      }
    },
    onError: (error) => {
      toast.error("Bulk upload failed", { description: error.message });
    },
  });
}

export function useBulkManifest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderIds: string[]) => ordersApi.bulkManifest(orderIds),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      if (result.errors.length > 0) {
        // Partial success — some orders failed the courier pickup. Warn (not
        // success) and surface the actual reason so it's actionable.
        toast.warning(`Pickup requested for ${result.ordersProcessed}, ${result.errors.length} failed`, {
          description: result.errors[0]?.error,
        });
      } else {
        toast.success(`Pickup requested for ${result.ordersProcessed} order(s)`, {
          description: "Manifest generated — hand it over with the shipments",
        });
      }
    },
    onError: (error: Error) => {
      toast.error("Pickup request failed", { description: error.message });
    },
  });
}

export function useManifestOrders() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderIds: string[]) => ordersApi.manifestOrders(orderIds),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      if (result.errors.length > 0) {
        // Partial success (total failure now returns a non-2xx → onError).
        toast.warning(`Pickup requested for ${result.ordersProcessed}, ${result.errors.length} failed`, {
          description: result.errors[0]?.error,
        });
      } else {
        toast.success(`Pickup requested for ${result.ordersProcessed} order(s)`, {
          description: "Manifest generated — hand it over with the shipments",
        });
      }
    },
    onError: (error: Error) => {
      toast.error("Pickup request failed", { description: error.message });
    },
  });
}

export function useCancelOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) => ordersApi.cancelOrder(id, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      toast.success("Order cancelled");
    },
    onError: (error: Error) => {
      toast.error("Cancel failed", { description: error.message });
    },
  });
}

export function useBulkCancel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderIds, reason }: { orderIds: string[]; reason?: string }) =>
      ordersApi.bulkCancel(orderIds, reason),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      // Wallet balance changes with every refund, so the header figure is stale
      // the moment a cancel goes through.
      queryClient.invalidateQueries({ queryKey: ["wallet"] });
      if (result.failedCount === 0) {
        toast.success(`${result.successCount} order(s) cancelled`, {
          description: "Freight charges refunded to your wallet.",
        });
      } else {
        toast.warning(`${result.successCount} cancelled, ${result.failedCount} failed`, {
          description: result.results.find((r) => !r.success)?.error,
        });
      }
    },
    onError: (error: Error) => {
      toast.error("Bulk cancel failed", { description: error.message });
    },
  });
}

export function useOrderTracking(id: string) {
  return useQuery<TrackingEvent[]>({
    queryKey: [...ORDERS_QUERY_KEY, "tracking", id],
    queryFn: () => ordersApi.getTracking(id),
    enabled: !!id,
  });
}

// ── NDR ──

export function useNdrOrders(params: { page?: number; limit?: number; search?: string; dateFrom?: string; dateTo?: string; sortField?: string; sortOrder?: string } = {}) {
  return useQuery({
    queryKey: [...ORDERS_QUERY_KEY, "ndr", params],
    queryFn: () => ordersApi.listNdr(params),
  });
}

export function useNdrAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...payload }: { id: string; action: "reattempt" | "rto" | "reschedule"; remarks?: string; rescheduledDate?: string }) =>
      ordersApi.takeNdrAction(id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      toast.success("NDR action submitted");
    },
    onError: (error: Error) => {
      toast.error("NDR action failed", { description: error.message });
    },
  });
}

// ── RTO ──

export function useRtoOrders(params: { page?: number; limit?: number; search?: string; rtoPhase?: string; dateFrom?: string; dateTo?: string; sortField?: string; sortOrder?: string } = {}) {
  return useQuery({
    queryKey: [...ORDERS_QUERY_KEY, "rto", params],
    queryFn: () => ordersApi.listRto(params),
  });
}
