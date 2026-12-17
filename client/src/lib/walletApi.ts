import { api } from "./api";

export interface WalletBalance {
  balance: number;
  currency: string;
}

export interface CreditTransaction {
  id: string;
  accountId: string;
  userId: string;
  type: "draw" | "cod_adjustment" | "reversal" | "manual_adjustment" | "limit_assigned" | "limit_updated" | string;
  amount: string | number;
  balanceBefore: string | number;
  balanceAfter: string | number;
  referenceType?: string | null;
  referenceId?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  sellerName?: string | null;
  sellerCode?: string | null;
  email?: string | null;
}

export interface CreditSummary {
  account: {
    id?: string;
    creditLimit: string | number;
    usedCredit: string | number;
    availableCredit: string | number;
    isActive: boolean;
    dueDate?: string | null;
  };
  transactions: CreditTransaction[];
}

export interface WalletTransaction {
  id: string;
  walletId: string;
  amount: number;
  currency: string;
  type: "credit" | "debit";
  reason: string;
  ref?: string;
  meta?: Record<string, unknown>;
  createdAt: string;
}

export interface WalletTransactionStats {
  totalCredits: number;
  totalDebits: number;
}

export interface WalletRechargeSettings {
  minimumAmount: number;
  maximumAmount: number;
  payment: {
    upi: { id: string; payee: string; qr: string };
    bank: { holder: string; branch: string; accountType: string; account: string; ifsc: string };
  } | null;
}

export interface WalletTransactionsResponse {
  transactions: WalletTransaction[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  stats: WalletTransactionStats;
  courierOptions: string[];
}

export const walletApi = {
  getBalance: async (): Promise<WalletBalance> => {
    const { data } = await api.get<WalletBalance>("/wallet/balance");
    return data;
  },

  getTransactions: async (params?: {
    type?: "credit" | "debit";
    serviceProvider?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
    sortField?: string;
    sortOrder?: string;
  }): Promise<WalletTransactionsResponse> => {
    const { data } = await api.get<WalletTransactionsResponse>(
      "/wallet/transactions",
      { params },
    );
    return data;
  },

  getCreditSummary: async (): Promise<CreditSummary> => {
    const { data } = await api.get<CreditSummary>("/wallet/credit-summary");
    return data;
  },

  getRechargeSettings: async (): Promise<WalletRechargeSettings> => {
    const { data } = await api.get<WalletRechargeSettings>("/wallet/recharge/settings");
    return data;
  },

};
