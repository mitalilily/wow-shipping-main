import axios, { type InternalAxiosRequestConfig } from "axios";
import { adminViewToken, clearAdminViewToken } from "./adminView";

// ── In-memory access token ──
// Normal seller tokens stay in memory. A delegated admin view uses tab-scoped
// session storage so a page reload cannot silently become a different seller.

let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

// ── Session expiry callback ──
// Called when the refresh token itself is expired/invalid and the user must re-login.
// AuthContext registers a listener to clear the query cache → ProtectedRoute redirects.

type SessionExpiredListener = () => void;
let onSessionExpired: SessionExpiredListener | null = null;

export function setOnSessionExpired(
  listener: SessionExpiredListener | null,
): void {
  onSessionExpired = listener;
}

// ── Axios instance ──

export const api = axios.create({
  baseURL: import.meta.env.DEV
    ? "/api"
    : import.meta.env.VITE_API_URL?.trim() || "/api",
  timeout: 60_000,
  headers: { "Content-Type": "application/json" },
  withCredentials: true, // required for the httpOnly refresh cookie to be sent
});

// ── Asset URLs ──

/**
 * Resolve a server-issued, API-relative asset path (`/api/...`) into something
 * an `<img src>` can actually load.
 *
 * In dev the Vite proxy forwards `/api` to the server, so the path is already
 * correct. In production the panel and the API are separate origins — a bare
 * `/api/...` would hit the static host and 404. Absolute URLs, blob: previews
 * and data: URIs are passed through untouched.
 */
export function apiAssetUrl(path?: string | null): string | undefined {
  if (!path) return undefined;
  if (/^(https?:|blob:|data:)/i.test(path)) return path;

  const base = import.meta.env.DEV
    ? ""
    : import.meta.env.VITE_API_URL?.trim() || "";
  if (!base) return path;
  try {
    // `path` is origin-absolute, so this keeps only the base's origin.
    return new URL(path, base).toString();
  } catch {
    return path;
  }
}

// ── Request interceptor — attach Bearer token ──

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = getAccessToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// ── Response interceptor — silent token refresh on 401 ──

// Tracks whether a refresh is already in-flight so concurrent 401s share one refresh call
let isRefreshing = false;
type RefreshSubscriber = {
  resolve: (token: string) => void;
  reject: (err: Error) => void;
};
let refreshQueue: RefreshSubscriber[] = [];

function drainQueue(token: string): void {
  refreshQueue.forEach(({ resolve }) => resolve(token));
  refreshQueue = [];
}

function rejectQueue(err: Error): void {
  refreshQueue.forEach(({ reject }) => reject(err));
  refreshQueue = [];
}

api.interceptors.response.use(
  (res) => res,
  async (err) => {
    const originalRequest = err.config as InternalAxiosRequestConfig & {
      _retry?: boolean;
    };

    const is401 = err.response?.status === 401;
    const isRefreshEndpoint =
      originalRequest.url?.includes("/auth/refresh") ||
      originalRequest.url?.includes("/demo/session");
    const hadToken = !!originalRequest.headers.Authorization;

    /**
     * A 401 only means *our* session is dead when it came from our auth layer.
     * Some endpoints proxy a third party — connecting a store, for one — and a
     * 401 there is about the credentials the seller just typed, not about them.
     * Reacting to those by refreshing and then logging out threw sellers back to
     * the login screen for typing a wrong store token, losing whatever else they
     * had open. Anything carrying a domain `code` is that kind of failure.
     */
    const isOurAuthFailure = !err.response?.data?.code;

    if (is401 && hadToken && isOurAuthFailure && adminViewToken()) {
      clearAdminViewToken();
      setAccessToken(null);
      onSessionExpired?.();
      return Promise.reject(err);
    }

    // Only refresh if the request had a token (expired token scenario).
    // Skip for login/public endpoints where 401 means bad credentials.
    if (
      is401 &&
      hadToken &&
      isOurAuthFailure &&
      !originalRequest._retry &&
      !isRefreshEndpoint &&
      !/\/auth\/(login|send-otp|verify-otp|google)$/.test(originalRequest.url || "")
    ) {
      originalRequest._retry = true;

      if (isRefreshing) {
        // Another refresh is in-flight — queue this request
        return new Promise<string>((resolve, reject) => {
          refreshQueue.push({ resolve, reject });
        }).then((newToken) => {
          originalRequest.headers.Authorization = `Bearer ${newToken}`;
          return api(originalRequest);
        });
      }

      isRefreshing = true;

      try {
        const { data } = await api.post<{ accessToken: string }>(
          "/auth/refresh",
        );
        setAccessToken(data.accessToken);
        drainQueue(data.accessToken);
        originalRequest.headers.Authorization = `Bearer ${data.accessToken}`;
        return api(originalRequest);
      } catch (refreshErr) {
        setAccessToken(null);
        rejectQueue(refreshErr as Error);
        // Don't nuke session immediately — let TanStack refetch /me to confirm
        // This avoids permanent logout from transient network blips
        onSessionExpired?.();
        return Promise.reject(refreshErr);
      } finally {
        isRefreshing = false;
      }
    }

    // Document downloads ask for responseType "blob", so a failed one arrives
    // as a Blob of JSON — unwrap it or every download error reads "Request
    // failed with status code 400".
    if (
      err.response?.data instanceof Blob &&
      err.response.data.type?.includes("json")
    ) {
      try {
        err.response.data = JSON.parse(await err.response.data.text());
      } catch {
        /* not JSON after all — fall through to the generic message */
      }
    }

    // express-validator returns { errors: [{ msg, path, ... }] } on 400s.
    // Surface those messages instead of axios's generic "Request failed with status code N".
    const validationErrors = err.response?.data?.errors;
    const validationMessage =
      Array.isArray(validationErrors) && validationErrors.length > 0
        ? validationErrors
            .map((e: { msg?: string }) => e?.msg)
            .filter(Boolean)
            .join(", ")
        : null;

    const message =
      validationMessage ??
      err.response?.data?.error ??
      err.response?.data?.message ??
      err.message ??
      "Something went wrong";
    const error = new Error(message);
    // Preserve HTTP status so callers can distinguish 4xx from 5xx
    (error as any).status = err.response?.status;
    // Expose raw validation errors so bulk flows can map them per-row
    // (e.g. path "orders[2].buyerName" → row index 2).
    if (Array.isArray(validationErrors)) {
      (error as any).validationErrors = validationErrors;
    }
    return Promise.reject(error);
  },
);
