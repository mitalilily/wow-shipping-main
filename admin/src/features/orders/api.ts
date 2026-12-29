import { api } from "@/lib/api";
import type {
  ListOrdersResponse,
  GetOrderDetailResponse,
  OrderStatus,
  TrackingEvent,
  NdrEventItem,
  RtoEventItem,
  OrderListItem,
  ExpandableOrderRelation,
} from "./types";

export interface OrderFiltersParams {
  stage?: string;
  search?: string;
  status?: string;
  orderType?: string;
  paymentType?: string;
  serviceProvider?: string;
  userId?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
  sortField?: string;
  sortOrder?: string;
  // Frontend-driven embedding — see server/src/utils/expand.ts. Pass the
  // relations you actually need on this page; absent ones are omitted.
  expand?: ExpandableOrderRelation[];
}

function withExpand<T extends { expand?: ExpandableOrderRelation[] }>(
  params: T | undefined,
): (Omit<T, "expand"> & { expand?: string }) | undefined {
  if (!params) return params;
  const { expand, ...rest } = params;
  return expand && expand.length > 0
    ? ({ ...rest, expand: expand.join(",") } as Omit<T, "expand"> & { expand: string })
    : (rest as Omit<T, "expand">);
}

export const ordersApi = {
  deleteDraft: async (id: string): Promise<void> => { await api.delete(`/orders/${id}/draft`); },
  list: async (params?: OrderFiltersParams): Promise<ListOrdersResponse> => {
    const { data } = await api.get("/orders", { params: withExpand(params) });
    return data as ListOrdersResponse;
  },

  getById: async (id: string, expand?: ExpandableOrderRelation[]): Promise<GetOrderDetailResponse> => {
    const { data } = await api.get(`/orders/${id}`, {
      params: expand && expand.length > 0 ? { expand: expand.join(",") } : undefined,
    });
    return data as GetOrderDetailResponse;
  },

  // ── Status Management ──

  updateStatus: async (
    id: string,
    payload: {
      status: OrderStatus;
      remarks?: string;
      location?: string;
      ndrReason?: string;
      ndrNextAction?: string;
      rtoCharges?: number;
      codAmount?: number;
    },
  ): Promise<{ order: OrderListItem }> => {
    const { data } = await api.patch(`/orders/${id}/status`, payload);
    return data;
  },

  getTransitions: async (id: string): Promise<{ currentStatus: string; validTransitions: OrderStatus[] }> => {
    const { data } = await api.get(`/orders/${id}/transitions`);
    return data;
  },

  cancelOrder: async (id: string, reason?: string): Promise<{ order: OrderListItem }> => {
    const { data } = await api.post(`/orders/${id}/cancel`, { reason });
    return data;
  },

  // ── Tracking ──

  getTracking: async (id: string): Promise<TrackingEvent[]> => {
    const { data } = await api.get(`/orders/${id}/tracking`);
    return data as TrackingEvent[];
  },

  // ── NDR ──

  listNdr: async (params?: { page?: number; limit?: number; search?: string; dateFrom?: string; dateTo?: string; sortField?: string; sortOrder?: string }): Promise<{ orders: OrderListItem[]; total: number }> => {
    const { data } = await api.get("/orders/ndr/list", { params });
    return data;
  },

  getNdrEvents: async (id: string): Promise<NdrEventItem[]> => {
    const { data } = await api.get(`/orders/${id}/ndr-events`);
    return data as NdrEventItem[];
  },

  recordNdr: async (id: string, payload: { reason: string; remarks?: string; location?: string; nextAction?: string; attemptDate?: string }): Promise<void> => {
    await api.post(`/orders/${id}/ndr`, payload);
  },

  takeNdrAction: async (id: string, payload: { action: "reattempt" | "rto" | "reschedule"; remarks?: string; rescheduledDate?: string }): Promise<void> => {
    await api.post(`/orders/${id}/ndr-action`, payload);
  },

  // ── RTO ──

  listRto: async (params?: { page?: number; limit?: number; search?: string; rtoPhase?: string; dateFrom?: string; dateTo?: string; sortField?: string; sortOrder?: string }): Promise<{ orders: OrderListItem[]; total: number }> => {
    const { data } = await api.get("/orders/rto/list", { params });
    return data;
  },

  getRtoEvents: async (id: string): Promise<RtoEventItem[]> => {
    const { data } = await api.get(`/orders/${id}/rto-events`);
    return data as RtoEventItem[];
  },

  updateRtoPhase: async (id: string, payload: { phase: "initiated" | "in_transit" | "delivered"; remarks?: string; rtoCharges?: number }): Promise<void> => {
    await api.post(`/orders/${id}/rto`, payload);
  },
};
