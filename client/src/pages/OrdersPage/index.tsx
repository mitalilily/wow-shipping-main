import { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback, type ReactNode } from "react";
import { motion } from "framer-motion";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Dropdown, Popconfirm, Tag, Tooltip } from "antd";
import { toast } from "sonner";
import {
  Plus,
  Upload,
  ArrowRight,
  Search,
  Package,
  Truck,
  CheckCircle2,
  RotateCcw,
  IndianRupee,
  Wallet,
  MapPin,
  ClipboardCheck,
  X,
  Eye,
  FileText,
  ReceiptIndianRupee,
  ClipboardList,
  Loader2,
  Trash2,
  Info,
  FileDown,
  RefreshCw,
  Copy,
} from "lucide-react";
import {
  useOrders,
  useManifestOrders,
  useCancelOrder,
  useBulkManifest,
  useBulkCancel,
  useDeleteDraft,
  useBulkDeleteDrafts,
  useMergeDrafts,
  useCloneOrderToDraft,
  useConfirmOrder,
  useUndoConfirmOrder,
  ORDERS_QUERY_KEY,
} from "@/queries/useOrders";
import { formatCurrency, formatDate } from "@/lib/utils";
import { ORDER_STATUS_CONFIG } from "@/lib/ordersConfig";
import type { Order } from "@/lib/ordersTypes";
import { OrderSourceCell } from "@/components/orders/OrderSource";
import type { OrderStats } from "@/lib/ordersApi";
import { ordersApi, BULK_SHIP_MAX } from "@/lib/ordersApi";
import { reportsApi, type ReportFilters } from "@/lib/reportsApi";
import { CollapsibleFilters, ResponsiveTable, CopyButton, CourierMark, resolveDatePresetRange } from "@/components/common";
import type { FilterItem, ResponsiveColumnsType } from "@/components/common";
import { useOrdersView } from "@/hooks/useOrdersView";
import { withOrdersReturnTo } from "@/lib/ordersView";
import { useDebounce } from "@/hooks/useDebounce";
import { PAGE_LABELS, STATUS_OPTIONS, PAYMENT_OPTIONS, canManifest, canCancel, isDraft, DRAFT_STATUS } from "./config";
import FilterSelect from "./components/FilterSelect";
import { useIntegrations, useSyncIntegration } from "@/pages/settings/integrations/queries";

// Curated status tabs. Some are seller-facing groups rather than exact DB values.
//
// "New" is a seller-facing bucket for saved/synced orders that have not been
// booked yet (`ready_to_ship` in storage).
const ORDER_TABS: { value: string; label: string; statKey: keyof OrderStats; note?: string }[] = [
  { value: "", label: "All", statKey: "total" },
  { value: DRAFT_STATUS, label: "New", statKey: "ready_to_ship" },
  { value: "confirmed", label: "Confirmed", statKey: "confirmed" },
  { value: "pending_label", label: "Pending label", statKey: "pending_label", note: "Booked orders without a recorded label download. This does not change their shipment tracking status." },
  // "Pending" is the seller-facing name for `created`, which we never set
  // ourselves — booking goes draft → booked in one step. An order only lands
  // here if the courier reports the shipment back as newly registered (or, for
  // a reverse pickup, as raised-but-not-scheduled). So this tab reads 0 on a
  // healthy account, and the note says so rather than leaving sellers to guess
  // that something of theirs is stuck.
  {
    value: "created",
    label: "Pending",
    statKey: "created",
    note: "Nothing for you to do here. An order sits in Pending only while the courier is still opening it in their system — it moves to Booked on its own within minutes, so this tab is empty almost all the time. Orders that are waiting on you are in New.",
  },
  { value: "processing", label: "Processing", statKey: "processing" },
  { value: "booked", label: "Booked", statKey: "booked" },
  // Where an order sits between "manifested" and the courier's first scan.
  { value: "pickup_initiated", label: "Pickup Initiated", statKey: "pickup_initiated" },
  { value: "in_transit", label: "In Transit", statKey: "in_transit" },
  { value: "out_for_delivery", label: "Out for Delivery", statKey: "out_for_delivery" },
  { value: "delivered", label: "Delivered", statKey: "delivered" },
  { value: "ndr", label: "NDR", statKey: "ndr" },
  { value: "rto", label: "RTO", statKey: "rto" },
  { value: "cancelled", label: "Cancelled", statKey: "cancelled" },
  { value: "lost", label: "Lost", statKey: "lost" },
];


const DATE_FILTER_OPTIONS = [
  { value: "", label: "All Dates" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "custom", label: "Custom Date" },
];

const ORDER_REPORT_FIELDS = [
  "orderId",
  "systemOrderId",
  "orderDate",
  "status",
  "paymentType",
  "awb",
  "serviceProvider",
  "customerName",
  "customerPhone",
  "deliveryCity",
  "deliveryState",
  "deliveryPincode",
  "quantity",
  "items",
  "itemsValue",
  "orderAmount",
  "codAmount",
] as const;

function reportStatusesFor(status: string): string[] | undefined {
  if (status === "pending_label") return undefined;
  if (!status) return undefined;
  if (status === DRAFT_STATUS) return [DRAFT_STATUS, "draft"];
  if (status === "in_transit") return ["shipped", "in_transit"];
  if (status === "rto") return ["rto_initiated", "rto_in_transit", "rto_delivered"];
  return [status];
}

function itemAmountBreakdown(order: Order) {
  const products = Array.isArray(order.products) ? order.products : [];
  if (products.length <= 1) return [];
  return products.map((product) => ({
    name: product.name?.trim() || "Item",
    amount: (Number(product.unitPrice) || 0) * (Number(product.quantity) || 0),
  }));
}

/**
 * Column widths, in one place, because the table's total width is derived from
 * them rather than typed in twice.
 *
 * The Actions column is `fixed: "right"`, which means antd must be given a
 * number for it — but that number is not written down anywhere. It used to be a
 * flat 290px sized for "Pickups & Manifests" + "Cancel" + three icons, so the
 * Cancelled and Delivered tabs — where none of those buttons render — still
 * reserved 290px of empty fixed column, and the fixed column floats *over* the
 * scrolling body, so it sat on top of Amount. Guessing per-button pixel widths
 * instead just moved the problem: the guesses drift the moment a label, font or
 * icon size changes. So `actionsWidth` is measured off the DOM — see
 * useActionsColumnWidth.
 */
const COL_W = {
  selection: 44,
  // Two ids stacked, each with a copy button.
  order: 190,
  source: 112,
  buyerPhone: 155,
  label: 105,
  status: 115,
  destination: 150,
  courier: 145,
  awb: 140,
  // Amount with the COD/Prepaid tag stacked under it — there is no Payment
  // column any more, so this carries both.
  amount: 148,
} as const;

/** Narrowest the Actions column may get — keeps the header readable when a page has no actions at all. */
const ACTIONS_MIN_W = 96;

/** The cell's own horizontal padding, which the measured content sits inside. */
const ACTIONS_CELL_PADDING = 24;

/**
 * The width the Actions column actually needs, measured from the rendered
 * buttons rather than from a table of guessed pixel widths.
 *
 * Each actions cell renders its buttons in an `inline-flex` marked
 * `data-actions-cell`, so the wrapper is content-sized and its `scrollWidth` is
 * the real width of that row's controls — whatever the label text, font scale
 * or icon size happens to be. The widest row wins, and a ResizeObserver re-runs
 * the measurement when the fonts settle or the viewport changes.
 *
 * The buttons are `shrink-0`, which is what keeps this from oscillating: the
 * measured content width does not depend on the column width we derive from it,
 * so it converges after one pass.
 */
function useActionsColumnWidth(root: React.RefObject<HTMLDivElement | null>, deps: unknown[]) {
  const [width, setWidth] = useState(ACTIONS_MIN_W);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;

    const measure = () => {
      const cells = el.querySelectorAll<HTMLElement>("[data-actions-cell]");
      let widest = ACTIONS_MIN_W;
      cells.forEach((cell) => {
        widest = Math.max(widest, Math.ceil(cell.scrollWidth) + ACTIONS_CELL_PADDING);
      });
      // Ignore sub-pixel noise — a state write per observer tick would loop.
      setWidth((prev) => (Math.abs(prev - widest) > 1 ? widest : prev));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return width;
}

interface OrdersPageProps {
  /**
   * Which orders this page is. Each is its own route — `/orders` (all),
   * `/orders/draft`, `/orders/b2c`, `/orders/b2b` — so the sidebar always
   * switches between them, rather than one page juggling `?status=`.
   */
  type?: "b2b" | "b2c" | "draft";
}

// ── Stat Card ──

function StatCard({
  icon: Icon,
  label,
  value,
  color,
  index,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string | number;
  color: string;
  index: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.06, duration: 0.3 }}
      className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-background-elevated border border-border-light"
    >
      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${color}`}>
        <Icon className="w-4 h-4" />
      </div>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground tabular-nums leading-tight truncate">{value}</p>
        <p className="text-[10px] text-muted uppercase tracking-wide">{label}</p>
      </div>
    </motion.div>
  );
}

// ── Main Page ──

export function OrdersPage({ type }: OrdersPageProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = location.pathname + location.search;
  const orderTarget = (target: string) => withOrdersReturnTo(target, returnTo);
  const { title, description, icon } = PAGE_LABELS[type ?? "all"];
  // `/orders/draft` is one status by definition: the status is pinned, the tab
  // strip and the status filter are gone (you switch pages from the sidebar),
  // and nothing writes `?status=` into the URL.
  const draftsOnly = type === "draft";
  const filters = useOrdersView();
  const { page, pageSize, sortField, sortOrder, setPage, setPageSize } = filters;
  const tableContainerRef = useRef<HTMLDivElement>(null);

  const debouncedSearch = useDebounce(filters.applied.search, 400);
  const appliedDateRange = useMemo(
    () => resolveDatePresetRange(filters.applied.datePreset, filters.applied.dateFrom, filters.applied.dateTo),
    [filters.applied.datePreset, filters.applied.dateFrom, filters.applied.dateTo],
  );

  const params = {
    search: debouncedSearch || undefined,
    // On /orders/draft the status is the page, not a filter the seller can change.
    // Explicit status keeps older seller API deployments and cached list
    // queries aligned with the admin draft queue. The server maps this to all
    // unbooked drafts, including the legacy `draft` status.
    status: draftsOnly ? undefined : filters.applied.status || undefined,
    draftsOnly: draftsOnly || undefined,
    courier: filters.applied.courier || undefined,
    orderType: draftsOnly ? undefined : type?.toUpperCase(),
    paymentType: filters.applied.payment || undefined,
    dateFrom: appliedDateRange?.from,
    dateTo: appliedDateRange?.to,
    datePreset: filters.applied.datePreset === "today" ? "today" as const : undefined,
    page,
    limit: pageSize,
    sortField,
    sortOrder,
  };

  const { data, isLoading, isPlaceholderData, isError, refetch } = useOrders(params);
  const orders = data?.orders ?? [];
  const pagination = data?.pagination;
  const stats = data?.stats;
  // Only leave an explicitly selected page if it no longer exists.
  useEffect(() => {
    if (pagination && !isPlaceholderData && page > Math.max(1, pagination.totalPages)) {
      setPage(Math.max(1, pagination.totalPages));
    }
  }, [pagination, isPlaceholderData, page]);

  const manifestOrders = useManifestOrders();
  const bulkManifest = useBulkManifest();
  const bulkCancel = useBulkCancel();
  const cancelOrder = useCancelOrder();
  const deleteDraft = useDeleteDraft();
  const bulkDeleteDrafts = useBulkDeleteDrafts();
  const mergeDrafts = useMergeDrafts();
  const cloneOrder = useCloneOrderToDraft();
  const confirmOrder = useConfirmOrder();
  const undoConfirmOrder = useUndoConfirmOrder();
  const queryClient = useQueryClient();
  const { data: integrations } = useIntegrations();
  const syncIntegration = useSyncIntegration();
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  const activeShopifyIntegrations = useMemo(
    () => (integrations ?? []).filter((item) => item.platform === "shopify" && item.status === "active"),
    [integrations],
  );

  // Select a status tab — commit immediately on every viewport.
  const selectStatusTab = (value: string) => {
    filters.setFilterAndApply("status", value);
  };

  const activeTabNote = ORDER_TABS.find(
    (t) => t.value === (filters.applied.status || ""),
  )?.note;
  const labelQueueNote = activeTabNote && filters.applied.status === "pending_label"
    ? "Date filters use the booking date for this queue. Only bookings covered by download tracking are included. Historical orders without verified download history have no label tag."
    : activeTabNote;
  const dateBasisNote = appliedDateRange ? (!filters.applied.status || filters.applied.status===DRAFT_STATUS
    ? "Dates use original order creation. Status-tab counts use their own event dates."
    : ["booked","pending_label"].includes(filters.applied.status)
      ? "Dates use successful booking/AWB assignment, not original order creation. Booked includes shipments that have since progressed."
      : filters.applied.status === "confirmed" ? "Dates use the active confirmation time."
      : "Dates use recorded courier event times. Orders can appear in multiple event tabs; missing event dates are not guessed.") : null;

  const selectedOrders = useMemo(
    () => orders.filter((o) => selectedRowKeys.includes(o.id)),
    [orders, selectedRowKeys],
  );
  const manifestableSelected = useMemo(
    () => selectedOrders.filter((o) => canManifest(o)),
    [selectedOrders],
  );
  const selectedProviders = useMemo(
    () => new Set(manifestableSelected.map((o) => o.serviceProvider)),
    [manifestableSelected],
  );
  // Courier names for display only — the manifest constraint keys off the
  // provider account (selectedProviders), never shown to the seller.
  const selectedCourierNames = useMemo(
    () => new Set(manifestableSelected.map((o) => o.courierName).filter(Boolean)),
    [manifestableSelected],
  );
  // A booked order (one that has an AWB) is what both printable documents need:
  // a label exists only once the courier issued the number, and the manifest is
  // a list of AWBs. Mixed couriers are fine for both — the manifest PDF is
  // split brand-wise server-side and labels are stacked in selection order.
  const printableSelected = useMemo(
    () => selectedOrders.filter((o) => !!o.awb),
    [selectedOrders],
  );
  // No count cap, no same-courier rule, no B2C-only rule — the server dropped
  // all three. Pickups are raised per order and the manifest PDF is split
  // brand-wise, so any selection the seller can make is a selection we can
  // process. The only thing that disables the button is having nothing in the
  // selection that is actually ready for a pickup.
  const canBulkManifest = manifestableSelected.length > 0;

  // Drafts are the only rows "Book & Ship" can act on — they're the ones with
  // no courier yet. The courier is picked per order on the next screen.
  const draftSelected = useMemo(
    () => selectedOrders.filter((o) => isDraft(o)),
    [selectedOrders],
  );
  const canBulkShip = draftSelected.length > 0 && draftSelected.length <= BULK_SHIP_MAX;
  const mergeCompatibility = useMemo(() => {
    if (draftSelected.length < 2) return { ok: false, reason: "Select at least two drafts to merge" };
    if (draftSelected.length !== selectedOrders.length) {
      return { ok: false, reason: "Only un-booked draft orders can be merged" };
    }
    const first = draftSelected[0];
    const keyFor = (order: Order) =>
      [
        order.orderType,
        order.paymentType,
        order.deliveryAddress?.contactName,
        order.deliveryAddress?.phone,
        order.deliveryAddress?.addressLine1,
        order.deliveryAddress?.addressLine2,
        order.deliveryAddress?.city,
        order.deliveryAddress?.state,
        order.deliveryAddress?.pincode,
      ].map((value) => String(value ?? "").trim().toLowerCase()).join("|");
    const firstKey = keyFor(first);
    if (draftSelected.some((order) => keyFor(order) !== firstKey)) {
      return { ok: false, reason: "Merge only drafts with the same customer, address, type, and payment" };
    }
    return { ok: true, reason: "Merge selected drafts into one shipment draft" };
  }, [draftSelected, selectedOrders]);
  const canMergeDrafts = mergeCompatibility.ok;

  // Only orders still in a cancellable status — a selection that includes
  // delivered ones shouldn't disable the button, it should just cancel the rest.
  const cancellableSelected = useMemo(
    () => selectedOrders.filter((o) => canCancel(o)),
    [selectedOrders],
  );

  // Hand the selected drafts to the ship screen, which prices them and lets the
  // seller confirm a courier per order before anything is booked or debited.
  function handleBulkShip() {
    if (!canBulkShip) return;
    navigate(orderTarget("/orders/ship-drafts"), { state: { orders: draftSelected } });
  }

  async function handleBulkDeleteDrafts() {
    if (draftSelected.length === 0) return;
    try {
      await bulkDeleteDrafts.mutateAsync(draftSelected.map((o) => o.id));
      setSelectedRowKeys([]);
    } catch {
      // toast handled in hook
    }
  }

  async function handleBulkManifest() {
    if (!canBulkManifest) return;
    const ids = manifestableSelected.map((o) => o.id);
    try {
      await bulkManifest.mutateAsync(ids);
      setSelectedRowKeys([]);
    } catch {
      // toast handled in hook
    }
  }

  async function handleBulkCancel() {
    if (cancellableSelected.length === 0) return;
    try {
      await bulkCancel.mutateAsync({ orderIds: cancellableSelected.map((o) => o.id) });
      setSelectedRowKeys([]);
    } catch {
      // toast handled in hook
    }
  }

  async function handleMergeDrafts() {
    if (!canMergeDrafts || mergeDrafts.isPending) return;
    try {
      const result = await mergeDrafts.mutateAsync(draftSelected.map((o) => o.id));
      setSelectedRowKeys([]);
      navigate(orderTarget(`/orders/create?draft=${result.order.id}`));
    } catch {
      // toast handled in hook
    }
  }

  async function handleSyncShopifyOrders() {
    if (syncIntegration.isPending) return;
    if (activeShopifyIntegrations.length === 0) {
      toast.info("No active Shopify store connected");
      return;
    }

    try {
      const summaries = await Promise.all(
        activeShopifyIntegrations.map((integration) => syncIntegration.mutateAsync(integration.id)),
      );
      const imported = summaries.reduce((sum, item) => sum + item.created, 0);
      const updated = summaries.reduce((sum, item) => sum + item.updated, 0);
      await queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      toast.success("Shopify orders synced", {
        description: `${imported} imported, ${updated} updated`,
      });
    } catch (err) {
      toast.error("Shopify sync failed", { description: (err as Error).message });
    }
  }

  // Derive courier options from visible orders (courier name, never provider)
  const courierOptions = useMemo(() => {
    const set = new Set([...(data?.courierOptions ?? []), filters.applied.courier].filter(Boolean));
    return [
      { value: "", label: "All Couriers" },
      ...[...set].sort().map((name) => ({ value: name, label: name })),
    ];
  }, [data?.courierOptions, filters.applied.courier]);

  const hasDateFilter = Boolean(
    filters.applied.datePreset && (
      filters.applied.datePreset !== "custom" ||
      (filters.applied.dateFrom && filters.applied.dateTo)
    ),
  );
  const activeFilterCount = [
    draftsOnly ? "" : filters.applied.status,
    filters.applied.payment,
    filters.applied.courier,
  ].filter(Boolean).length + (filters.applied.search ? 1 : 0) + (hasDateFilter ? 1 : 0);

  // All filtering happens before server pagination/counting.
  const filteredOrders = orders;

  // ── Filters ──

  const primaryFilters: FilterItem[] = [
    {
      key: "search",
      label: "Search",
      width: "240px",
      render: (
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-tertiary" />
          <input
            type="text"
            placeholder="Order ID, AWB, customer..."
            value={filters.draft.search}
            onChange={(e) => filters.setFilter("search", e.target.value)}
            className="w-full h-[34px] pl-8 pr-2.5 rounded-lg border border-border-light bg-background text-xs text-foreground placeholder:text-tertiary focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/40"
          />
        </div>
      ),
    },
    // No status filter on /orders/draft — every row there is a draft.
    ...(draftsOnly
      ? []
      : [
          {
            key: "status",
            label: "Status",
            width: "160px",
            render: (
              <FilterSelect
                value={filters.draft.status}
                onChange={(v) => filters.setFilter("status", v)}
                options={STATUS_OPTIONS}
              />
            ),
          },
        ]),
    {
      key: "payment",
      label: "Payment",
      width: "140px",
      render: <FilterSelect value={filters.draft.payment} onChange={(v) => filters.setFilter("payment", v)} options={PAYMENT_OPTIONS} />,
    },
  ];

  const secondaryFilters: FilterItem[] = [
    {
      key: "courier",
      label: "Courier",
      width: "160px",
      render: <FilterSelect value={filters.draft.courier} onChange={(v) => filters.setFilter("courier", v)} options={courierOptions} />,
    },
    {
      key: "datePreset",
      label: "Date",
      width: "160px",
      render: (
        <FilterSelect
          value={filters.draft.datePreset}
          onChange={(v) => {
            filters.setFilter("datePreset", v);
            if (v !== "custom") {
              filters.setFilter("dateFrom", "");
              filters.setFilter("dateTo", "");
            }
          }}
          options={DATE_FILTER_OPTIONS}
        />
      ),
    },
    ...(filters.draft.datePreset === "custom"
      ? [
          {
            key: "dateFrom",
            label: "From",
            width: "150px",
            render: (
              <input
                type="date"
                value={filters.draft.dateFrom}
                onChange={(e) => filters.setFilter("dateFrom", e.target.value)}
                max={filters.draft.dateTo || undefined}
                className="w-full h-[34px] px-2.5 rounded-lg border border-border-light bg-background text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/40"
              />
            ),
          },
          {
            key: "dateTo",
            label: "To",
            width: "150px",
            render: (
              <input
                type="date"
                value={filters.draft.dateTo}
                onChange={(e) => filters.setFilter("dateTo", e.target.value)}
                min={filters.draft.dateFrom || undefined}
                className="w-full h-[34px] px-2.5 rounded-lg border border-border-light bg-background text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/40"
              />
            ),
          },
        ]
      : []),
  ];

  // ── Stats ──

  function buildStats(s: OrderStats) {
    const inTransit = s.in_transit + s.out_for_delivery;
    const rto = s.rto_initiated + s.rto_in_transit + s.rto_delivered;
    return [
      { icon: Package, label: "Total", value: s.selectedTotal ?? s.total, color: "bg-violet-500/10 text-violet-500" },
      { icon: Truck, label: "In Transit", value: s.selectedInTransit ?? inTransit, color: "bg-blue-500/10 text-blue-500" },
      { icon: CheckCircle2, label: "Delivered", value: s.selectedDelivered ?? s.delivered, color: "bg-emerald-500/10 text-emerald-500" },
      { icon: RotateCcw, label: "RTO", value: s.selectedRto ?? rto, color: "bg-orange-500/10 text-orange-500" },
      // "Revenue" used to show the sum of shipping charges — the seller's cost,
      // not their income. Both numbers are now named for what they are.
      { icon: IndianRupee, label: "Order Value", value: formatCurrency(s.orderValue), color: "bg-amber-500/10 text-amber-600" },
      { icon: Wallet, label: "Shipping Spend", value: formatCurrency(s.shippingSpend), color: "bg-sky-500/10 text-sky-600" },
    ];
  }

  // ── Per-row action state ──
  // Every row renders the same buttons, so spinners must be keyed to the row
  // the seller actually clicked — never to the mutation being globally pending.

  const [downloading, setDownloading] = useState<{ id: string; type: "label" | "invoice" | "manifest" } | null>(null);
  // Bulk downloads are keyed separately — they span the whole selection.
  const [downloadingManifest, setDownloadingManifest] = useState(false);
  const [downloadingLabels, setDownloadingLabels] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  const manifestingId = manifestOrders.isPending ? manifestOrders.variables?.[0] : undefined;
  const cancellingId = cancelOrder.isPending ? cancelOrder.variables?.id : undefined;
  const deletingId = deleteDraft.isPending ? deleteDraft.variables : undefined;
  const cloningId = cloneOrder.isPending ? cloneOrder.variables : undefined;
  const confirmingId = confirmOrder.isPending ? confirmOrder.variables : undefined;
  const undoingId = undoConfirmOrder.isPending ? undoConfirmOrder.variables : undefined;
  const rowBusy = (id: string) =>
    undoingId === id || confirmingId === id || manifestingId === id || cancellingId === id || deletingId === id || cloningId === id || downloading?.id === id;

  // ── Table width, derived from the rows on screen ──
  //
  // The widest Actions cell this page actually rendered. The Cancelled tab draws
  // one documents button and nothing else; the Booked tab draws the pickup and
  // cancel buttons too. Measuring instead of assuming is what keeps Amount out
  // from under the fixed column. Re-measured whenever a row's buttons can have
  // changed — a row that swaps "Cancel" for "Cancelling…" is wider.
  const actionsWidth = useActionsColumnWidth(tableContainerRef, [
    filteredOrders,
    manifestingId,
    cancellingId,
    deletingId,
    cloningId,
    confirmingId,
    downloading,
  ]);

  // Sum of every column. Handing antd the real total (rather than a constant
  // sized for the busiest page) means a wide viewport gets no horizontal scroll
  // at all and the columns share the slack — and a narrow one still scrolls
  // instead of squeezing cells below their declared widths.
  const tableWidth =
    Object.values(COL_W).reduce((sum, w) => sum + w, 0) + actionsWidth;

  // ── Download helpers ──

  async function handleDownload(type: "label" | "invoice" | "manifest", order: Order, e?: React.MouseEvent) {
    e?.stopPropagation();
    if (downloading) return;
    setDownloading({ id: order.id, type });
    try {
      if (type === "label") {
        await ordersApi.downloadLabel(order.id, order.awb);
        await queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      }
      else if (type === "invoice") await ordersApi.downloadInvoice(order.id, order.orderId);
      else await ordersApi.downloadManifest([order.id]);
    } catch (err) {
      toast.error("Download failed", { description: (err as Error).message });
    } finally {
      setDownloading(null);
    }
  }

  /**
   * The documents a single order can produce, for the row's Documents menu and
   * the mobile row menu — one list so the two can't drift. The manifest is only
   * offered once the order has an AWB, because that's what the sheet is a
   * receipt for.
   */
  function documentMenuItems(r: Order) {
    const busyType = downloading?.id === r.id ? downloading.type : null;
    const item = (
      key: "label" | "invoice" | "manifest",
      icon: ReactNode,
      label: string,
    ) => ({
      key,
      icon,
      label: busyType === key ? "Downloading…" : label,
      disabled: !!downloading,
    });
    const items = [
      item("label", <FileText size={14} />, "Shipping Label"),
      item("invoice", <ReceiptIndianRupee size={14} />, "Tax Invoice"),
    ];
    if (r.awb) items.push(item("manifest", <ClipboardList size={14} />, "Manifest"));
    return items;
  }

  /**
   * Manifest for the whole selection. No same-courier constraint here (unlike
   * the manifest *action*) — the PDF is split brand-wise server-side, one
   * numbered section per courier brand.
   */
  async function handleDownloadManifest() {
    const ids = selectedOrders.filter((o) => o.awb).map((o) => o.id);
    if (ids.length === 0 || downloadingManifest) return;
    setDownloadingManifest(true);
    try {
      await ordersApi.downloadManifest(ids);
    } catch (err) {
      toast.error("Manifest download failed", { description: (err as Error).message });
    } finally {
      setDownloadingManifest(false);
    }
  }

  /**
   * Every selected order's label in one PDF. Orders the server couldn't print
   * come back in `skipped` and are named in a warning — a stack that's quietly
   * one label short is how a shipment goes missing.
   */
  async function handleDownloadLabels() {
    const ids = printableSelected.map((o) => o.id);
    if (ids.length === 0 || downloadingLabels) return;
    setDownloadingLabels(true);
    try {
      const { count, skipped } = await ordersApi.downloadBulkLabels(ids);
      await queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY });
      if (skipped.length > 0) {
        toast.warning(`${count} label(s) downloaded, ${skipped.length} skipped`, {
          description: `Not printed: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? "…" : ""}`,
        });
      } else {
        toast.success(`${count} label(s) downloaded`);
      }
    } catch (err) {
      toast.error("Label download failed", { description: (err as Error).message });
    } finally {
      setDownloadingLabels(false);
    }
  }

  const handleDownloadCsv = useCallback(async () => {
    const range = resolveDatePresetRange(
      filters.applied.datePreset,
      filters.applied.dateFrom,
      filters.applied.dateTo,
    );
    if (filters.applied.datePreset === "custom" && !range) {
      toast.error("Select a date range before downloading the report");
      return;
    }
    if (range && new Date(range.to) < new Date(range.from)) {
      toast.error("The report end date must be on or after the start date");
      return;
    }

    const reportFilters: ReportFilters = {};
    reportFilters.orderViewStatus = draftsOnly ? undefined : filters.applied.status || "";
    if (range) {
      reportFilters.from = range.from;
      reportFilters.to = range.to;
    }
    const statuses = reportStatusesFor(draftsOnly || filters.applied.status === "confirmed" ? DRAFT_STATUS : filters.applied.status);
    if (statuses) reportFilters.status = statuses;
    if (!draftsOnly && filters.applied.status === "pending_label") {
      reportFilters.labelDownload = "pending";
      if (filters.applied.datePreset === "today") reportFilters.dateField = "awbAssignedAt";
    }
    if (!draftsOnly && [DRAFT_STATUS, "confirmed"].includes(filters.applied.status)) {
      reportFilters.sellerConfirmation = filters.applied.status === "confirmed" ? "confirmed" : "new";
    }
    if (!draftsOnly && type) reportFilters.orderType = type.toUpperCase();
    if (filters.applied.payment) reportFilters.paymentType = [filters.applied.payment];
    if (debouncedSearch) reportFilters.search = debouncedSearch;
    if (filters.applied.courier) reportFilters.courierName = [filters.applied.courier];

    setExportingCsv(true);
    try {
      await reportsApi.downloadCsv([...ORDER_REPORT_FIELDS], reportFilters);
      setExportingCsv(false);
      toast.success("Order report downloaded");
    } catch (err) {
      toast.error("Report download failed", { description: (err as Error).message });
    } finally {
      setExportingCsv(false);
    }
  }, [
    draftsOnly,
    filters.applied.datePreset,
    filters.applied.dateFrom,
    filters.applied.dateTo,
    filters.applied.status,
    filters.applied.payment,
    filters.applied.courier,
    debouncedSearch,
    type,
  ]);

  async function handleManifest(order: Order) {
    if (manifestOrders.isPending) return;
    try {
      await manifestOrders.mutateAsync([order.id]);
    } catch {
      // toast handled in hook
    }
  }

  async function handleCancel(order: Order) {
    if (cancelOrder.isPending) return;
    try {
      await cancelOrder.mutateAsync({ id: order.id });
    } catch {
      // toast handled in hook
    }
  }

  async function handleDeleteDraft(order: Order) {
    if (deleteDraft.isPending) return;
    try {
      await deleteDraft.mutateAsync(order.id);
    } catch {
      // toast handled in hook
    }
  }

  async function handleCloneOrder(order: Order) {
    if (cloneOrder.isPending) return;
    try {
      const draft = await cloneOrder.mutateAsync(order.id);
      navigate(orderTarget(`/orders/create?draft=${draft.id}`));
    } catch {
      // toast handled in hook
    }
  }

  // ── Table columns ──
  async function handleConfirm(order: Order) {
    if (confirmOrder.isPending) return;
    try { await confirmOrder.mutateAsync(order.id); } catch { /* hook displays the error */ }
  }
  async function handleUndoConfirm(order: Order) {
    if (undoConfirmOrder.isPending) return;
    try { await undoConfirmOrder.mutateAsync(order.id); } catch { /* hook displays the error */ }
  }

  const columns: ResponsiveColumnsType<Order> = [
    {
      title: "Order",
      key: "order",
      width: COL_W.order,
      mobileTitle: true,
      sorter: true,
      sortOrder: sortField === "createdAt" ? (sortOrder === "asc" ? "ascend" : "descend") : null,
      sortDirections: ["descend", "ascend"] as const,
      render: (_, r) => {
        const date = formatDate(r.createdAt);
        const target = isDraft(r) ? `/orders/create?draft=${r.id}` : `/orders/${r.id}`;
        return (
          <div className="min-w-0">
            {/* The seller's own reference (Shopify / channel / typed) stays the
                headline — it is what they search for. Our shipment number sits
                under it: it is the id the courier was booked under and the one
                support quotes back. Both are copyable, because both get pasted
                into a courier portal or a support thread rather than retyped. */}
            <div className="flex items-center gap-0.5 min-w-0">
              <Link to={orderTarget(target)} className="text-sm font-medium text-primary hover:text-primary/80 truncate no-underline">
                {r.orderId}
              </Link>
              <CopyButton text={r.orderId} title="Copy order ID" />
            </div>
            {r.systemOrderId && (
              <div className="flex items-center gap-0.5 min-w-0">
                <span className="text-[10px] font-mono text-tertiary truncate" title={`Shipment ID ${r.systemOrderId}`}>
                  {r.systemOrderId}
                </span>
                <CopyButton text={r.systemOrderId} title="Copy shipment ID" />
              </div>
            )}
            <span className="text-xs text-muted block mt-0.5">{date}</span>
          </div>
        );
      },
    },
    {
      title: "Channel",
      dataIndex: "source",
      key: "source",
      width: COL_W.source,
      render: (_, r) => <OrderSourceCell source={r.source} />,
    },
    {
      title: "Buyer Phone",
      key: "buyerPhone",
      width: COL_W.buyerPhone,
      render: (_, r) => (
        <div className="min-w-0">
          <span className="block text-[11px] text-muted truncate" title={r.deliveryAddress?.contactName}>{r.deliveryAddress?.contactName || "—"}</span>
          <span className="text-xs whitespace-nowrap tabular-nums">{r.buyerPhone || r.deliveryAddress?.phone || "—"}</span>
        </div>
      ),
    },
    {
      title: "Label",
      key: "labelDownloadStatus",
      width: COL_W.label,
      render: (_, r) => r.labelDownloadStatus ? <span className={`inline-flex whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] ${r.labelDownloadStatus === "downloaded" ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/25" : "bg-transparent text-muted border-border-light"}`}>
        {r.labelDownloadStatus === "downloaded" ? "Downloaded" : "Pending label"}
      </span> : null,
    },
    {
      title: "Status",
      key: "status",
      width: COL_W.status,
      render: (_, r) => {
        const cfg = ORDER_STATUS_CONFIG[r.status];
        // Uses the same palette as the order detail / NDR / RTO pages instead of
        // antd's preset tag colours, which rendered "Pending" as flat grey.
        return (
          <span
            className={`inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
              r.courierException ? "bg-amber-100 text-amber-900 border-amber-300" : cfg?.className ?? "bg-gray-500/10 text-gray-500 border-gray-500/20"
            }`}
          >
            {r.courierException?.label ?? (r.sellerConfirmed ? "Confirmed" : cfg?.label ?? r.status)}
          </span>
        );
      },
    },
    {
      title: "Destination",
      key: "destination",
      width: COL_W.destination,
      render: (_, r) => (
        <span className="text-xs text-muted flex items-center gap-1.5">
          <MapPin size={13} className="text-muted shrink-0" />
          <span className="truncate">{r.deliveryAddress.city}, {r.deliveryAddress.state}</span>
        </span>
      ),
    },
    {
      title: "Courier",
      key: "courier",
      width: COL_W.courier,
      ellipsis: true,
      render: (_, r) =>
        r.courierName ? (
          // `flex` (not inline-flex) + min-w-0 on both the row and the label is
          // what actually lets `truncate` clamp inside the fixed column — an
          // inline-flex sizes to its content and spills over the AWB column.
          <span className="flex w-full min-w-0 items-center gap-1.5">
            <CourierMark size="sm" name={r.courierName} logo={r.courierLogo} />
            <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={r.courierName}>
              {r.courierName}
            </span>
          </span>
        ) : (
          <Tag bordered={false}>—</Tag>
        ),
    },
    {
      title: "AWB",
      key: "awb",
      width: COL_W.awb,
      render: (_, r) =>
        r.awb ? (
          <div className="flex items-center gap-1">
            <button type="button" className="text-xs font-mono text-foreground truncate underline underline-offset-2 hover:text-primary" title="View tracking" onClick={(event) => { event.stopPropagation(); navigate(`/tools/order-tracking?awb=${encodeURIComponent(r.awb!)}`); }}>{r.awb}</button>
            <CopyButton text={r.awb} title="Copy AWB" />
          </div>
        ) : (
          <span className="text-xs text-muted">—</span>
        ),
    },
    {
      // The order's own value — what the buyer is paying for the goods — not the
      // shipping charge. Sellers reconcile this column against their storefront,
      // and a freight figure under a heading that says "Amount" reads as the
      // order being worth ₹65. The shipping charge has its own home on the
      // order detail page.
      //
      // COD/Prepaid rides along here rather than in a column of its own: the two
      // are read together ("₹1,299 to collect" vs "₹1,299 already paid"), and a
      // whole column for a three-letter tag was 88px that Destination and
      // Courier needed more.
      title: "Amount",
      key: "amount",
      width: COL_W.amount,
      align: "right",
      sorter: true,
      sortOrder: sortField === "orderAmount" ? (sortOrder === "asc" ? "ascend" : "descend") : null,
      sortDirections: ["descend", "ascend"] as const,
      render: (_, r) => {
        const itemAmounts = itemAmountBreakdown(r);
        return (
          <div className="flex flex-col items-end gap-0.5 leading-tight">
          {itemAmounts.length > 0 ? (
            <div className="max-w-full space-y-0.5 text-right">
              {itemAmounts.slice(0, 3).map((item, index) => (
                <div key={`${item.name}-${index}`} className="text-[11px] text-foreground tabular-nums">
                  <span className="text-tertiary">{index + 1}.</span> {formatCurrency(item.amount)}
                </div>
              ))}
              {itemAmounts.length > 3 ? (
                <div className="text-[10px] text-muted">+{itemAmounts.length - 3} more</div>
              ) : null}
              <div className="text-xs font-semibold text-foreground tabular-nums">
                Total {formatCurrency(r.orderAmount ?? 0)}
              </div>
            </div>
          ) : (
            <span className="text-sm font-medium text-foreground tabular-nums">
              {formatCurrency(r.orderAmount ?? 0)}
            </span>
          )}
          {r.paymentType ? (
            <span
              className={`inline-flex items-center rounded px-1.5 py-px text-[10px] font-bold uppercase tracking-wide border ${
                r.paymentType === "cod"
                  ? "bg-amber-500/15 text-amber-600 border-amber-500/25"
                  : "bg-emerald-500/10 text-emerald-600 border-emerald-500/25"
              }`}
            >
              {r.paymentType}
            </span>
          ) : (
            <span className="text-[10px] text-muted">—</span>
          )}
          </div>
        );
      },
    },
    {
      title: "Actions",
      key: "actions",
      // Measured from the buttons this page actually renders — see actionsWidth.
      width: actionsWidth,
      align: "right",
      fixed: "right",
      mobileMenu: (r: Order) => {
        // Drafts have their own lifecycle: ship / edit / delete.
        if (isDraft(r)) {
          return [
            ...(!r.sellerConfirmed ? [{ key: "confirm", icon: <CheckCircle2 size={14} />,
              label: confirmingId === r.id ? "Confirming…" : "Confirm", disabled: rowBusy(r.id), onClick: () => handleConfirm(r) }] : []),
            ...(r.sellerConfirmed ? [{key:"undo-confirm",icon:<RotateCcw size={14}/>,label:undoingId===r.id ? "Undoing…" : "Undo Confirm",disabled:rowBusy(r.id),onClick:()=>handleUndoConfirm(r)}] : []),
            {
              key: "ship",
              icon: <Truck size={14} />,
              label: "Ship Order",
              onClick: () => navigate(orderTarget(`/orders/create?draft=${r.id}&step=3`)),
            },
            {
              key: "edit",
              icon: <FileText size={14} />,
              label: "Edit Draft",
              onClick: () => navigate(orderTarget(`/orders/create?draft=${r.id}`)),
            },
            {
              key: "clone",
              icon: cloningId === r.id ? <Loader2 size={14} className="animate-spin" /> : <Copy size={14} />,
              label: cloningId === r.id ? "Cloning..." : "Clone Shipment",
              disabled: rowBusy(r.id),
              onClick: () => handleCloneOrder(r),
            },
            { key: "d1", type: "divider" as const },
            {
              key: "delete",
              icon: <X size={14} />,
              label: deletingId === r.id ? "Deleting…" : "Delete Draft",
              danger: true,
              disabled: rowBusy(r.id),
              onClick: () => handleDeleteDraft(r),
            },
          ];
        }
        const items: any[] = [
          {
            key: "view",
            icon: <Eye size={14} />,
            label: "View Details",
            onClick: () => navigate(orderTarget(`/orders/${r.id}`)),
          },
          {
            key: "clone",
            icon: cloningId === r.id ? <Loader2 size={14} className="animate-spin" /> : <Copy size={14} />,
            label: cloningId === r.id ? "Cloning..." : "Clone Shipment",
            disabled: rowBusy(r.id),
            onClick: () => handleCloneOrder(r),
          },
          { key: "d1", type: "divider" as const },
          // Same document list the desktop Documents menu offers — `key` is the
          // document type, so one handler covers both.
          ...documentMenuItems(r).map((d) => ({
            ...d,
            onClick: () => handleDownload(d.key, r),
          })),
        ];
        if (canManifest(r)) {
          items.splice(1, 0, {
            key: "manifest",
            icon: <ClipboardCheck size={14} />,
            label: manifestingId === r.id ? "Requesting pickup…" : "Pickups & Manifests",
            disabled: rowBusy(r.id),
            onClick: () => handleManifest(r),
          });
        }
        if (canCancel(r)) {
          items.splice(canManifest(r) ? 2 : 1, 0, {
            key: "cancel",
            icon: <X size={14} />,
            label: cancellingId === r.id ? "Cancelling…" : "Cancel Order",
            danger: true,
            disabled: rowBusy(r.id),
            onClick: () => handleCancel(r),
          });
        }
        return items;
      },
      render: (_, r) => {
        const busy = rowBusy(r.id);
        return isDraft(r) ? (
          <div data-actions-cell className="inline-flex flex-col items-end gap-1" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-1">
            {r.sellerConfirmed && <button disabled={busy} onClick={()=>handleUndoConfirm(r)}
              className="shrink-0 px-2 py-1 text-[11px] font-medium rounded-md border border-amber-300 bg-amber-100 text-amber-900 hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
              {undoingId===r.id ? "Undoing…" : "Undo Confirm"}
            </button>}
            {!r.sellerConfirmed && <button disabled={busy} onClick={() => handleConfirm(r)}
              className="shrink-0 px-2 py-1 text-[11px] rounded-md border border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10 disabled:opacity-50">
              {confirmingId === r.id ? "Confirming…" : "Confirm"}
            </button>}
            <Tooltip title="Choose courier & ship">
              <button
                disabled={busy}
                onClick={(e) => { e.stopPropagation(); navigate(orderTarget(`/orders/create?draft=${r.id}&step=3`)); }}
                className="shrink-0 whitespace-nowrap px-2 py-1 text-[11px] font-medium rounded-md bg-primary text-white hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Ship
              </button>
            </Tooltip>
            </div>
            <div className="flex items-center gap-1">
            <Tooltip title="Edit Draft">
              <button
                disabled={busy}
                onClick={(e) => { e.stopPropagation(); navigate(orderTarget(`/orders/create?draft=${r.id}`)); }}
                className="shrink-0 p-1.5 rounded hover:bg-surface-muted transition-colors text-muted hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <FileText size={14} />
              </button>
            </Tooltip>
            <Tooltip title="Clone Shipment">
              <button
                disabled={busy}
                onClick={(e) => { e.stopPropagation(); handleCloneOrder(r); }}
                className="shrink-0 p-1.5 rounded hover:bg-surface-muted transition-colors text-muted hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {cloningId === r.id ? <Loader2 size={14} className="animate-spin" /> : <Copy size={14} />}
              </button>
            </Tooltip>
            <Popconfirm
              title="Delete this draft?"
              description="The saved order details will be removed."
              okText="Delete"
              okButtonProps={{ danger: true, loading: deletingId === r.id }}
              cancelText="Keep"
              onConfirm={() => handleDeleteDraft(r)}
            >
              <Tooltip title="Delete Draft">
                <button
                  disabled={busy}
                  onClick={(e) => e.stopPropagation()}
                  aria-label="Delete draft"
                  className="shrink-0 inline-flex items-center gap-1 p-1.5 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {deletingId === r.id ? <Loader2 size={14} className="animate-spin" /> : <><X size={14} /> Delete</>}
                </button>
              </Tooltip>
            </Popconfirm>
            </div>
          </div>
        ) : (
        <div data-actions-cell className="inline-flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {canManifest(r) && (
            <Tooltip title="Request the courier pickup and generate the manifest">
              <button
                aria-label="Pickups & Manifests"
                disabled={busy}
                onClick={(e) => { e.stopPropagation(); handleManifest(r); }}
                className="shrink-0 inline-flex items-center justify-center p-1.5 rounded-md bg-primary text-white hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {manifestingId === r.id ? <Loader2 size={14} className="animate-spin" /> : <ClipboardCheck size={14} />}
              </button>
            </Tooltip>
          )}
          {canCancel(r) && (
            <Popconfirm
              title="Cancel this order?"
              description="The freight charge is refunded to your wallet. This can't be undone."
              okText="Cancel order"
              okButtonProps={{ danger: true, loading: cancellingId === r.id }}
              cancelText="Keep order"
              onConfirm={() => handleCancel(r)}
            >
              {/* Icon-only for the same reason as Documents — the word "Cancel"
                  cost every row 60-odd px of column width. */}
              <Tooltip title="Cancel Order">
                <button
                  disabled={busy}
                  onClick={(e) => e.stopPropagation()}
                  className="shrink-0 p-1.5 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {cancellingId === r.id
                    ? <Loader2 size={14} className="animate-spin" />
                    : <X size={14} />}
                </button>
              </Tooltip>
            </Popconfirm>
          )}
          <Tooltip title="Clone Shipment">
            <button
              disabled={busy}
              onClick={(e) => { e.stopPropagation(); handleCloneOrder(r); }}
              className="shrink-0 p-1.5 rounded hover:bg-surface-muted transition-colors text-muted hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {cloningId === r.id ? <Loader2 size={14} className="animate-spin" /> : <Copy size={14} />}
            </button>
          </Tooltip>
          {/* One entry point for every document. Three side-by-side icons were
              unlabelled *and* the widest part of the cell; this stays one icon
              and names each document in the menu instead. Deliberately icon-only
              — every column is as wide as its widest row, so a text label here
              is paid for by every draft row's blank space. */}
          <Dropdown
            trigger={["click"]}
            placement="bottomRight"
            menu={{
              items: documentMenuItems(r),
              onClick: ({ key, domEvent }) => {
                domEvent.stopPropagation();
                handleDownload(key as "label" | "invoice" | "manifest", r);
              },
            }}
          >
            <button
              type="button"
              title="Download documents"
              disabled={!!downloading}
              onClick={(e) => e.stopPropagation()}
              className="shrink-0 p-2 rounded-md border border-border-light hover:bg-surface-muted transition-colors text-muted hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {downloading?.id === r.id
                ? <Loader2 size={17} className="animate-spin" />
                : <FileDown size={17} />}
            </button>
          </Dropdown>
        </div>
        );
      },
    },
  ];

  // ── Empty States ──

  // The drafts page keys off the draft count — a seller with 200 booked orders
  // and no drafts should still get the empty state, not an empty table.
  if (isError && !data) {
    return <div role="alert" className="rounded-xl border border-border-light p-5">
      <p className="text-sm text-foreground">Orders could not be loaded. Your saved orders are unchanged.</p>
      <button type="button" className="mt-3 rounded-lg border border-border-light px-3 py-2 text-sm" onClick={() => void refetch()}>Retry loading orders</button>
    </div>;
  }

  const isEmpty = !appliedDateRange && !filters.applied.status && !debouncedSearch &&
    (draftsOnly ? (stats?.ready_to_ship ?? 0) + (stats?.confirmed ?? 0) === 0 : stats?.total === 0);
  if (!isLoading && isEmpty) {
    return (
      <motion.div
        key={type ?? "all"}
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-0 sm:justify-between mb-5">
          <div>
            <h1 className="text-lg font-bold text-foreground">{title}</h1>
            <p className="text-xs text-muted mt-0.5">{description}</p>
          </div>
          {!draftsOnly && <Link
            to={type === "b2b" ? "/orders/b2b/bulk-upload" : "/orders/b2c/bulk-upload"}
            className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold text-foreground border border-border-light hover:bg-surface-muted transition-colors no-underline"
          ><Upload className="w-4 h-4" />Bulk Upload</Link>}
          {type === "b2c" && (
            <Tooltip title="Pull latest orders from active Shopify stores">
              <button
                type="button"
                onClick={handleSyncShopifyOrders}
                disabled={syncIntegration.isPending}
                className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold text-foreground border border-border-light hover:bg-surface-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {syncIntegration.isPending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                Sync Orders
              </button>
            </Tooltip>
          )}
        </div>
        <div className="bg-background-elevated rounded-2xl border border-border-light p-12 sm:p-16 flex flex-col items-center text-center">
          <div className="w-16 h-16 rounded-2xl bg-primary/10 flex items-center justify-center mb-5">
            {icon}
          </div>
          <h2 className="text-base font-bold text-foreground mb-2">
            {draftsOnly ? "No drafts right now" : `No ${type ? `${type.toUpperCase()} ` : ""}orders yet`}
          </h2>
          <p className="text-sm text-muted max-w-sm mb-6">
            {draftsOnly
              ? "Save an order without picking a courier — or park a whole bulk upload — and it waits here until you book it."
              : "Once you create your first shipping order, it will appear here."}
          </p>
          <Link
            to="/orders/create"
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-primary border-2 border-primary/20 hover:bg-primary/[0.04] transition-colors no-underline"
          >
            {draftsOnly ? "Create an order" : "Create your first order"}
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      key={type ?? "all"}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
      className="space-y-4"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-0 sm:justify-between">
        <div>
          <h1 className="text-lg font-bold text-foreground">{title}</h1>
          <p className="text-xs text-muted mt-0.5">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {type === "b2c" && (
            <Tooltip title="Pull latest orders from active Shopify stores">
              <button
                type="button"
                onClick={handleSyncShopifyOrders}
                disabled={syncIntegration.isPending}
                className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold text-foreground border border-border-light hover:bg-surface-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {syncIntegration.isPending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                Sync Orders
              </button>
            </Tooltip>
          )}
          {!draftsOnly && (
            <Link
              to={type === "b2b" ? "/orders/b2b/bulk-upload" : "/orders/b2c/bulk-upload"}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold text-foreground border border-border-light hover:bg-surface-muted transition-colors no-underline"
            >
              <Upload className="w-4 h-4" />
              Bulk Upload
            </Link>
          )}
          <Link
            to="/orders/create"
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-accent to-accent-hover shadow-sm hover:shadow-md transition-shadow no-underline flex-1 sm:flex-initial"
          >
            <Plus className="w-4 h-4" />
            Create Order
          </Link>
        </div>
      </div>

      {/* Status tabs — pointless on the drafts view, where every row is a draft. */}
      {stats && !draftsOnly && (
        <div className="flex items-center gap-0.5 overflow-x-auto scrollbar-thin border-b border-border-light">
          {ORDER_TABS.map((tab) => {
            const active = (filters.applied.status || "") === tab.value;
            const count = stats[tab.statKey] as number;
            return (
              <button
                key={tab.value || "all"}
                type="button"
                onClick={() => selectStatusTab(tab.value)}
                className={`relative shrink-0 px-3 py-2 text-xs font-semibold transition-colors ${
                  active ? "text-primary" : "text-muted hover:text-foreground"
                }`}
              >
                {tab.label}
                <span
                  className={`ml-1.5 tabular-nums ${active ? "text-primary" : "text-tertiary"}`}
                >
                  {count}
                </span>
                {active && (
                  <span className="absolute left-2 right-2 -bottom-px h-0.5 rounded-full bg-primary" />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* The note for the open tab, if it has one. Always on screen rather than
          a hover tooltip — the whole point is that a seller who lands on an
          empty tab shouldn't have to go looking for the explanation. */}
      {stats && !draftsOnly && labelQueueNote && (
        <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-surface-muted border border-border-light text-xs text-muted">
          <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-tertiary" />
          <p className="m-0 leading-relaxed">{labelQueueNote}</p>
        </div>
      )}
      {dateBasisNote && <p className="text-xs text-muted" role="note">{dateBasisNote}</p>}

      {/* Selection action bar */}
      {selectedRowKeys.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 px-3 py-2 rounded-xl bg-primary/[0.04] border border-primary/20 text-xs">
          <span className="font-medium text-foreground">
            {selectedRowKeys.length} selected
          </span>
          {draftSelected.length > 0 && (
            <>
              <span className="text-muted">· {draftSelected.length} draft{draftSelected.length !== 1 ? "s" : ""}</span>
              {draftSelected.length > BULK_SHIP_MAX && (
                <span className="text-amber-600">· max {BULK_SHIP_MAX} per bulk booking</span>
              )}
            </>
          )}
          {manifestableSelected.length > 0 && (
            <>
              <span className="text-muted">
                · {manifestableSelected.length} ready for pickup
              </span>
              {selectedProviders.size > 1 && (
                <span className="text-muted">
                  · {[...selectedCourierNames].join(", ")} — one sheet per courier
                </span>
              )}
            </>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              onClick={() => setSelectedRowKeys([])}
              className="text-xs text-muted hover:text-foreground"
            >
              Clear
            </button>
            <Tooltip
              title={
                printableSelected.length === 0
                  ? "Select booked orders (with an AWB) to print their labels"
                  : "One PDF, one label per page, in the order listed here"
              }
            >
              <button
                onClick={handleDownloadLabels}
                disabled={printableSelected.length === 0 || downloadingLabels}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold text-foreground border border-border-light hover:bg-surface-muted transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {downloadingLabels
                  ? <Loader2 size={12} className="animate-spin" />
                  : <FileText size={12} />}
                {downloadingLabels ? "Preparing…" : `Download Labels ${printableSelected.length || ""}`}
              </button>
            </Tooltip>
            <Tooltip
              title={
                printableSelected.length === 0
                  ? "Select shipped orders (with an AWB) to download their manifest"
                  : "One numbered section per courier brand, each on its own page"
              }
            >
              <button
                onClick={handleDownloadManifest}
                disabled={printableSelected.length === 0 || downloadingManifest}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold text-foreground border border-border-light hover:bg-surface-muted transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {downloadingManifest
                  ? <Loader2 size={12} className="animate-spin" />
                  : <ClipboardList size={12} />}
                {downloadingManifest ? "Preparing…" : `Download Manifest ${printableSelected.length || ""}`}
              </button>
            </Tooltip>
            <Popconfirm
              title={`Cancel ${cancellableSelected.length} order${cancellableSelected.length !== 1 ? "s" : ""}?`}
              description="Freight charges are refunded to your wallet. This can't be undone."
              okText="Cancel orders"
              okButtonProps={{ danger: true, loading: bulkCancel.isPending }}
              cancelText="Keep orders"
              onConfirm={handleBulkCancel}
              disabled={cancellableSelected.length === 0}
            >
              <Tooltip
                title={
                  cancellableSelected.length === 0
                    ? "None of the selected orders can be cancelled"
                    : `${cancellableSelected.length} of ${selectedRowKeys.length} selected can be cancelled`
                }
              >
                <button
                  disabled={cancellableSelected.length === 0 || bulkCancel.isPending}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold text-red-500 border border-red-200 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {bulkCancel.isPending
                    ? <Loader2 size={12} className="animate-spin" />
                    : <X size={12} />}
                  {bulkCancel.isPending ? "Cancelling…" : `Cancel ${cancellableSelected.length || ""}`}
                </button>
              </Tooltip>
            </Popconfirm>
            {/* Drafts are deleted, never cancelled — there's no booking to undo
                and no refund to make, so this is its own action. */}
            {draftSelected.length > 1 && (
              <Popconfirm
                title={`Merge ${draftSelected.length} drafts into one order?`}
                description="Products, SKU, size, color, value, boxes and storefront links are carried into the first selected draft."
                okText="Merge drafts"
                okButtonProps={{ loading: mergeDrafts.isPending }}
                cancelText="Keep separate"
                onConfirm={handleMergeDrafts}
                disabled={!canMergeDrafts}
              >
                <Tooltip title={mergeCompatibility.reason}>
                  <button
                    disabled={!canMergeDrafts || mergeDrafts.isPending}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold text-foreground border border-border-light hover:bg-surface-muted transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {mergeDrafts.isPending ? <Loader2 size={12} className="animate-spin" /> : <Package size={12} />}
                    {mergeDrafts.isPending ? "Merging..." : `Merge ${draftSelected.length}`}
                  </button>
                </Tooltip>
              </Popconfirm>
            )}
            {draftSelected.length > 0 && (
              <Popconfirm
                title={`Delete ${draftSelected.length} draft${draftSelected.length !== 1 ? "s" : ""}?`}
                description="They leave your orders list. Nothing has been booked or charged."
                okText="Delete drafts"
                okButtonProps={{ danger: true, loading: bulkDeleteDrafts.isPending }}
                cancelText="Keep them"
                onConfirm={handleBulkDeleteDrafts}
              >
                <button
                  disabled={bulkDeleteDrafts.isPending}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold text-red-500 border border-red-200 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {bulkDeleteDrafts.isPending
                    ? <Loader2 size={12} className="animate-spin" />
                    : <Trash2 size={12} />}
                  {bulkDeleteDrafts.isPending ? "Deleting…" : `Delete ${draftSelected.length}`}
                </button>
              </Popconfirm>
            )}
            {/* Drafts have no courier yet, so booking can't happen from this bar —
                it opens the ship screen where a courier is priced and confirmed
                per order. Shown only when the selection actually holds drafts. */}
            {draftSelected.length > 0 && (
              <Tooltip
                title={
                  canBulkShip
                    ? `Pick a courier for each of the ${draftSelected.length} selected draft${draftSelected.length !== 1 ? "s" : ""}, then book`
                    : `Select at most ${BULK_SHIP_MAX} drafts per booking`
                }
              >
                <button
                  onClick={handleBulkShip}
                  disabled={!canBulkShip}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-primary text-white disabled:opacity-40 disabled:cursor-not-allowed hover:bg-primary/90 transition-colors"
                >
                  <Truck size={12} />
                  Book &amp; Ship {draftSelected.length}
                </button>
              </Tooltip>
            )}
            <Tooltip
              title={
                canBulkManifest
                  ? "Raises the courier pickup for every selected order and generates the manifest"
                  : "Select booked orders that have not been handed over yet"
              }
            >
              <button
                onClick={handleBulkManifest}
                disabled={!canBulkManifest || bulkManifest.isPending}
                className="px-3 py-1.5 rounded-md text-xs font-semibold bg-primary text-white disabled:opacity-40 disabled:cursor-not-allowed hover:bg-primary/90 transition-colors"
              >
                {bulkManifest.isPending
                  ? "Requesting pickup…"
                  : `Pickups & Manifests ${manifestableSelected.length || ""}`}
              </button>
            </Tooltip>
          </div>
        </div>
      )}

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {buildStats(stats).map((s, i) => (
            <StatCard key={s.label} icon={s.icon} label={s.label} value={s.value} color={s.color} index={i} />
          ))}
        </div>
      )}

      {/* Filters */}
      <CollapsibleFilters
        primary={primaryFilters}
        secondary={secondaryFilters}
        activeCount={activeFilterCount}
        onApply={filters.apply}
        onClearAll={filters.clearAll}
        extra={
          <div className="flex items-center gap-2">
            {pagination ? (
              <span className="text-[11px] font-medium text-muted tabular-nums">
                {pagination.total} order{pagination.total !== 1 ? "s" : ""}
              </span>
            ) : null}
            <Tooltip title="Download the current status/date report as CSV">
              <button
                type="button"
                onClick={handleDownloadCsv}
                disabled={exportingCsv}
                className="inline-flex h-[30px] items-center gap-1.5 rounded-md border border-border-light px-2.5 text-[11px] font-semibold text-foreground transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
              >
                {exportingCsv ? <Loader2 size={12} className="animate-spin" /> : <FileDown size={12} />}
                {exportingCsv ? "Preparing" : "Download CSV"}
              </button>
            </Tooltip>
          </div>
        }
      />

      {/* Table. The wrapper is what useActionsColumnWidth measures inside. */}
      <p className="wow-horizontal-hint">Scroll the table sideways to see courier, amount and actions.</p>
      <div ref={tableContainerRef} className="reference-orders-table">
      <ResponsiveTable
        columns={columns}
        dataSource={filteredOrders}
        rowKey="id"
        // Only the first load dims the table. Background refetches (every
        // mutation invalidates this query) kept flashing the spin overlay over
        // rows that were already on screen — `keepPreviousData` means the data
        // is still valid, so there's nothing to hide.
        loading={isLoading}
        size="small"
        rowSelection={{
          selectedRowKeys,
          onChange: setSelectedRowKeys,
          // Every row is selectable, drafts included — they're what "Book & Ship"
          // acts on. Each bulk action filters the selection down to the rows it
          // can actually handle (drafts have no AWB, so they're never manifested
          // or printed), so a mixed selection is a valid thing to make.
        }}
        onChange={(_pagination, _filters, sorter, extra) => {
          if (extra.action !== "sort") return;
          if (!Array.isArray(sorter) && sorter.order) {
            // "amount" is the order's value, so it sorts on declaredValue —
            // not on the freight charge the column used to show.
            const fieldMap: Record<string, string> = { order: "createdAt", amount: "orderAmount" };
            filters.setSort(fieldMap[sorter.columnKey as string] ?? "createdAt", sorter.order === "ascend" ? "asc" : "desc");
          } else {
            filters.setSort();
          }
        }}
        onRow={(record) => ({
          onClick: () =>
            navigate(orderTarget(isDraft(record) ? `/orders/create?draft=${record.id}` : `/orders/${record.id}`)),
          className: "cursor-pointer",
        })}
        pagination={
          pagination
            ? {
                current: pagination.page,
                pageSize: pagination.limit,
                total: pagination.total,
                onChange: (p: number, size: number) => {
                  if (size !== pageSize) {
                    setPageSize(size);
                  } else {
                    setPage(p);
                  }
                },
                showSizeChanger: true,
                pageSizeOptions: ["10", "20", "50", "100"],
                showTotal: (total: number, range: [number, number]) =>
                  `${range[0]}–${range[1]} of ${total}`,
              }
            : false
        }
        // The real sum of the column widths, recomputed as the Actions column
        // grows and shrinks. Wider than the viewport → scrolls; narrower → antd
        // stretches the columns to fill and nothing is hidden behind the fixed
        // Actions column.
        scroll={{ x: tableWidth }}
        // The Pending tab is expected to be empty (see ORDER_TABS), so the
        // generic line there reads like something failed to load. The full
        // explanation is in the note above the table, so this just confirms the
        // empty tab is normal. Kept a plain string: ResponsiveTable's mobile
        // card view renders emptyText as text.
        locale={{
          emptyText:
            filters.applied.status === "created"
              ? "Nothing pending — that's normal."
              : "No matching orders",
        }}
      />
      </div>
    </motion.div>
  );
}
