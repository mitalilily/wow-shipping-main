import { api } from "./api";
import { downloadBlob } from "./utils";

export interface CodRemittanceItem {
  id: string;
  userId: string;
  orderId: string;
  orderType: "B2B" | "B2C";
  orderNumber: string;
  awbNumber: string;
  courierPartner: string;
  codAmount: number;
  remittableAmount: number;
  status: "pending" | "credited" | "remitted";
  collectedAt: string;
  creditedAt?: string;
  walletTransactionId?: string;
  utrNumber?: string;
  notes?: string;
  user?: {
    email: string | null;
    name: string | null;
    businessName: string | null;
    codRemittanceCycleType?: "dplus" | "weekly" | null;
    codRemittanceCycleDays?: number | null;
    codRemittanceCycleWeekday?: number | null;
    codRemittanceCycleHoldDays?: number | null;
  };
}

export interface CodRemittanceBatch {
  id: string;
  batchNumber: string;
  expectedDate?: string | null;
  remittanceDate?: string | null;
  utrNumber?: string | null;
  codAvailable: number | string;
  deductions: number | string;
  remittedAmount: number | string;
  creditAdjusted: number | string;
  bankPayout: number | string;
  manualPayout: number | string;
  remittanceMethod: string;
  status: string;
  totalAwbs: number;
  sellerName?: string | null;
  sellerEmail?: string | null;
}

export interface CodRemittanceUserGroup {
  userId: string;
  user: NonNullable<CodRemittanceItem["user"]>;
  remittanceCount: number;
  pendingCount: number;
  creditedCount: number;
  totalCodAmount: number;
  totalRemittableAmount: number;
  earliestCollectedAt?: string | null;
  latestCollectedAt?: string | null;
  latestCreditedAt?: string | null;
  remittances: CodRemittanceItem[];
}

export interface CodRemittanceStats {
  remittedTillDate: number;
  remittedCount: number;
  lastRemittanceAmount: number;
  lastRemittanceDate: string | null;
  pendingAmount: number;
  pendingCount: number;
  nextExpectedAmount: number;
  nextExpectedCount: number;
  nextExpectedDate: string | null;
  remittanceCycleType: "dplus" | "weekly";
  remittanceCycleDays: number;
  remittanceCycleWeekday: number;
  remittanceCycleHoldDays: number;
}

export interface ListRemittancesResponse {
  remittances?: CodRemittanceItem[];
  groups?: CodRemittanceUserGroup[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export const codRemittanceApi = {
  batches: async (): Promise<{ batches: CodRemittanceBatch[] }> => {
    const { data } = await api.get<{ batches: CodRemittanceBatch[] }>("/cod-remittance/batches");
    return data;
  },
  downloadBatchReport: async (id: string, filename: string): Promise<void> => {
    const { data } = await api.get(`/cod-remittance/batches/${id}/report`, { responseType: "blob" });
    downloadBlob(data as Blob, filename);
  },
  getStats: async (): Promise<CodRemittanceStats> => {
    const { data } = await api.get<CodRemittanceStats>("/cod-remittance/stats");
    return data;
  },

  list: async (params?: {
    groupBy?: "user";
    status?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
    sortField?: string;
    sortOrder?: string;
  }): Promise<ListRemittancesResponse> => {
    const { data } = await api.get<ListRemittancesResponse>("/cod-remittance/remittances", {
      params,
    });
    return data;
  },

  export: async (params?: {
    status?: string;
    dateFrom?: string;
    dateTo?: string;
  }): Promise<void> => {
    const { data } = await api.get("/cod-remittance/remittances/export", {
      params,
      responseType: "blob",
    });
    downloadBlob(data as Blob, "cod-remittances.csv");
  },

  exportSingle: async (id: string): Promise<Record<string, unknown>> => {
    const { data } = await api.get(`/cod-remittance/remittances/${id}/export`);
    return data as Record<string, unknown>;
  },
};
