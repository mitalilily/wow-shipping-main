import { useQuery } from "@tanstack/react-query";
import { homeApi, type HomeFilters } from "@/lib/homeApi";

export const HOME_QUERY_KEY = ["home"] as const;

export function useHome(filters?: HomeFilters) {
  return useQuery({
    queryKey: [...HOME_QUERY_KEY, filters],
    queryFn: () => homeApi.get(filters),
    staleTime: 30_000, // 30s — home page should feel fresh
    refetchInterval: 2 * 60_000, // auto-refresh every 2 minutes
  });
}
