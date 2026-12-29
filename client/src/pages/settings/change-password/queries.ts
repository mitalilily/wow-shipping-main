import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SESSION_QUERY_KEY } from "@/queries/useAuth";
import type { User } from "@/contexts/AuthContext";
import { passwordApi, type ChangePasswordPayload } from "./api";

export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: ChangePasswordPayload) => passwordApi.change(payload),
    onSuccess: () => {
      queryClient.setQueryData<User | null>(SESSION_QUERY_KEY, old => old ? { ...old, hasPassword: true } : old);
      queryClient.setQueryData<User | null>(["auth", "password-setup-state"], old => old ? { ...old, hasPassword: true } : old);
      queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
    },
  });
}
