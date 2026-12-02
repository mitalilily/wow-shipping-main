import { api } from "@/lib/api";
import type { BankAccountsResponse, BankAccountResponse } from "./types";

export const adminBankAccountApi = {
  listByUser: async (userId: string): Promise<BankAccountsResponse> => {
    const { data } = await api.get(`/bank-accounts/user/${userId}`);
    return data;
  },

  /**
   * Fetch the cancelled cheque as an object URL. The cheque is stored as a
   * private S3 key and proxy-served through the authenticated admin request,
   * so we pull it as a blob (carrying the auth token) and wrap it in a
   * local object URL the <img>/<iframe> can render.
   */
  fetchChequeBlob: async (id: string): Promise<{ url: string; mime: string }> => {
    const res = await api.get(`/bank-accounts/${id}/cheque`, { responseType: "blob" });
    const blob = res.data as Blob;
    return { url: URL.createObjectURL(blob), mime: blob.type };
  },

  approve: async (id: string): Promise<BankAccountResponse> => {
    const { data } = await api.post(`/bank-accounts/${id}/approve`);
    return data;
  },

  reject: async (
    id: string,
    rejectionReason: string,
  ): Promise<BankAccountResponse> => {
    const { data } = await api.post(`/bank-accounts/${id}/reject`, {
      rejectionReason,
    });
    return data;
  },
};
