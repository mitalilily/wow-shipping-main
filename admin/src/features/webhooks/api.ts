import { api } from "@/lib/api";

export type AdminWebhookDelivery = {
  id: string; webhookId: string; event: string; eventId: string | null; url: string;
  payload: Record<string, unknown> | null;
  status: string; attempts: number; responseStatus: number | null; responseBody: string | null;
  replayCount: number;
  attemptHistory: Array<{
    cycle: number; attempt: number; startedAt: string; completedAt: string; durationMs: number;
    outcome: "success" | "retrying" | "failed"; responseStatus: number | null;
    responseBody: string | null; error: string | null;
  }>;
  error: string | null; nextRetryAt: string | null; createdAt: string; updatedAt: string;
  orderId: string | null; awb: string | null; sellerId: string; sellerName: string; sellerEmail: string | null;
};
export type AdminWebhookEndpoint = {
  id: string; userId: string; url: string; description: string | null; isActive: boolean;
  sellerName: string; sellerEmail: string | null; sent24h: number; lastResultAt: string | null; createdAt: string;
};
export type WebhookHealth = {
  windowHours: number;
  totals: { total: number; delivered: number; failed: number; pending: number; successRate: number };
  endpoints: { total: number; active: number; paused: number; failing: number };
  topErrors: Array<{ error: string; count: number }>;
  failingEndpoints: Array<{ webhookId: string; url: string; sellerId: string; sellerName: string; failures: number; lastFailureAt: string }>;
};

export const adminWebhookApi = {
  health: async () => (await api.get<WebhookHealth>("/webhooks/health")).data,
  deliveries: async (params: Record<string, unknown>) => (await api.get<{ deliveries: AdminWebhookDelivery[]; stats: { delivered: number; failed: number; pending: number; retrying: number }; pagination: { page: number; limit: number; total: number } }>("/webhooks/deliveries", { params })).data,
  endpoints: async (params: Record<string, unknown>) => (await api.get<{ endpoints: AdminWebhookEndpoint[]; pagination: { page: number; limit: number; total: number } }>("/webhooks/endpoints", { params })).data,
  toggle: async (id: string, isActive: boolean) => api.patch(`/webhooks/endpoints/${id}`, { isActive }),
  replay: async (id: string) => api.post(`/webhooks/deliveries/${id}/redeliver`),
};
