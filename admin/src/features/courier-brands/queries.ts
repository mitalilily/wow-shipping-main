import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { courierBrandsApi } from "./api";
import { COURIERS_KEY } from "../couriers/queries";
import type {
  CreateCourierBrandPayload,
  ListCourierBrandsResponse,
  UpdateCourierBrandPayload,
} from "./types";

export const COURIER_BRANDS_KEY = ["courier-brands"] as const;

function useInvalidateBrands() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: COURIER_BRANDS_KEY });
    // Courier rows carry the brand name/logo, so they go stale too.
    qc.invalidateQueries({ queryKey: COURIERS_KEY });
  };
}

export function useCourierBrands(params: { activeOnly?: boolean } = {}) {
  return useQuery<ListCourierBrandsResponse>({
    queryKey: [...COURIER_BRANDS_KEY, params],
    queryFn: () => courierBrandsApi.list(params),
  });
}

export function useCreateCourierBrand() {
  const onSuccess = useInvalidateBrands();
  return useMutation({
    mutationFn: (payload: CreateCourierBrandPayload) => courierBrandsApi.create(payload),
    onSuccess,
  });
}

export function useUpdateCourierBrand() {
  const onSuccess = useInvalidateBrands();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdateCourierBrandPayload }) =>
      courierBrandsApi.update(id, payload),
    onSuccess,
  });
}

export function useDeleteCourierBrand() {
  const onSuccess = useInvalidateBrands();
  return useMutation({
    mutationFn: (id: string) => courierBrandsApi.delete(id),
    onSuccess,
  });
}
