import { api } from "./api";

export interface PriorityCourier {
  courierId: string;
  name: string;
  logo: string | null;
  priority?: number;
}

export interface CourierPriorityResponse {
  priority: PriorityCourier[];
  available: PriorityCourier[];
}

export const courierPriorityApi = {
  get: async (): Promise<CourierPriorityResponse> => {
    const { data } = await api.get("/courier-priorities");
    return data as CourierPriorityResponse;
  },
  save: async (courierIds: string[]): Promise<{ priority: PriorityCourier[] }> => {
    const { data } = await api.put("/courier-priorities", { courierIds });
    return data as { priority: PriorityCourier[] };
  },
};
