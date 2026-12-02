import { Tooltip } from "antd";
import { ExternalLink, ShoppingBag, Store, Upload, PencilLine } from "lucide-react";
import type { OrderSource as OrderSourceValue } from "@/features/orders/types";

/**
 * Where an order came from.
 *
 * A seller running two storefronts alongside CSV uploads and hand-typed orders
 * sees one undifferentiated list otherwise — and when a buyer writes in about
 * "order 1002", which shop that number belongs to is the entire question.
 */

const CHANNELS: Record<
  string,
  { label: string; Icon: typeof Store; className: string }
> = {
  shopify: {
    label: "Shopify",
    Icon: ShoppingBag,
    className: "text-[#5a8f3d] bg-[#5a8f3d]/10 border-[#5a8f3d]/20",
  },
  woocommerce: {
    label: "WooCommerce",
    Icon: Store,
    className: "text-[#7f54b3] bg-[#7f54b3]/10 border-[#7f54b3]/20",
  },
  csv: {
    label: "Bulk upload",
    Icon: Upload,
    className: "text-muted bg-muted/10 border-border-light",
  },
  manual: {
    label: "Created here",
    Icon: PencilLine,
    className: "text-muted bg-muted/10 border-border-light",
  },
};

function describe(source: OrderSourceValue) {
  const key = source.platform ?? source.channel;
  return CHANNELS[key] ?? CHANNELS.manual;
}

/**
 * A link straight to the order in the seller's own store admin — the thing they
 * reach for when a buyer disputes what was ordered. Shopify's admin is keyed by
 * store handle, WooCommerce edits posts by id.
 */
export function storeOrderUrl(source: OrderSourceValue): string | null {
  if (!source.storeDomain || !source.externalOrderId) return null;

  if (source.platform === "shopify") {
    const handle = source.storeDomain.split(".")[0];
    return `https://admin.shopify.com/store/${handle}/orders/${source.externalOrderId}`;
  }
  if (source.platform === "woocommerce") {
    const host = source.storeDomain.replace(/\/+$/, "");
    return `https://${host}/wp-admin/post.php?post=${source.externalOrderId}&action=edit`;
  }
  return null;
}

/** Compact chip for dense lists. */
export function OrderSourceBadge({ source }: { source?: OrderSourceValue | null }) {
  if (!source) return null;
  const { label, Icon, className } = describe(source);

  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-px text-[10px] font-semibold ${className}`}
      title={source.storeDomain ? `${label} · ${source.storeDomain}` : label}
    >
      <Icon className="h-2.5 w-2.5 shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}

/** What to call this store on screen — the seller's own label, else the domain. */
export function storeLabel(source: OrderSourceValue): string | null {
  return source.storeName ?? source.storeDomain ?? null;
}

/**
 * The column cell: platform badge, with everything else on hover. A channel
 * column that spelled out the domain would push the columns that carry the
 * order itself off the screen.
 */
export function OrderSourceCell({ source }: { source?: OrderSourceValue | null }) {
  if (!source) {
    return <span className="text-xs text-tertiary">—</span>;
  }

  const { label, Icon, className } = describe(source);
  const name = storeLabel(source);
  const href = storeOrderUrl(source);

  return (
    <Tooltip
      title={
        <div className="space-y-0.5 text-[11px] leading-relaxed">
          <div className="font-semibold">{label}</div>
          {name && name !== label && <div>{name}</div>}
          {source.storeDomain && name !== source.storeDomain && (
            <div className="opacity-80">{source.storeDomain}</div>
          )}
          {source.externalOrderNumber && (
            <div className="opacity-80">Store order {source.externalOrderNumber}</div>
          )}
          {href && <div className="opacity-80">Click to open in the store</div>}
        </div>
      }
    >
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={`inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold no-underline ${className}`}
        >
          <Icon className="h-3 w-3 shrink-0" />
          <span className="truncate">{label}</span>
        </a>
      ) : (
        <span
          className={`inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${className}`}
        >
          <Icon className="h-3 w-3 shrink-0" />
          <span className="truncate">{label}</span>
        </span>
      )}
    </Tooltip>
  );
}

/** Full attribution for the order detail page. */
export function OrderSourceRow({ source }: { source?: OrderSourceValue | null }) {
  if (!source) return null;
  const { label, Icon, className } = describe(source);
  const href = storeOrderUrl(source);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold ${className}`}>
        <Icon className="h-3.5 w-3.5" />
        {label}
      </span>

      {storeLabel(source) && (
        <span className="text-sm text-foreground">{storeLabel(source)}</span>
      )}
      {source.storeName && source.storeDomain && source.storeName !== source.storeDomain && (
        <span className="text-xs text-muted">{source.storeDomain}</span>
      )}

      {source.externalOrderNumber && (
        <span className="text-xs text-muted">
          Store order {source.externalOrderNumber}
        </span>
      )}

      {href && (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
        >
          Open in store <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </div>
  );
}
