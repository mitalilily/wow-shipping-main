import { api } from "./api";

export interface QuickStats {
  ordersInPeriod?: number;
  /** Backward-compatible alias while older API deployments roll forward. */
  ordersToday: number;
  inTransit: number;
  ndrPending: number;
  rtoPending: number;
}

export interface RecentHomeOrder {
  id: string;
  orderId: string;
  awb: string;
  status: string;
  courierName: string | null;
  city: string;
  contactName: string;
  createdAt: string;
}

export interface StatusBucket {
  status: string;
  count: number;
}

export interface SellerHomeData {
  quickStats: QuickStats;
  wallet: { balance: number };
  codPending: { amount: number; count: number };
  statusDistribution: StatusBucket[];
  recentOrders: RecentHomeOrder[];
}

export interface HomeFilters {
  from?: string;
  to?: string;
  days?: number;
  all?: boolean;
}

export const homeApi = {
  get: async (filters?: HomeFilters): Promise<SellerHomeData> => {
    const { data } = await api.get("/dashboard/home", { params: filters });
    return data as SellerHomeData;
  },
};
