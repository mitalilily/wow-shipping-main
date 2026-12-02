import { api } from "./api";

export type TicketStatus = "open" | "pending" | "resolved" | "closed";
export type TicketPriority = "low" | "medium" | "high" | "urgent";
export type TicketCategory = "order" | "payment" | "kyc" | "wallet" | "technical" | "general";

export interface TicketAttachment {
  id: string;
  name: string;
  contentType: string;
  size: number;
}

export interface TicketMessage {
  id: string;
  fromRole: "seller" | "admin";
  fromUserId: string;
  body: string;
  attachments?: TicketAttachment[];
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  ticketNumber: string;
  userId: string | { id: string; name?: string; email?: string; businessName?: string };
  subject: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  relatedOrderId?: string;
  messages?: TicketMessage[];
  lastMessageAt: string;
  unreadBySeller: number;
  unreadByAdmin: number;
  createdAt: string;
}

export interface CreateTicketPayload {
  subject: string;
  message: string;
  category?: TicketCategory;
  priority?: TicketPriority;
  relatedOrderId?: string;
  attachments?: File[];
}

function buildReplyFormData(message: string, attachments?: File[]): FormData {
  const fd = new FormData();
  fd.append("message", message);
  (attachments ?? []).forEach((f) => fd.append("attachments", f));
  return fd;
}

// The server (Drizzle/Postgres) keeps legacy Mongo fields — ticketNumber,
// lastMessageAt, unread counts, relatedOrderId — inside a `metadata` blob, and
// message / attachment ids as `_id`. Flatten all of that into the client-facing
// shape so the views can read plain top-level fields (mirrors the admin app).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeTicket(raw: any): SupportTicket {
  const meta = raw?.metadata ?? {};
  return {
    id: raw.id,
    ticketNumber: meta.ticketNumber ?? "",
    userId: raw.userId,
    subject: raw.subject,
    category: raw.category,
    priority: raw.priority,
    status: raw.status,
    relatedOrderId: meta.relatedOrderId,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    messages: (raw.messages ?? []).map((m: any) => ({
      id: m.id ?? m._id,
      fromRole: m.fromRole,
      fromUserId: m.fromUserId,
      body: m.body,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      attachments: (m.attachments ?? []).map((a: any) => ({
        id: a.id ?? a._id,
        name: a.name,
        contentType: a.contentType,
        size: a.size,
      })),
      createdAt: m.createdAt,
    })),
    lastMessageAt: meta.lastMessageAt ?? raw.updatedAt ?? raw.createdAt,
    unreadBySeller: meta.unreadBySeller ?? 0,
    unreadByAdmin: meta.unreadByAdmin ?? 0,
    createdAt: raw.createdAt,
  };
}

export const supportApi = {
  list: async (status?: TicketStatus) => {
    const { data } = await api.get<{ items: unknown[] }>("/support-tickets", {
      params: { status },
    });
    return (data.items ?? []).map(normalizeTicket);
  },
  get: async (id: string) => {
    const { data } = await api.get<{ ticket: unknown }>(`/support-tickets/${id}`);
    return normalizeTicket(data.ticket);
  },
  create: async (payload: CreateTicketPayload) => {
    const fd = new FormData();
    fd.append("subject", payload.subject);
    fd.append("message", payload.message);
    if (payload.category) fd.append("category", payload.category);
    if (payload.priority) fd.append("priority", payload.priority);
    if (payload.relatedOrderId) fd.append("relatedOrderId", payload.relatedOrderId);
    (payload.attachments ?? []).forEach((f) => fd.append("attachments", f));
    // Leave Content-Type unset so the browser injects the boundary parameter.
    const { data } = await api.post<{ ticket: unknown }>("/support-tickets", fd, {
      headers: { "Content-Type": undefined },
    });
    return normalizeTicket(data.ticket);
  },
  reply: async (id: string, message: string, attachments?: File[]) => {
    const { data } = await api.post<{ ticket: unknown }>(
      `/support-tickets/${id}/reply`,
      buildReplyFormData(message, attachments),
      { headers: { "Content-Type": undefined } },
    );
    return normalizeTicket(data.ticket);
  },
  reopen: async (id: string) => {
    const { data } = await api.post<{ ticket: unknown }>(
      `/support-tickets/${id}/reopen`,
      {},
    );
    return normalizeTicket(data.ticket);
  },
  attachmentPath: (ticketId: string, attachmentId: string) =>
    `/support-tickets/${ticketId}/attachments/${attachmentId}`,
};
