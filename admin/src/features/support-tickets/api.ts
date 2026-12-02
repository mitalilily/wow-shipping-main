import { api } from "@/lib/api";
import type { SupportTicket, TicketStatus, TicketPriority } from "./types";

// The server (Drizzle/Postgres) stores legacy Mongo fields — ticketNumber,
// lastMessageAt, unread counts, relatedOrderId — inside a `metadata` blob, joins
// the seller under `user` (with `userId` as a plain string), and keeps message /
// attachment ids as `_id`. Flatten all of that into the client-facing shape so the
// views can read plain top-level fields.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeTicket(raw: any): SupportTicket {
  const meta = raw?.metadata ?? {};
  return {
    id: raw.id,
    ticketNumber: meta.ticketNumber ?? "",
    userId: typeof raw.userId === "string" ? raw.userId : raw.userId?.id ?? "",
    user: raw.user ?? (typeof raw.userId === "object" ? raw.userId : null),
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
    closedAt: raw.closedAt ?? null,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export const supportTicketsApi = {
  list: async (status?: TicketStatus): Promise<SupportTicket[]> => {
    const { data } = await api.get<{ items: unknown[] }>("/support-tickets", {
      params: { status },
    });
    return (data.items ?? []).map(normalizeTicket);
  },
  get: async (id: string): Promise<SupportTicket> => {
    const { data } = await api.get<{ ticket: unknown }>(`/support-tickets/${id}`);
    return normalizeTicket(data.ticket);
  },
  reply: async (
    id: string,
    message: string,
    attachments?: File[],
  ): Promise<SupportTicket> => {
    const fd = new FormData();
    fd.append("message", message);
    (attachments ?? []).forEach((f) => fd.append("attachments", f));
    // Leave Content-Type unset so the browser injects the boundary parameter.
    const { data } = await api.post<{ ticket: unknown }>(
      `/support-tickets/${id}/reply`,
      fd,
      { headers: { "Content-Type": undefined } },
    );
    return normalizeTicket(data.ticket);
  },
  attachmentPath: (ticketId: string, attachmentId: string) =>
    `/support-tickets/${ticketId}/attachments/${attachmentId}`,
  updateStatus: async (
    id: string,
    update: { status?: TicketStatus; priority?: TicketPriority },
  ): Promise<SupportTicket> => {
    const { data } = await api.patch<{ ticket: unknown }>(
      `/support-tickets/${id}`,
      update,
    );
    return normalizeTicket(data.ticket);
  },
};
