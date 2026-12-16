import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
export function usePickupAddresses() {
  return useQuery<any[]>({
    queryKey: ["workspace-pickups"],
    queryFn: async () => (await api.get("/pickup-addresses")).data.addresses,
  });
}
