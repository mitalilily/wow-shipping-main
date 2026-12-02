import { api } from "@/lib/api";

export type WebhookEndpoint = {
  id: string;
  url: string;
  description: string | null;
  secret: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type WebhookEvent = { event: string; summary: string; description: string };
export type WebhookDelivery = {
  id: string;
  webhookId: string;
  event: string;
  url: string;
  status: "pending" | "delivering" | "retrying" | "success" | "failed";
  attempts: number;
  responseStatus: number | null;
  responseBody: string | null;
  error: string | null;
  nextRetryAt: string | null;
  createdAt: string;
  updatedAt: string;
  payload?: { id?: string; data?: { order_id?: string; awb?: string } };
};

export const webhookApi = {
  list: async () => (await api.get<{ webhooks: WebhookEndpoint[] }>("/webhooks")).data.webhooks,
  events: async () => (await api.get<{ events: WebhookEvent[] }>("/webhooks/events")).data.events,
  deliveries: async (params: Record<string, unknown> = {}) => (await api.get<{ deliveries: WebhookDelivery[]; pagination: { total: number } }>("/webhooks/deliveries", { params })).data,
  endpointDeliveries: async (id: string, params: Record<string, unknown> = {}) => (await api.get<{ deliveries: WebhookDelivery[]; pagination: { total: number } }>(`/webhooks/${id}/deliveries`, { params })).data,
  create: async (input: { url: string; description?: string }) => (await api.post<{ webhook: WebhookEndpoint }>("/webhooks", input)).data.webhook,
  update: async (id: string, input: Partial<Pick<WebhookEndpoint, "url" | "description" | "isActive">>) => (await api.patch<{ webhook: WebhookEndpoint }>(`/webhooks/${id}`, input)).data.webhook,
  remove: async (id: string) => api.delete(`/webhooks/${id}`),
  rotate: async (id: string) => (await api.post<{ webhook: WebhookEndpoint }>(`/webhooks/${id}/rotate-secret`)).data.webhook,
  test: async (id: string, event: string) => (await api.post<{ delivered: boolean; delivery: WebhookDelivery }>(`/webhooks/${id}/test`, { event })).data,
  replay: async (id: string) => api.post(`/webhooks/deliveries/${id}/redeliver`),
};
