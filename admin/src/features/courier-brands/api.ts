import { api } from "@/lib/api";
import type {
  CourierBrandListItem,
  CreateCourierBrandPayload,
  ListCourierBrandsResponse,
  UpdateCourierBrandPayload,
} from "./types";

export const courierBrandsApi = {
  list: async (params?: { activeOnly?: boolean }): Promise<ListCourierBrandsResponse> => {
    const { data } = await api.get("/couriers/brands", { params });
    return data as ListCourierBrandsResponse;
  },

  create: async (payload: CreateCourierBrandPayload): Promise<CourierBrandListItem> => {
    const { data } = await api.post("/couriers/brands", payload);
    return data.brand as CourierBrandListItem;
  },

  update: async (id: string, payload: UpdateCourierBrandPayload): Promise<CourierBrandListItem> => {
    const { data } = await api.patch(`/couriers/brands/${id}`, payload);
    return data.brand as CourierBrandListItem;
  },

  delete: async (id: string): Promise<{ message: string }> => {
    const { data } = await api.delete(`/couriers/brands/${id}`);
    return data as { message: string };
  },
};
