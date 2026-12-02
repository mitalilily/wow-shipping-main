import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { walletsApi } from "./api";
import type {
  ListWalletsParams,
  ListTransactionsParams,
  AdjustWalletPayload,
  UpdateWalletRechargeSettingsPayload,
} from "./types";

export const WALLETS_KEY = ["wallets"];
export const WALLET_RECHARGE_SETTINGS_KEY = [...WALLETS_KEY, "recharge-settings"];

export function useWallets(params?: ListWalletsParams) {
  return useQuery({
    queryKey: [...WALLETS_KEY, params],
    queryFn: () => walletsApi.list(params),
  });
}

export function useWalletTransactions(params: ListTransactionsParams) {
  return useQuery({
    queryKey: [...WALLETS_KEY, "transactions", params],
    queryFn: () => walletsApi.transactions(params),
    enabled: !!params.userId,
  });
}

export function useAdjustWallet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, ...payload }: AdjustWalletPayload & { userId: string }) =>
      walletsApi.adjust(userId, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: WALLETS_KEY }),
  });
}

export function useWalletRechargeSettings() {
  return useQuery({
    queryKey: WALLET_RECHARGE_SETTINGS_KEY,
    queryFn: walletsApi.getRechargeSettings,
  });
}

export function useUpdateWalletRechargeSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: UpdateWalletRechargeSettingsPayload) =>
      walletsApi.updateRechargeSettings(payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: WALLET_RECHARGE_SETTINGS_KEY });
    },
  });
}
