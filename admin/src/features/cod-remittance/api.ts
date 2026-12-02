import { api } from "@/lib/api";
import { downloadBlob } from "@/lib/utils";
import type {
  CodRemittanceStats,
  ListRemittancesResponse,
  ListRemittancesParams,
  CreditRemittancePayload,
  CodRemittanceItem,
  SettlementPreviewResponse,
  ConfirmSettlementPayload,
  ConfirmSettlementResponse,
  RemittanceCyclePayload,
  CreditSettlementPreview,
} from "./types";
import type { CodRemittanceBatch } from "./types";

export const codRemittanceApi = {
  batches: async (): Promise<{ batches: CodRemittanceBatch[] }> => {
    const { data } = await api.get("/cod-remittance/batches");
    return data as { batches: CodRemittanceBatch[] };
  },
  downloadBatchReport: async (id: string, filename: string): Promise<void> => {
    const { data } = await api.get(`/cod-remittance/batches/${id}/report`, { responseType: "blob" });
    downloadBlob(data as Blob, filename);
  },
  getStats: async (): Promise<CodRemittanceStats> => {
    const { data } = await api.get("/cod-remittance/stats");
    return data as CodRemittanceStats;
  },

  list: async (params?: ListRemittancesParams): Promise<ListRemittancesResponse> => {
    const { data } = await api.get("/cod-remittance/remittances", { params });
    return data as ListRemittancesResponse;
  },

  getUserRemittances: async (
    userId: string,
    params?: ListRemittancesParams,
  ): Promise<ListRemittancesResponse> => {
    const { data } = await api.get(`/cod-remittance/users/${userId}/remittances`, { params });
    return data as ListRemittancesResponse;
  },

  credit: async (
    id: string,
    payload: CreditRemittancePayload,
  ): Promise<{ message: string; remittance: CodRemittanceItem }> => {
    const { data } = await api.post(`/cod-remittance/remittances/${id}/credit`, payload);
    return data as { message: string; remittance: CodRemittanceItem };
  },

  updateNotes: async (
    id: string,
    notes: string,
  ): Promise<{ message: string; remittance: CodRemittanceItem }> => {
    const { data } = await api.patch(`/cod-remittance/remittances/${id}/notes`, { notes });
    return data as { message: string; remittance: CodRemittanceItem };
  },

  autoCredit: async (
    daysOld?: number,
  ): Promise<{ message: string; credited: number; failed: number }> => {
    const { data } = await api.post("/cod-remittance/remittances/auto-credit", { daysOld });
    return data as { message: string; credited: number; failed: number };
  },

  updateUserCycle: async (
    userId: string,
    payload: RemittanceCyclePayload,
  ): Promise<{ message: string }> => {
    const { data } = await api.patch(`/users/${userId}/cod-remittance-cycle`, payload);
    return data as { message: string };
  },

  updateGlobalCycle: async (
    payload: RemittanceCyclePayload,
  ): Promise<{ message: string; cycleDays: number; updated: number }> => {
    const { data } = await api.patch("/users/cod-remittance-cycle", payload);
    return data as { message: string; cycleDays: number; updated: number };
  },

  previewSettlementCsv: async (
    rows: Array<{ awbNumber: string; amount: number }>,
  ): Promise<SettlementPreviewResponse> => {
    const { data } = await api.post("/cod-remittance/preview-settlement-csv", { rows });
    return data as SettlementPreviewResponse;
  },

  confirmSettlement: async (
    payload: ConfirmSettlementPayload,
  ): Promise<ConfirmSettlementResponse> => {
    const { data } = await api.post("/cod-remittance/confirm-settlement", payload);
    return data as ConfirmSettlementResponse;
  },

  creditSettlementPreview: async (remittanceIds: string[]): Promise<{ settlements: CreditSettlementPreview[] }> => {
    const { data } = await api.post("/credit-billing/settlement-preview", { remittanceIds });
    return data as { settlements: CreditSettlementPreview[] };
  },

  settleAgainstCredit: async (remittanceIds: string[], utrNumber?: string): Promise<{ message: string }> => {
    const { data } = await api.post("/credit-billing/settle", { remittanceIds, utrNumber });
    return data as { message: string };
  },

  downloadCsvTemplate: async (): Promise<void> => {
    const { data } = await api.get("/cod-remittance/csv-template", {
      responseType: "blob",
    });
    downloadBlob(data as Blob, "settlement-csv-template.csv");
  },

  export: async (params?: {
    status?: string;
    search?: string;
    dateFrom?: string;
    dateTo?: string;
  }): Promise<void> => {
    const { data } = await api.get("/cod-remittance/remittances/export", {
      params,
      responseType: "blob",
    });
    downloadBlob(data as Blob, "cod-remittances.csv");
  },
};
