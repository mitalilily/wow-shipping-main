import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { codRemittanceApi } from "./api";
import type {
  ListRemittancesParams,
  CreditRemittancePayload,
  ConfirmSettlementPayload,
  RemittanceCyclePayload,
} from "./types";

export const COD_REMITTANCE_KEY = ["cod-remittance"] as const;

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: COD_REMITTANCE_KEY });
}

export function useCodRemittanceStats() {
  return useQuery({
    queryKey: [...COD_REMITTANCE_KEY, "stats"],
    queryFn: codRemittanceApi.getStats,
  });
}

export function useCodRemittances(params?: ListRemittancesParams) {
  return useQuery({
    queryKey: [...COD_REMITTANCE_KEY, "list", params],
    queryFn: () => codRemittanceApi.list(params),
  });
}

export function useCreditRemittance() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...payload }: CreditRemittancePayload & { id: string }) =>
      codRemittanceApi.credit(id, payload),
    onSuccess,
  });
}

export function useUpdateNotes() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: ({ id, notes }: { id: string; notes: string }) =>
      codRemittanceApi.updateNotes(id, notes),
    onSuccess,
  });
}

export function useAutoCredit() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: (daysOld?: number) => codRemittanceApi.autoCredit(daysOld),
    onSuccess,
  });
}

export function useCodRemittanceBatches() {
  return useQuery({
    queryKey: [...COD_REMITTANCE_KEY, "batches"],
    queryFn: codRemittanceApi.batches,
  });
}

export function useUpdateRemittanceCycle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: RemittanceCyclePayload) => codRemittanceApi.updateGlobalCycle(payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: COD_REMITTANCE_KEY });
      qc.invalidateQueries({ queryKey: ["users"] });
    },
  });
}

export function useUpdateSellerRemittanceCycle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, ...payload }: RemittanceCyclePayload & { userId: string }) =>
      codRemittanceApi.updateUserCycle(userId, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: COD_REMITTANCE_KEY });
      qc.invalidateQueries({ queryKey: ["users"] });
    },
  });
}

export function usePreviewSettlement() {
  return useMutation({
    mutationFn: (rows: Array<{ awbNumber: string; amount: number }>) =>
      codRemittanceApi.previewSettlementCsv(rows),
  });
}

export function useConfirmSettlement() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: (payload: ConfirmSettlementPayload) =>
      codRemittanceApi.confirmSettlement(payload),
    onSuccess,
  });
}
