import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";

/**
 * A value the reader has to reproduce exactly somewhere else — a scope list, a
 * callback URL, an env var. Every one of these is a place where a typo surfaces
 * as an error three screens later, in another tab, so none of them should ever
 * have to be transcribed by hand.
 */
export function CopyValue({
  value,
  label,
  wrap = false,
}: {
  value: string;
  label?: string;
  /** Long values (scope lists) read better wrapped than in a scroll strip. */
  wrap?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy — select the text and copy manually");
    }
  };

  return (
    <div className="mt-2">
      {label && (
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</p>
      )}
      <div className="flex items-stretch gap-1.5">
        <code
          className={`min-w-0 flex-1 rounded-lg border border-border-light bg-background px-2.5 py-2 text-[11px] leading-relaxed text-foreground sm:text-xs ${
            wrap ? "break-all" : "overflow-x-auto whitespace-nowrap"
          }`}
        >
          {value}
        </code>
        <button
          type="button"
          onClick={copy}
          title="Copy"
          aria-label={`Copy ${label ?? "value"}`}
          className="shrink-0 rounded-lg border border-border-light px-2.5 text-muted transition-colors hover:border-primary/40 hover:text-primary"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      </div>
    </div>
  );
}

/**
 * Where this deployment lives. The guide is read on whichever environment the
 * seller happens to be on, and half these values differ only by host — showing
 * production URLs to someone on localhost is how people paste the wrong one.
 */
export function useEnvironmentUrls() {
  const rawApi = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, "");
  const apiBase = rawApi || `${window.location.origin}/api`;
  // API_PUBLIC_URL is the API's origin — VITE_API_URL usually carries the /api suffix.
  const apiOrigin = apiBase.replace(/\/api$/, "");
  const panelOrigin = window.location.origin;

  return {
    apiBase,
    apiOrigin,
    panelOrigin,
    panelIntegrations: `${panelOrigin}/channels`,
    shopifyCallback: `${apiOrigin}/api/integrations/shopify/callback`,
    shopifyLoginCallback: `${apiOrigin}/api/auth/shopify/callback`,
    shopifyWebhook: `${apiOrigin}/api/store-webhooks/shopify/{integrationId}`,
    wooWebhook: `${apiOrigin}/api/store-webhooks/woocommerce/{integrationId}`,
  };
}
