import { useQuery } from "@tanstack/react-query";
import { Loader2, Store as StoreIcon } from "lucide-react";
import { api } from "@/lib/api";

/**
 * Which storefronts this seller has connected.
 *
 * Support otherwise has to ask the seller to read it off their own screen —
 * and "orders stopped arriving" is nearly always answered by the status and
 * webhook count on this card.
 */

interface UserStore {
  id: string;
  platform: "shopify" | "woocommerce";
  name: string;
  storeDomain: string;
  status: string;
  authMode?: "oauth" | "token";
  webhooksRegistered: number;
  importedOrders?: number;
  lastSyncAt: string | null;
  lastError: string | null;
}

const STATUS_STYLES: Record<string, string> = {
  active: "bg-success/10 text-success border-success/30",
  connecting: "bg-accent/10 text-accent border-accent/30",
  error: "bg-danger/10 text-danger border-danger/30",
  reauth_required: "bg-danger/10 text-danger border-danger/30",
  disconnected: "bg-muted/10 text-muted border-border-light",
};

function relative(iso: string | null): string {
  if (!iso) return "never";
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (Number.isNaN(minutes)) return "never";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function UserStoresCard({ userId }: { userId: string }) {
  const { data, isLoading } = useQuery({
    queryKey: ["admin-user-stores", userId],
    queryFn: async (): Promise<UserStore[]> => {
      const { data } = await api.get(`/admin/users/${userId}/store-integrations`);
      return data.integrations ?? [];
    },
  });

  return (
    <div className="bg-background-elevated border border-border-light rounded-xl p-5">
      <h3 className="text-sm font-semibold text-foreground mb-1">Connected stores</h3>

      {isLoading && (
        <div className="flex items-center gap-2 py-4 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      )}

      {!isLoading && (data?.length ?? 0) === 0 && (
        <p className="py-3 text-sm text-muted">
          No storefronts connected. This seller's orders come from the panel, bulk uploads or the
          API.
        </p>
      )}

      <div className="space-y-2.5">
        {data?.map((store) => (
          <div key={store.id} className="rounded-lg border border-border-light p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                <StoreIcon size={13} className="shrink-0 text-muted" />
                <span className="truncate text-sm font-medium text-foreground">{store.name}</span>
              </span>
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                  STATUS_STYLES[store.status] ?? STATUS_STYLES.disconnected
                }`}
              >
                {store.status.replace("_", " ")}
              </span>
            </div>

            <p className="mt-1 truncate text-xs text-muted">{store.storeDomain}</p>

            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted">
              <span className="capitalize">{store.platform}</span>
              {store.authMode && (
                <span>{store.authMode === "token" ? "own app" : "authorized"}</span>
              )}
              <span>{store.webhooksRegistered} webhooks</span>
              {typeof store.importedOrders === "number" && (
                <span>{store.importedOrders} orders</span>
              )}
              <span>synced {relative(store.lastSyncAt)}</span>
            </p>

            {store.lastError && (
              <p className="mt-1.5 rounded border border-danger/20 bg-danger/5 p-2 text-[11px] leading-relaxed text-danger">
                {store.lastError}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
