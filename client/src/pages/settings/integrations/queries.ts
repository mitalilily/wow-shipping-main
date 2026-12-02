import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { integrationsApi } from "./api";
import type { ConnectShopifyTokenPayload, ConnectWooCommercePayload } from "./types";

const INTEGRATIONS_KEY = ["store-integrations"] as const;

export function useIntegrations() {
  return useQuery({
    queryKey: INTEGRATIONS_KEY,
    queryFn: integrationsApi.list,
    // A sync running in the background changes the card, so keep this fresh-ish
    // rather than sticky for five minutes like the other settings screens.
    staleTime: 15_000,
  });
}

export function useIntegration(id: string | null) {
  return useQuery({
    queryKey: [...INTEGRATIONS_KEY, id],
    queryFn: () => integrationsApi.get(id!),
    enabled: Boolean(id),
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: INTEGRATIONS_KEY });
}

export function useConnectWooCommerce() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (payload: ConnectWooCommercePayload) =>
      integrationsApi.connectWooCommerce(payload),
    onSuccess: invalidate,
  });
}

export function useConnectShopifyToken() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (payload: ConnectShopifyTokenPayload) =>
      integrationsApi.connectShopifyToken(payload),
    onSuccess: invalidate,
  });
}

export function useConnectShopify() {
  return useMutation({
    mutationFn: (shop: string) => integrationsApi.connectShopify(shop),
  });
}

export function useSyncIntegration() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => integrationsApi.sync(id),
    onSuccess: invalidate,
  });
}

export function useValidateIntegration() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => integrationsApi.validate(id),
    onSuccess: invalidate,
  });
}

export function useDisconnectIntegration() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => integrationsApi.disconnect(id),
    onSuccess: invalidate,
  });
}
