import { api as adminApi } from "@/lib/api";
let sellerId = "";
export function setWorkspaceSeller(id: string) {
  sellerId = id;
}
export function getWorkspaceSeller() {
  return sellerId;
}
function url(path: string) {
  path = path.replace("/international/bookings", "/international/orders");
  if (path.startsWith("/global-postcodes")) return { client: adminApi, path };
  if (!sellerId) throw Error("Select a seller first");
  return {
    client: adminApi,
    path: `/international/sellers/${sellerId}/workspace${path}`,
  };
}
export const api = {
  get: (p: string, c?: any) => {
    const x = url(p);
    return x.client.get(x.path, c);
  },
  post: (p: string, d?: any, c?: any) => {
    const x = url(p);
    return x.client.post(x.path, d, c);
  },
  put: (p: string, d?: any, c?: any) => {
    const x = url(p);
    return x.client.put(x.path, d, c);
  },
  delete: (p: string, c?: any) => {
    const x = url(p);
    return x.client.delete(x.path, c);
  },
};
