import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  Package,
  PlugZap,
  RefreshCw,
  ShieldAlert,
  ShoppingBag,
  Store,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { CopyValue } from "@/components/common/CopyValue";
import {
  useConnectShopifyToken,
  useConnectWooCommerce,
  useDisconnectIntegration,
  useIntegrations,
  useSyncIntegration,
  useValidateIntegration,
} from "./queries";
import type { StoreIntegration, StoreIntegrationStatus, StorePlatform } from "./types";

/* ─────────────────────────── Presentation ─────────────────────────── */

const PLATFORMS: Record<
  StorePlatform,
  { label: string; blurb: string; icon: typeof Store; accent: string }
> = {
  woocommerce: {
    label: "WooCommerce",
    blurb: "Sync orders from your WordPress store using REST API keys.",
    icon: Store,
    accent: "text-[#7f54b3]",
  },
  shopify: {
    label: "Shopify",
    blurb: "Authorize once — orders sync in, tracking flows back as fulfilments.",
    icon: ShoppingBag,
    accent: "text-[#5a8f3d]",
  },
};

/**
 * Exactly what a seller must tick when creating their own custom app. Shown as
 * one copyable line because Shopify's scope picker accepts a paste, and because
 * a seller transcribing six scope names by hand will get one wrong and then see
 * a permissions error three screens later.
 */
const SHOPIFY_CUSTOM_APP_SCOPES =
  "read_orders,write_orders,read_fulfillments,write_fulfillments,write_merchant_managed_fulfillment_orders,read_products";

const STATUS_UI: Record<
  StoreIntegrationStatus,
  { label: string; className: string; icon: typeof CheckCircle2 }
> = {
  active: {
    label: "Connected",
    className: "text-success bg-success/10 border-success/30",
    icon: CheckCircle2,
  },
  connecting: {
    label: "Connecting…",
    className: "text-accent bg-accent/10 border-accent/30",
    icon: Loader2,
  },
  error: {
    label: "Needs attention",
    className: "text-error bg-error/10 border-error/30",
    icon: AlertTriangle,
  },
  reauth_required: {
    label: "Reconnect required",
    className: "text-error bg-error/10 border-error/30",
    icon: ShieldAlert,
  },
  disconnected: {
    label: "Disconnected",
    className: "text-muted bg-muted/10 border-border-light",
    icon: X,
  },
};

/** "2 minutes ago" without pulling in another date library. */
function relativeTime(iso: string | null): string {
  if (!iso) return "never";
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs)) return "never";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/**
 * Turn whatever the server said into something a merchant can act on. The
 * server message is still shown underneath — this is the "what do I do now".
 */
function guidanceFor(integration: StoreIntegration): string | null {
  switch (integration.status) {
    case "reauth_required":
      return integration.platform === "shopify"
        ? "Shopify no longer accepts our access token. Reconnect the store to re-authorize."
        : "The store rejected our API key. Generate a new Read/Write key in WooCommerce and reconnect.";
    case "error":
      return "We couldn't reach the store on the last attempt. Check that it's online, then run Validate.";
    case "disconnected":
      return "This store is disconnected. Existing orders are kept; connect again to resume syncing.";
    default:
      return null;
  }
}

/* ────────────────────────────── Page ──────────────────────────────── */

export default function IntegrationsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const { data: integrations, isLoading } = useIntegrations();
  const connectWoo = useConnectWooCommerce();
  const connectShopifyToken = useConnectShopifyToken();
  const syncMutation = useSyncIntegration();
  const validateMutation = useValidateIntegration();
  const disconnectMutation = useDisconnectIntegration();

  const [openForm, setOpenForm] = useState<StorePlatform | null>(null);
  const [wooForm, setWooForm] = useState({
    storeUrl: "",
    consumerKey: "",
    consumerSecret: "",
    name: "",
  });
  const [tokenForm, setTokenForm] = useState({
    shop: "",
    clientId: "",
    clientSecret: "",
    name: "",
  });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState<StoreIntegration | null>(null);

  // This page answers to /channels (a top-level nav entry) and to the legacy
  // /settings/* paths. Only the latter has a Settings hub to go back up to;
  // from the nav entry the arrow would point at a screen the seller was never
  // on, so it isn't rendered there.
  const { pathname } = useLocation();
  const insideSettings = pathname.startsWith("/settings");

  // The Shopify callback redirects back here with the outcome in the query
  // string — surface it once, then clean the URL.
  useEffect(() => {
    const connected = searchParams.get("connected");
    const error = searchParams.get("error");
    if (!connected && !error) return;
    if (connected) toast.success("Store connected — importing your recent orders now");
    if (error) toast.error(error);
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  /**
   * Shopify also lands here from its *app launch* URL — a merchant opening our
   * app from their Shopify admin arrives with `?shop=…&hmac=…&host=…` and no
   * authorization code. That used to be a dead end: the page rendered as if
   * they had navigated in themselves, with a shop name sitting unused in the
   * URL. Open the Shopify form on their behalf with the domain already filled
   * so the trip finishes somewhere.
   */
  const launchedFromShop = searchParams.get("shop");
  useEffect(() => {
    if (!launchedFromShop || searchParams.get("connected")) return;
    setOpenForm("shopify");
    setTokenForm((f) => ({ ...f, shop: launchedFromShop }));
  }, [launchedFromShop, searchParams]);

  const grouped = useMemo(() => {
    const map: Record<StorePlatform, StoreIntegration[]> = { woocommerce: [], shopify: [] };
    for (const item of integrations ?? []) map[item.platform]?.push(item);
    return map;
  }, [integrations]);

  /**
   * Catch the paste mistakes at the field, not after a round trip to Shopify.
   * Every one of these is something people actually paste: the app's client id,
   * its secret, or the storefront token — all plausible-looking, all rejected.
   */
  const clientIdWarning = (() => {
    const v = tokenForm.clientId.trim();
    if (!v) return null;
    if (v.startsWith("shpss_")) {
      return "That's the Client secret — it goes in the field below. The Client ID is the plain hex string above it.";
    }
    if (v.startsWith("shpat_")) {
      return "That's an access token from an older custom app. Leave the Client ID blank and paste it in the access token field instead.";
    }
    return null;
  })();

  const clientSecretWarning = (() => {
    const v = tokenForm.clientSecret.trim();
    if (!v) return null;
    if (/^[0-9a-f]{32}$/i.test(v)) {
      return "That looks like the Client ID, not the secret. The secret starts with shpss_.";
    }
    return null;
  })();

  const handleConnectWoo = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await connectWoo.mutateAsync({
        storeUrl: wooForm.storeUrl.trim(),
        consumerKey: wooForm.consumerKey.trim(),
        consumerSecret: wooForm.consumerSecret.trim(),
        name: wooForm.name.trim() || undefined,
      });
      toast.success("WooCommerce connected — importing your recent orders now");
      setWooForm({ storeUrl: "", consumerKey: "", consumerSecret: "", name: "" });
      setOpenForm(null);
    } catch (err) {
      toast.error((err as Error).message || "Could not connect the store");
    }
  };

  const handleConnectShopifyToken = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await connectShopifyToken.mutateAsync({
        shop: tokenForm.shop.trim(),
        clientId: tokenForm.clientId.trim(),
        clientSecret: tokenForm.clientSecret.trim(),
        name: tokenForm.name.trim() || undefined,
      });
      toast.success("Shopify connected — importing your recent orders now");
      setTokenForm({ shop: "", clientId: "", clientSecret: "", name: "" });
      setOpenForm(null);
    } catch (err) {
      toast.error((err as Error).message || "Could not connect the store");
    }
  };

  const handleSync = async (integration: StoreIntegration) => {
    setBusyId(integration.id);
    try {
      const summary = await syncMutation.mutateAsync(integration.id);
      toast.success(
        `Sync complete — ${summary.created} new, ${summary.updated} updated` +
          (summary.failed ? `, ${summary.failed} failed` : "") +
          (summary.truncated ? " (more remain, next sync continues)" : ""),
      );
    } catch (err) {
      toast.error((err as Error).message || "Sync failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleValidate = async (integration: StoreIntegration) => {
    setBusyId(integration.id);
    try {
      const result = await validateMutation.mutateAsync(integration.id);
      if (result.ok) toast.success(result.message);
      else toast.error(result.message);
    } catch (err) {
      toast.error((err as Error).message || "Validation failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleDisconnect = async (integration: StoreIntegration) => {
    setBusyId(integration.id);
    try {
      await disconnectMutation.mutateAsync(integration.id);
      toast.success(`${integration.storeDomain} disconnected`);
      setConfirmDisconnect(null);
    } catch (err) {
      toast.error((err as Error).message || "Could not disconnect");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-0">
      {/* Header */}
      <div className="mb-5 flex items-center gap-3 sm:mb-6 sm:gap-4">
        {insideSettings && (
          <button
            type="button"
            onClick={() => navigate("/settings")}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-all hover:bg-primary/[0.06] hover:text-primary"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        )}
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10">
            <Link2 className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h1 className="text-base font-bold text-foreground sm:text-lg">Channels</h1>
            <p className="text-[11px] text-muted sm:text-xs">
              Connect your store so orders arrive automatically and tracking flows back
            </p>
          </div>
        </div>
      </div>

      {launchedFromShop && (
        <div className="mb-4 rounded-xl border border-primary/20 bg-primary/[0.04] p-4">
          <p className="text-xs font-semibold text-foreground">
            Shopify sent you here from {launchedFromShop}
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted">
            Finish connecting below — the domain is already filled in. If you created the app
            inside your own Shopify admin, use <span className="font-semibold">Use my own app</span>{" "}
            and paste its Admin API access token.
          </p>
        </div>
      )}

      <a
        href="/guides/connect-store"
        target="_blank"
        rel="noreferrer"
        className="mb-4 flex items-center justify-between gap-4 rounded-xl border border-border-light bg-background-elevated p-4 no-underline transition-all hover:border-primary/25 hover:shadow-[0_2px_12px_rgba(30,58,110,0.06)]"
      >
        <span className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/[0.08] text-primary">
            <BookOpen className="h-4 w-4" />
          </span>
          <span>
            <span className="block text-sm font-semibold text-foreground">Setup guide</span>
            <span className="block text-[11px] text-muted">
              Step by step for both platforms, with every value you need to copy
            </span>
          </span>
        </span>
        <ExternalLink className="h-4 w-4 shrink-0 text-muted" />
      </a>

      {isLoading && (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      )}

      {!isLoading && (
        <div className="space-y-4">
          {(Object.keys(PLATFORMS) as StorePlatform[]).map((platform) => {
            const meta = PLATFORMS[platform];
            const Icon = meta.icon;
            const stores = grouped[platform];

            return (
              <section
                key={platform}
                className="rounded-xl border border-border-light bg-background-elevated p-5"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/[0.08]">
                      <Icon className={`h-5 w-5 ${meta.accent}`} />
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-foreground">{meta.label}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted">{meta.blurb}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setOpenForm(openForm === platform ? null : platform)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-primary to-primary-hover px-4 py-2 text-xs font-bold text-white shadow-md shadow-primary/20 transition-all hover:shadow-lg"
                  >
                    <PlugZap className="h-3.5 w-3.5" />
                    {stores.length > 0 ? "Add another" : `Connect ${meta.label}`}
                  </button>
                </div>

                {/* Connect form */}
                <AnimatePresence initial={false}>
                  {openForm === platform && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="overflow-hidden"
                    >
                      {platform === "woocommerce" ? (
                        <form
                          onSubmit={handleConnectWoo}
                          className="mt-4 space-y-3 rounded-lg border border-border-light p-4"
                        >
                          <WooCommerceGuide storeUrl={wooForm.storeUrl} />
                          <Field
                            label="Store URL"
                            placeholder="https://mystore.com"
                            value={wooForm.storeUrl}
                            onChange={(v) => setWooForm((f) => ({ ...f, storeUrl: v }))}
                            required
                          />
                          <Field
                            label="Consumer key"
                            placeholder="ck_…"
                            value={wooForm.consumerKey}
                            onChange={(v) => setWooForm((f) => ({ ...f, consumerKey: v }))}
                            required
                          />
                          <Field
                            label="Consumer secret"
                            placeholder="cs_…"
                            type="password"
                            value={wooForm.consumerSecret}
                            onChange={(v) => setWooForm((f) => ({ ...f, consumerSecret: v }))}
                            required
                          />
                          <Field
                            label="Label (optional)"
                            placeholder="Main store"
                            value={wooForm.name}
                            onChange={(v) => setWooForm((f) => ({ ...f, name: v }))}
                          />
                          <SubmitRow
                            pending={connectWoo.isPending}
                            pendingLabel="Verifying credentials…"
                            label="Connect store"
                            onCancel={() => setOpenForm(null)}
                          />
                        </form>
                      ) : (
                        <form
                          onSubmit={handleConnectShopifyToken}
                          className="mt-4 space-y-3 rounded-lg border border-border-light p-4"
                        >
                          <ShopifyTokenGuide shop={tokenForm.shop} />
                          <Field
                            label="Shopify store domain"
                            placeholder="my-store.myshopify.com"
                            value={tokenForm.shop}
                            onChange={(v) => setTokenForm((f) => ({ ...f, shop: v }))}
                            hint="Your permanent .myshopify.com address, not a custom domain."
                            required
                          />
                          <Field
                            label="Client ID"
                            placeholder="0a3c7117dddb95137cbd0bf510cb6fa0"
                            value={tokenForm.clientId}
                            onChange={(v) => setTokenForm((f) => ({ ...f, clientId: v }))}
                            warning={clientIdWarning}
                            hint="Dev Dashboard → your app → Settings → Credentials."
                            required
                          />
                          <Field
                            label="Client secret"
                            placeholder="shpss_…"
                            type="password"
                            value={tokenForm.clientSecret}
                            onChange={(v) => setTokenForm((f) => ({ ...f, clientSecret: v }))}
                            warning={clientSecretWarning}
                            hint="Same page, under the Client ID. We also use it to verify Shopify's webhooks."
                            required
                          />
                          <Field
                            label="Label (optional)"
                            placeholder="Main store"
                            value={tokenForm.name}
                            onChange={(v) => setTokenForm((f) => ({ ...f, name: v }))}
                          />
                          <SubmitRow
                            pending={connectShopifyToken.isPending}
                            pendingLabel="Verifying with Shopify…"
                            label="Connect store"
                            onCancel={() => setOpenForm(null)}
                          />
                        </form>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Connected stores */}
                {stores.length > 0 && (
                  <div className="mt-4 space-y-3">
                    {stores.map((integration) => (
                      <IntegrationCard
                        key={integration.id}
                        integration={integration}
                        busy={busyId === integration.id}
                        onSync={() => handleSync(integration)}
                        onValidate={() => handleValidate(integration)}
                        onDisconnect={() => setConfirmDisconnect(integration)}
                      />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Disconnect confirmation */}
      <AnimatePresence>
        {confirmDisconnect && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={() => setConfirmDisconnect(null)}
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-xl border border-border-light bg-background-elevated p-5"
            >
              <p className="text-sm font-semibold text-foreground">
                Disconnect {confirmDisconnect.storeDomain}?
              </p>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                We'll remove our webhooks from the store and delete the stored credentials. Orders
                already imported stay in your account, and your other stores are unaffected.
              </p>
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(null)}
                  className="rounded-lg px-3 py-2 text-xs font-semibold text-muted hover:bg-background"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busyId === confirmDisconnect.id}
                  onClick={() => handleDisconnect(confirmDisconnect)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-error px-3 py-2 text-xs font-bold text-white disabled:opacity-60"
                >
                  {busyId === confirmDisconnect.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Disconnect
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ─────────────────────────── Sub-components ───────────────────────── */

function IntegrationCard({
  integration,
  busy,
  onSync,
  onValidate,
  onDisconnect,
}: {
  integration: StoreIntegration;
  busy: boolean;
  onSync: () => void;
  onValidate: () => void;
  onDisconnect: () => void;
}) {
  const status = STATUS_UI[integration.status];
  const StatusIcon = status.icon;
  const guidance = guidanceFor(integration);
  const isLive = integration.status !== "disconnected";

  return (
    <div className="rounded-lg border border-border-light p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-semibold text-foreground">{integration.name}</p>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${status.className}`}
            >
              <StatusIcon
                className={`h-3 w-3 ${integration.status === "connecting" ? "animate-spin" : ""}`}
              />
              {status.label}
            </span>
          </div>

          <p className="mt-1 flex items-center gap-1 text-xs text-muted">
            <Store className="h-3 w-3" />
            {integration.storeDomain}
            <a
              href={integration.storeUrl}
              target="_blank"
              rel="noreferrer"
              className="text-primary hover:underline"
            >
              <ExternalLink className="h-3 w-3" />
            </a>
          </p>

          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
            <span>
              Last sync:{" "}
              {integration.syncing ? (
                <span className="text-accent">running now…</span>
              ) : (
                relativeTime(integration.lastSyncAt)
              )}
            </span>
            {typeof integration.importedOrders === "number" && (
              <span className="inline-flex items-center gap-1">
                <Package className="h-3 w-3" />
                {integration.importedOrders} order
                {integration.importedOrders === 1 ? "" : "s"} imported
              </span>
            )}
            <span>{integration.webhooksRegistered} webhooks</span>
            {integration.platform === "shopify" && (
              <span>
                {integration.authMode === "token" ? "Connected with your own app" : "Authorized via Shopify"}
              </span>
            )}
          </p>

          {integration.webhookUrl && (
            <details className="mt-2">
              <summary className="cursor-pointer text-[10px] font-semibold text-muted hover:text-primary">
                Webhook endpoint
              </summary>
              <CopyValue
                value={integration.webhookUrl}
                label="Your store posts order events here. Share it with support if orders stop arriving."
              />
            </details>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isLive && (
            <>
              <button
                type="button"
                disabled={busy || integration.syncing}
                onClick={onSync}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border-light px-3 py-1.5 text-[11px] font-semibold text-foreground transition-colors hover:border-primary/30 hover:text-primary disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                Sync now
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onValidate}
                className="rounded-lg border border-border-light px-3 py-1.5 text-[11px] font-semibold text-foreground transition-colors hover:border-primary/30 hover:text-primary disabled:opacity-50"
              >
                Validate
              </button>
            </>
          )}
          {isLive && (
            <button
              type="button"
              disabled={busy}
              onClick={onDisconnect}
              className="rounded-lg border border-border-light px-3 py-1.5 text-[11px] font-semibold text-error transition-colors hover:border-error/40 disabled:opacity-50"
            >
              Disconnect
            </button>
          )}
        </div>
      </div>

      {(guidance || integration.lastError) && (
        <div className="mt-3 rounded-lg border border-error/20 bg-error/5 p-3">
          {guidance && <p className="text-[11px] font-semibold text-error">{guidance}</p>}
          {integration.lastError && (
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
              {integration.lastError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function WooCommerceGuide({ storeUrl }: { storeUrl: string }) {
  const base = storeUrl.trim().replace(/\/+$/, "");
  const keysUrl = /^https?:\/\/.+/i.test(base)
    ? `${base}/wp-admin/admin.php?page=wc-settings&tab=advanced&section=keys`
    : null;

  return (
    <div className="rounded-lg border border-border-light bg-background p-3">
      <p className="text-[11px] font-bold text-foreground">
        Create an API key in your WooCommerce store — about a minute
      </p>

      <ol className="mt-2.5 space-y-2.5">
        <Step n={1} title="Open the REST API key screen">
          {keysUrl ? (
            <>
              <a
                href={keysUrl}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-primary hover:underline"
              >
                Open it in your store ↗
              </a>
              <CopyValue value={keysUrl} />
            </>
          ) : (
            <>
              Type your store URL below and this becomes a direct link. Otherwise:{" "}
              <span className="font-semibold text-foreground">
                WooCommerce → Settings → Advanced → REST API
              </span>
              .
            </>
          )}
        </Step>

        <Step n={2} title="Add a key with Read/Write access">
          Description <span className="font-mono">WOW Shipping</span>, user = your admin account, and
          Permissions must be <span className="font-semibold text-foreground">Read/Write</span> —
          read-only can't register the webhooks that bring orders in, or write tracking back.
        </Step>

        <Step n={3} title="Copy both values before leaving the page">
          WooCommerce shows the consumer key and secret{" "}
          <span className="font-semibold">once</span>. If you lose them, revoke that key and
          generate another.
        </Step>
      </ol>

      <p className="mt-2.5 text-[10px] leading-relaxed text-muted">
        Prefer the long version?{" "}
        <a
          href="/guides/connect-store#woocommerce"
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-primary hover:underline"
        >
          Open the full setup guide
        </a>
        .
      </p>

      <div className="mt-3 rounded-md border border-amber-500/25 bg-amber-500/[0.06] p-2.5">
        <p className="text-[10px] font-bold text-amber-600">Two things that block the connection</p>
        <ul className="mt-0.5 list-inside list-disc space-y-0.5 text-[10px] leading-relaxed text-muted">
          <li>
            Your store must be on <span className="font-semibold">https</span>. WooCommerce refuses
            key authentication over plain http, so an http store cannot connect.
          </li>
          <li>
            <span className="font-semibold text-foreground">
              Settings → Permalinks
            </span>{" "}
            must be anything other than "Plain" — otherwise the REST API returns 404 and we'll
            report the store as unreachable.
          </li>
        </ul>
      </div>
    </div>
  );
}

/** `staging-v74pqqnj.myshopify.com` → `staging-v74pqqnj`, Shopify's admin handle. */
function storeHandle(domain: string): string | null {
  const match = domain.trim().toLowerCase().match(/^(?:https?:\/\/)?([a-z0-9][a-z0-9-]*)\.myshopify\.com/);
  return match ? match[1] : null;
}

function Step({ n, title, children }: { n: number; title: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[9px] font-bold text-primary">
        {n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold leading-relaxed text-foreground">{title}</p>
        {children && <div className="mt-1 text-[10px] leading-relaxed text-muted">{children}</div>}
      </div>
    </li>
  );
}

/**
 * The custom-app walkthrough.
 *
 * Shopify moved this ground in 2026: apps are no longer created inside the store
 * admin, and no `shpat_` token is shown anywhere in the UI. What a merchant gets
 * now is a client id and secret from the Dev Dashboard, which we exchange for a
 * 24-hour token via the client credentials grant. Every older tutorial on the
 * internet still describes the removed flow, which is exactly why these steps
 * are on the page instead of behind a link.
 *
 * The one constraint worth stating up front is the organization rule — the app
 * and the store must sit in the same Shopify organization. A seller making an
 * app for their own store satisfies it without thinking about it; anyone trying
 * to do it on someone else's behalf will not, and the error would otherwise be
 * an opaque 401.
 */
function ShopifyTokenGuide({ shop }: { shop: string }) {
  const handle = storeHandle(shop);
  const devAppsUrl = handle
    ? `https://admin.shopify.com/store/${handle}/settings/apps/development`
    : null;

  return (
    <div className="rounded-lg border border-border-light bg-background p-3">
      <p className="text-[11px] font-bold text-foreground">
        Create an app for your store — about 3 minutes
      </p>

      <ol className="mt-2.5 space-y-2.5">
        <Step n={1} title="Start from your store's Develop apps page">
          {devAppsUrl ? (
            <>
              <a
                href={devAppsUrl}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-primary hover:underline"
              >
                Open it for {handle} ↗
              </a>
              <CopyValue value={devAppsUrl} />
              Then click <span className="font-semibold text-foreground">Build apps in Dev Dashboard</span>.
            </>
          ) : (
            <>
              Type your store domain below and this becomes a direct link. Otherwise:{" "}
              <span className="font-semibold text-foreground">
                Settings → Apps and sales channels → Develop apps → Build apps in Dev Dashboard
              </span>
              .
            </>
          )}
        </Step>

        <Step n={2} title="Create the app">
          <span className="font-semibold text-foreground">Create app</span>, name it something
          you'll recognise — <span className="font-mono">WOW Shipping</span>.
        </Step>

        <Step n={3} title="Give it these permissions, then release">
          In the app's <span className="font-semibold text-foreground">Configuration</span>, paste
          this into <span className="font-semibold text-foreground">Scopes</span>:
          <CopyValue value={SHOPIFY_CUSTOM_APP_SCOPES} />
          Leave App URL and redirect URLs as they are — this flow doesn't use them. Then click{" "}
          <span className="font-semibold text-foreground">Release</span>: configuration only takes
          effect once a version is released.
        </Step>

        <Step n={4} title="Request access to customer data">
          Orders carry your buyer's name, phone and address, which Shopify gates separately from
          scopes — without this, order webhooks are refused and nothing reaches us automatically.
          Open <span className="font-semibold text-foreground">API access → Protected customer
          data → Request access</span>:
          <ul className="mt-1 list-inside list-disc space-y-0.5">
            <li>
              <span className="font-semibold text-foreground">Reasons:</span> tick{" "}
              <span className="font-semibold text-foreground">Store management</span> and{" "}
              <span className="font-semibold text-foreground">Customer service</span>. Nothing else.
            </li>
            <li>
              <span className="font-semibold text-foreground">Fields:</span> select all four — Name,
              Email, Phone, Address.
            </li>
            <li>
              <span className="font-semibold text-foreground">16 questions</span> about data
              handling —{" "}
              <a
                href="/guides/connect-store#data-questions"
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-primary hover:underline"
              >
                the answers are here
              </a>
              .
            </li>
          </ul>
          <span className="mt-1 block">
            It will show a red "not approved" banner and stay in Draft. That's expected — that
            review is for Shopify's App Store, not for your own store.
          </span>
        </Step>

        <Step n={5} title="Install it on your store">
          From the app's page choose <span className="font-semibold text-foreground">Install</span>{" "}
          and pick {handle ? <span className="font-mono">{handle}</span> : "your store"}. The
          credentials below only work once the app is installed.
        </Step>

        <Step n={5} title="Copy both credentials into the form">
          Open <span className="font-semibold text-foreground">Settings → Credentials</span> in the
          app and copy:
          <ul className="mt-1 list-inside list-disc space-y-0.5">
            <li>
              <span className="font-semibold text-foreground">Client ID</span> — a long hex string
            </li>
            <li>
              <span className="font-semibold text-foreground">Secret</span> — starts with{" "}
              <span className="font-mono">shpss_</span>, behind the eye icon
            </li>
          </ul>
          Unlike the old flow these don't disappear — you can come back for them any time.
        </Step>
      </ol>

      <div className="mt-3 rounded-md border border-amber-500/25 bg-amber-500/[0.06] p-2.5">
        <p className="text-[10px] font-bold text-amber-600">
          The app and the store must be in the same Shopify organization
        </p>
        <p className="mt-0.5 text-[10px] leading-relaxed text-muted">
          Shopify only issues credentials this way for a store you own. If you build the app under
          one organization and install it on a store in another, the connection fails with a
          rejected-credentials error however carefully you copy the values.
        </p>
      </div>

      <p className="mt-2.5 text-[10px] leading-relaxed text-muted">
        Stuck, or want the long version with screenshots of every screen?{" "}
        <a
          href="/guides/connect-store#shopify"
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-primary hover:underline"
        >
          Open the full setup guide
        </a>
        .
      </p>
      <p className="mt-1.5 text-[10px] leading-relaxed text-muted">
        We exchange these for a short-lived access token and refresh it automatically — nothing to
        renew. Both values are stored encrypted and never shown back to you. Looking for an
        "Admin API access token" starting with <span className="font-mono">shpat_</span>? Shopify
        stopped issuing those; the Client ID and secret replace it.
      </p>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  required,
  hint,
  warning,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  required?: boolean;
  hint?: string;
  /** Shown in amber under the field — a "this looks wrong" nudge, not a block. */
  warning?: string | null;
}) {
  const [revealed, setRevealed] = useState(false);
  const isSecret = type === "password";

  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold text-foreground">{label}</span>
      <div className="relative">
        <input
          type={isSecret && !revealed ? "password" : "text"}
          value={value}
          required={required}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          // Password managers must not offer to save a merchant's API secret.
          autoComplete="off"
          spellCheck={false}
          className={`w-full rounded-lg border border-border-light bg-background px-3 py-2 text-xs text-foreground outline-none transition-colors focus:border-primary/40 ${
            isSecret ? "pr-16 font-mono" : ""
          }`}
        />
        {isSecret && value.length > 0 && (
          // Sellers paste these from another tab and cannot tell a truncated
          // paste from a good one behind dots — let them look.
          <button
            type="button"
            onClick={() => setRevealed((r) => !r)}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-muted hover:text-primary"
          >
            {revealed ? "Hide" : "Show"}
          </button>
        )}
      </div>
      {warning ? (
        <span className="mt-1 block text-[10px] leading-relaxed text-amber-600">{warning}</span>
      ) : hint ? (
        <span className="mt-1 block text-[10px] leading-relaxed text-muted">{hint}</span>
      ) : null}
    </label>
  );
}

function SubmitRow({
  pending,
  pendingLabel,
  label,
  onCancel,
}: {
  pending: boolean;
  pendingLabel: string;
  label: string;
  onCancel: () => void;
}) {
  return (
    <div className="flex items-center justify-end gap-2 pt-1">
      <button
        type="button"
        onClick={onCancel}
        className="rounded-lg px-3 py-2 text-xs font-semibold text-muted hover:bg-background"
      >
        Cancel
      </button>
      <button
        type="submit"
        disabled={pending}
        className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
      >
        {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {pending ? pendingLabel : label}
      </button>
    </div>
  );
}
