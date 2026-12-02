import { api, setAccessToken } from "./api";
import type { User } from "@/contexts/AuthContext";
let pending: Promise<User> | null = null;
export function startSellerDemo(): Promise<User> {
  if (pending) return pending;
  pending = (async () => {
    const { data } = await api.post("/demo/session");
    sessionStorage.setItem("wowshipping:demo-mode", "true");
    setAccessToken(data.accessToken);
    return data.user;
  })().finally(() => {
    pending = null;
  });
  return pending;
}
