import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import { Alert, Select, Tag, Tooltip } from "antd";
import {
  AlertTriangle,
  ArrowLeft,
  IndianRupee,
  Loader2,
  MapPin,
  Package,
  RotateCcw,
  Truck,
  Warehouse,
} from "lucide-react";
import { toast } from "sonner";
import {
  ordersApi,
  type ShipDraftItem,
  type PickupSource,
  type PickupChoice,
  BULK_SHIP_MAX,
} from "@/lib/ordersApi";
import type { Order } from "@/lib/ordersTypes";
import type { AvailableCourier } from "@/lib/ratesApi";
import { useShipDrafts } from "@/queries/useOrders";
import { usePickupAddresses } from "@/pages/settings/pickup-addresses/queries";
import { ResponsiveTable, CourierMark } from "@/components/common";
import type { ResponsiveColumnsType } from "@/components/common";
import { formatCurrency } from "@/lib/utils";
import { DRAFT_ORDERS_ROUTE } from "@/lib/ordersConfig";
import { ordersReturnTo } from "@/lib/ordersView";

type RowStatus = "loading" | "ready" | "blocked";

interface RowState {
  order: Order;
  status: RowStatus;
  couriers: AvailableCourier[];
  selectedCourierId?: string;
  /** Why a blocked row can't ship — shown verbatim, it's already seller-worded. */
  note?: string;
  pickupSource: PickupSource;
  /** Present only after the seller explicitly chooses priority auto-selection. */
  priority?: number;
}

const PRIORITY_SELECT_VALUE = "__seller_priority__";

/**
 * Bulk book & ship, reached from the Drafts tab.
 *
 * Drafts (typically a CSV upload saved for later) carry everything except a
 * courier. This page prices every selected draft in one call, defaults each to
 * its cheapest serviceable courier, and lets the seller change any before
 * booking. Drafts that can't ship — no pickup address, unserviceable route,
 * B2B — are listed with the reason and skipped rather than silently dropped.
 *
 * Wallet is debited per order at booking time, exactly as a single ship does.
 */
export function ShipDraftsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = ordersReturnTo(new URLSearchParams(location.search).get("returnTo"), DRAFT_ORDERS_ROUTE);
  const selectedDrafts = useMemo(
    () => (location.state as { orders?: Order[] } | null)?.orders ?? [],
    [location.state],
  );
  const shipDrafts = useShipDrafts();
  const { data: pickupAddresses = [], isLoading: pickupsLoading } = usePickupAddresses();

  const [rows, setRows] = useState<RowState[]>(() =>
    selectedDrafts.map((order) => ({
      order,
      status: "loading" as const,
      couriers: [],
      pickupSource: "order" as const,
    })),
  );

  // Pickup for the batch. Two modes, one control:
  //   • nothing chosen → drafts keep their own pickup, and the primary
  //     warehouse fills in for the ones saved without any (the common case
  //     needs no interaction at all);
  //   • an address chosen → every draft ships from it, in one click.
  // Derived rather than synced into state, so the first pricing run already
  // has the right origin instead of re-pricing a beat later.
  const activePickups = useMemo(() => pickupAddresses.filter((p) => p.isActive), [pickupAddresses]);
  const [pickupForAllId, setPickupForAllId] = useState<string>();
  const defaultPickupId = (activePickups.find((p) => p.isPrimary) ?? activePickups[0])?.id;
  const pickupChoice: PickupChoice = {
    pickupAddressId: pickupForAllId ?? defaultPickupId,
    applyPickupToAll: Boolean(pickupForAllId),
  };

  // Nothing to ship (direct hit, or a refresh that dropped the router state) —
  // send them back to the tab they came from rather than showing an empty page.
  useEffect(() => {
    if (selectedDrafts.length === 0) {
      navigate(returnTo, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Price every draft in ONE call, and re-price whenever the stand-in pickup
  // changes (it moves the origin pincode, so every rate moves with it). Only
  // ids go out — destination, weight and value are read off the order rows
  // server-side, so a half-loaded page can't skew the batch.
  const priceRun = useRef(0);
  const priorityRun = useRef(0);
  useEffect(() => {
    if (selectedDrafts.length === 0) return;
    // Wait for the pickup list before the first run, so drafts missing a pickup
    // aren't reported unshippable when a perfectly good stand-in is moments away.
    if (pickupsLoading) return;

    const run = ++priceRun.current;
    ++priorityRun.current; // a pickup re-price supersedes a priority selection in flight
    setRows((prev) => prev.map((r) => ({ ...r, status: "loading" as const, note: undefined })));

    (async () => {
      try {
        const results = await ordersApi.draftRates(
          selectedDrafts.map((o) => o.id),
          pickupChoice,
        );
        if (run !== priceRun.current) return; // a newer run superseded this one
        const byId = new Map(results.map((r) => [r.orderId, r]));
        setRows(
          selectedDrafts.map((order) => {
            const res = byId.get(order.id);
            const pickupSource = res?.pickupSource ?? "none";
            const couriers = [...(res?.couriers ?? [])].sort(
              (a, b) => a.rate.totalCharge - b.rate.totalCharge,
            );
            if (couriers.length === 0) {
              return {
                order,
                status: "blocked" as const,
                couriers: [],
                note: res?.error ?? "No courier is serviceable on this route",
                pickupSource,
              };
            }
            return {
              order,
              status: "ready" as const,
              couriers,
              selectedCourierId: couriers[0].courierId,
              pickupSource,
            };
          }),
        );
      } catch (err) {
        if (run !== priceRun.current) return;
        // Per-row problems come back inside the response, so landing here means
        // the request itself failed. Say what actually went wrong.
        const e = err as { code?: string; message?: string };
        const reason =
          e.code === "ECONNABORTED"
            ? "Pricing took too long. Try again with fewer orders selected."
            : e.message || "Couldn't reach the pricing service.";
        toast.error("Could not fetch couriers", { description: reason });
        setRows((prev) => prev.map((r) => ({ ...r, status: "blocked" as const, note: reason })));
      }
    })();
    // Re-prices whenever the batch pickup changes — it moves the origin
    // pincode, so every rate moves with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickupChoice.pickupAddressId, pickupChoice.applyPickupToAll, pickupsLoading]);

  const setCourier = (orderId: string, courierId: string) =>
    setRows((prev) =>
      prev.map((r) => (r.order.id === orderId ? { ...r, selectedCourierId: courierId, priority: undefined } : r)),
    );

  /**
   * Resolve priority once into real courier choices. The booking request gets
   * those IDs directly, so later setting changes and booking failures cannot
   * silently switch a shipment to another courier.
   */
  async function applyPriority(orderIds: string[]) {
    if (orderIds.length === 0) return;
    const idSet = new Set(orderIds);
    const run = ++priorityRun.current;
    let beforeSelection: RowState[] = [];
    setRows((prev) => {
      beforeSelection = prev;
      return prev.map((row) => idSet.has(row.order.id) && row.status === "ready" ? { ...row, status: "loading" as const } : row);
    });
    try {
      const results = await ordersApi.draftPrioritySelection(orderIds, pickupChoice);
      if (run !== priorityRun.current) return;
      const byId = new Map(results.map((result) => [result.orderId, result]));
      let unchanged = 0;
      setRows((prev) => prev.map((row) => {
        const result = byId.get(row.order.id);
        if (!result || !idSet.has(row.order.id)) return row;
        const couriers = [...result.couriers].sort((a, b) => a.rate.totalCharge - b.rate.totalCharge);
        if (couriers.length === 0) {
          return { ...row, status: "blocked" as const, couriers: [], note: result.error ?? "No courier is serviceable on this route", pickupSource: result.pickupSource, priority: undefined };
        }
        if (!result.selectedCourierId) {
          unchanged += 1;
          // Keep the seller's visible existing choice if no ranked courier can
          // carry this route; never silently fall back to another priority.
          const selectedCourierId = couriers.some((courier) => courier.courierId === row.selectedCourierId)
            ? row.selectedCourierId
            : couriers[0].courierId;
          return { ...row, status: "ready" as const, couriers, selectedCourierId, pickupSource: result.pickupSource, priority: undefined };
        }
        return { ...row, status: "ready" as const, couriers, selectedCourierId: result.selectedCourierId, pickupSource: result.pickupSource, priority: result.priority };
      }));
      if (unchanged > 0) {
        toast.warning(`${unchanged} draft${unchanged !== 1 ? "s" : ""} kept the current courier`, {
          description: "No courier from your saved priority is serviceable for those drafts.",
        });
      } else {
        toast.success(`Priority applied to ${orderIds.length} draft${orderIds.length !== 1 ? "s" : ""}`);
      }
    } catch (error) {
      if (run !== priorityRun.current) return;
      const message = error instanceof Error ? error.message : "Couldn't apply courier priority";
      toast.error("Couldn't apply courier priority", { description: message });
      // Re-price to restore a coherent row state after a failed request.
      const results = await ordersApi.draftRates(orderIds, pickupChoice).catch(() => []);
      if (run !== priorityRun.current) return;
      if (results.length === 0) {
        const oldById = new Map(beforeSelection.map((row) => [row.order.id, row]));
        setRows((current) => current.map((row) => oldById.get(row.order.id) ?? row));
        return;
      }
      const byId = new Map(results.map((result) => [result.orderId, result]));
      setRows((prev) => prev.map((row) => {
        const result = byId.get(row.order.id);
        if (!result || !idSet.has(row.order.id)) return row;
        const couriers = [...result.couriers].sort((a, b) => a.rate.totalCharge - b.rate.totalCharge);
        return couriers.length
          ? { ...row, status: "ready" as const, couriers, selectedCourierId: couriers[0].courierId, pickupSource: result.pickupSource, priority: undefined }
          : { ...row, status: "blocked" as const, couriers: [], note: result.error ?? "No courier is serviceable on this route", pickupSource: result.pickupSource, priority: undefined };
      }));
    }
  }

  const chosenFor = (r: RowState) => r.couriers.find((c) => c.courierId === r.selectedCourierId);

  const readyRows = useMemo(
    () => rows.filter((r) => r.status === "ready" && r.selectedCourierId),
    [rows],
  );
  const blockedRows = useMemo(() => rows.filter((r) => r.status === "blocked"), [rows]);
  // Drafts with no pickup of their own — the bulk wizard didn't record one until
  // recently, so an older CSV batch is typically all of them.
  const borrowingPickup = useMemo(
    () => rows.filter((r) => r.pickupSource !== "order"),
    [rows],
  );
  const stillPricing = rows.some((r) => r.status === "loading");
  const totalShipping = useMemo(
    () => readyRows.reduce((sum, r) => sum + (chosenFor(r)?.rate.totalCharge ?? 0), 0),
    [readyRows],
  );

  // Couriers every bookable draft can use, with what the whole batch would cost
  // on each — so "one courier for all" is a single click with the price visible
  // before committing. A courier only some rows can take isn't offered here;
  // those rows are still free to keep their own pick.
  const courierForAllOptions = useMemo(() => {
    if (readyRows.length === 0) return [];
    const [first, ...rest] = readyRows;
    return first.couriers
      .map((c) => {
        let total = c.rate.totalCharge;
        for (const r of rest) {
          const match = r.couriers.find((x) => x.courierId === c.courierId);
          if (!match) return null;
          total += match.rate.totalCharge;
        }
        return { courier: c, total };
      })
      .filter((o): o is { courier: AvailableCourier; total: number } => o !== null)
      .sort((a, b) => a.total - b.total);
  }, [readyRows]);

  // The courier every ready row is already on, if they agree — that's what the
  // "for all" control should show as its current value.
  const commonCourierId = useMemo(() => {
    const ids = new Set(readyRows.map((r) => r.selectedCourierId));
    return ids.size === 1 ? [...ids][0] : undefined;
  }, [readyRows]);

  /** Rows are priced cheapest-first, so index 0 is each order's own best rate. */
  function cheapestCourierId(r: RowState) {
    return r.couriers[0]?.courierId;
  }

  // Anything the seller has overridden away from the defaults — drives whether
  // the reset is worth showing.
  const isCustomised =
    Boolean(pickupForAllId) ||
    readyRows.some((r) => r.selectedCourierId !== cheapestCourierId(r));

  function applyCourierToAll(courierId?: string) {
    setRows((prev) =>
      prev.map((r) => {
        if (r.status !== "ready") return r;
        // Cleared → each order goes back to its own cheapest, which is the
        // default the page loads with.
        if (!courierId) return { ...r, selectedCourierId: cheapestCourierId(r), priority: undefined };
        return r.couriers.some((c) => c.courierId === courierId)
          ? { ...r, selectedCourierId: courierId, priority: undefined }
          : r;
      }),
    );
  }

  /**
   * Back to how the page loaded: every order on its own cheapest courier,
   * shipping from its own pickup address.
   *
   * Clearing the pickup re-prices (the origin moves), and that rebuild already
   * defaults every row to cheapest — resetting couriers here as well covers the
   * case where only the couriers were touched.
   */
  function resetAll() {
    setPickupForAllId(undefined);
    applyCourierToAll(undefined);
  }

  async function handleShip() {
    const items: ShipDraftItem[] = [];
    for (const r of readyRows) {
      const c = chosenFor(r);
      if (!c) continue;
      items.push({
        orderId: r.order.id,
        courierId: c.courierId,
        chargeableWeight: c.chargeableWeight,
        rate: {
          forward: c.rate.forward,
          rto: c.rate.rto,
          codCharges: c.rate.codCharges,
          otherCharges: c.rate.otherCharges,
          freightCharge: c.rate.freightCharge,
          totalCharge: c.rate.totalCharge,
          zone: c.zone.code,
        },
      });
    }
    if (items.length === 0) return;

    try {
      // Same pickup choice the quotes were built from, so nothing books from
      // an address the seller never saw priced.
      const result = await shipDrafts.mutateAsync({ items, pickup: pickupChoice });
      // Booked orders leave Drafts; anything that failed is still a draft, so
      // keep those rows on screen with the courier's reason attached.
      const failed = new Map(
        result.results.filter((r) => !r.success).map((r) => [r.orderId, r.error]),
      );
      if (failed.size === 0) {
        // Booking sets the order to `booked` — land the seller on that tab so
        // they see what they just created, not the drafts they've emptied.
        navigate(returnTo);
        return;
      }
      setRows((prev) =>
        prev
          .filter((r) => r.status !== "ready" || failed.has(r.order.id))
          .map((r) =>
            failed.has(r.order.id)
              ? { ...r, status: "blocked" as const, note: failed.get(r.order.id) ?? "Booking failed" }
              : r,
          ),
      );
    } catch {
      // toast handled in the hook
    }
  }

  const columns: ResponsiveColumnsType<RowState> = [
    {
      title: "Order",
      key: "order",
      width: 170,
      mobileTitle: true,
      render: (_: unknown, r: RowState) => (
        <div className="min-w-0">
          <div className="text-xs font-semibold text-foreground truncate">{r.order.orderId}</div>
          <div className="text-[11px] text-muted truncate">
            {r.order.deliveryAddress?.contactName || "—"}
          </div>
        </div>
      ),
    },
    {
      title: "Destination",
      key: "route",
      width: 200,
      render: (_: unknown, r: RowState) => (
        <div className="text-[11px] leading-relaxed">
          <div className="text-foreground truncate">
            <MapPin size={11} className="inline -mt-0.5 mr-1 text-tertiary" />
            {r.order.deliveryAddress?.city || "—"}, {r.order.deliveryAddress?.state || "—"}
            {r.order.deliveryAddress?.pincode ? ` · ${r.order.deliveryAddress.pincode}` : ""}
          </div>
          <div className="text-muted">
            {(r.order.paymentType || "").toUpperCase()} · {formatCurrency(r.order.orderAmount ?? 0)}
          </div>
        </div>
      ),
    },
    {
      title: "Weight",
      key: "weight",
      width: 90,
      render: (_: unknown, r: RowState) => {
        const chosen = chosenFor(r);
        return (
          <span className="text-[11px] tabular-nums text-muted">
            <Package size={11} className="inline -mt-0.5 mr-1 text-tertiary" />
            {((chosen?.chargeableWeight ?? r.order.weight ?? 0) / 1000).toFixed(2)} kg
          </span>
        );
      },
    },
    {
      title: "Courier",
      key: "courier",
      width: 300,
      render: (_: unknown, r: RowState) => {
        if (r.status === "loading") {
          return (
            <span className="text-[11px] text-muted">
              <Loader2 size={12} className="inline animate-spin mr-1.5" />
              Finding couriers…
            </span>
          );
        }
        if (r.status === "blocked") {
          return (
            <div className="flex items-start gap-1.5 text-[11px] text-amber-600 leading-snug">
              <AlertTriangle size={12} className="shrink-0 mt-0.5" />
              <span>{r.note}</span>
            </div>
          );
        }
        return (
          <Select
            size="small"
            value={r.selectedCourierId}
            onChange={(v) => v === PRIORITY_SELECT_VALUE ? void applyPriority([r.order.id]) : setCourier(r.order.id, v)}
            className="w-full"
            popupMatchSelectWidth={300}
            // Closed control shows the courier only — its price already has a
            // column of its own, and printing it twice on one row reads as two
            // different numbers at a glance.
            labelRender={({ value }) => {
              const c = r.couriers.find((x) => x.courierId === value);
              return c ? (
                <span className="flex items-center gap-2">
                  <CourierMark size="xs" plain name={c.name} logo={c.logo} />
                  <span className="truncate">{c.name}</span>
                  {r.priority && <Tag color="blue" className="m-0">P{r.priority}</Tag>}
                </span>
              ) : null;
            }}
            options={[
              {
                value: PRIORITY_SELECT_VALUE,
                label: <span className="font-semibold text-primary">Auto-select by my priority</span>,
              },
              ...r.couriers.map((c) => ({
              value: c.courierId,
              label: (
                <span className="flex items-center gap-2">
                  <CourierMark size="xs" plain name={c.name} logo={c.logo} />
                  <span className="truncate">{c.name}</span>
                  <span className="ml-auto shrink-0 tabular-nums text-muted">
                    {formatCurrency(c.rate.totalCharge)}
                  </span>
                </span>
              ),
              })),
            ]}
          />
        );
      },
    },
    {
      title: "Shipping",
      key: "shipping",
      width: 100,
      align: "right" as const,
      render: (_: unknown, r: RowState) => {
        const c = chosenFor(r);
        return c ? (
          <span className="text-xs font-semibold tabular-nums text-primary">
            {formatCurrency(c.rate.totalCharge)}
          </span>
        ) : (
          <span className="text-xs text-muted">—</span>
        );
      },
    },
    {
      title: "Status",
      key: "status",
      width: 120,
      render: (_: unknown, r: RowState) =>
        r.status === "ready" ? (
          <Tag color="green">Ready to book</Tag>
        ) : r.status === "loading" ? (
          <Tag color="processing">Pricing…</Tag>
        ) : (
          <Tag color="orange">Can't ship</Tag>
        ),
    },
  ];

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
      <button
        onClick={() => navigate(returnTo)}
        className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-foreground transition-colors"
      >
        <ArrowLeft size={14} /> Back to drafts
      </button>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-foreground">
            Book &amp; Ship {selectedDrafts.length} draft{selectedDrafts.length !== 1 ? "s" : ""}
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Each draft is priced across your serviceable couriers and defaults to the cheapest.
            Change any of them, then book — your wallet is charged per order as it books.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {readyRows.length > 0 && (
            <div className="text-right">
              <div className="text-[11px] text-muted">Total shipping</div>
              <div className="text-sm font-bold tabular-nums text-foreground inline-flex items-center">
                <IndianRupee size={13} className="mr-0.5" />
                {totalShipping.toFixed(2)}
              </div>
            </div>
          )}
          <Tooltip
            title={
              stillPricing
                ? "Still fetching courier prices"
                : readyRows.length === 0
                  ? "None of these drafts can be booked yet"
                  : `Books ${readyRows.length} order${readyRows.length !== 1 ? "s" : ""} for ${formatCurrency(totalShipping)}`
            }
          >
            <button
              onClick={handleShip}
              disabled={readyRows.length === 0 || stillPricing || shipDrafts.isPending}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-primary text-white hover:bg-primary/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {shipDrafts.isPending ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Truck size={14} />
              )}
              {shipDrafts.isPending
                ? `Booking ${readyRows.length}…`
                : `Book & Ship ${readyRows.length || ""}`}
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Set the whole batch in one place: one warehouse and one courier for
          every order, instead of touching each row. */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-3.5 py-3 rounded-xl bg-surface-muted/60 border border-border-light">
        <div className="flex items-center gap-2 min-w-0">
          <Warehouse size={14} className="text-primary shrink-0" />
          <span className="text-xs font-semibold text-foreground shrink-0">Pickup for all</span>
          <Select
            size="small"
            className="min-w-[240px]"
            value={pickupForAllId}
            onChange={setPickupForAllId}
            allowClear
            disabled={activePickups.length === 0 || shipDrafts.isPending}
            placeholder={
              activePickups.length === 0
                ? "No saved pickup addresses"
                : "Each order's own pickup"
            }
            options={activePickups.map((p) => ({
              value: p.id,
              label: `${p.nickname} · ${p.city} ${p.pincode}`,
            }))}
          />
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <Truck size={14} className="text-primary shrink-0" />
          <span className="text-xs font-semibold text-foreground shrink-0">Courier for all</span>
          <Tooltip
            title={
              courierForAllOptions.length === 0 && !stillPricing
                ? "No single courier can carry every order — pick per row below"
                : ""
            }
          >
            <Select
              size="small"
              className="min-w-[260px]"
              value={readyRows.length > 0 && readyRows.every((row) => Boolean(row.priority)) ? PRIORITY_SELECT_VALUE : commonCourierId}
              onChange={(value) => value === PRIORITY_SELECT_VALUE ? void applyPriority(readyRows.map((row) => row.order.id)) : applyCourierToAll(value)}
              allowClear
              disabled={readyRows.length === 0 || shipDrafts.isPending}
              placeholder={stillPricing ? "Pricing…" : "Cheapest for each order"}
              options={[
                {
                  value: PRIORITY_SELECT_VALUE,
                  label: <span className="font-semibold text-primary">Auto-select by my priority</span>,
                },
                ...courierForAllOptions.map(({ courier, total }) => ({
                value: courier.courierId,
                label: (
                  <span className="flex items-center gap-1.5">
                    <CourierMark size="xs" plain name={courier.name} logo={courier.logo} />
                    <span className="truncate">{courier.name}</span>
                    <span className="ml-auto shrink-0 tabular-nums text-muted">
                      {formatCurrency(total)} total
                    </span>
                  </span>
                ),
                })),
              ]}
            />
          </Tooltip>
        </div>

        {borrowingPickup.length > 0 && !pickupForAllId && (
          <span className="text-[11px] text-muted">
            {borrowingPickup.length} draft{borrowingPickup.length !== 1 ? "s have" : " has"} no
            pickup of {borrowingPickup.length !== 1 ? "their" : "its"} own — using your primary
            warehouse.
          </span>
        )}
        {activePickups.length === 0 && (
          <button
            onClick={() => navigate("/settings/pickup-addresses")}
            className="text-xs text-primary font-semibold hover:underline"
          >
            Add a pickup address
          </button>
        )}

        {isCustomised && !shipDrafts.isPending && (
          <Tooltip title="Back to each order's own pickup and cheapest courier">
            <button
              onClick={resetAll}
              className="ml-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold text-muted border border-border-light hover:text-foreground hover:bg-background transition-colors"
            >
              <RotateCcw size={12} />
              Reset
            </button>
          </Tooltip>
        )}
      </div>

      {shipDrafts.isPending && (
        <Alert
          type="info"
          showIcon
          message="Booking in progress — keep this tab open"
          description="Orders are booked one at a time so your wallet is debited cleanly. This can take a couple of minutes for a large batch."
        />
      )}

      {!stillPricing && blockedRows.length > 0 && (
        <Alert
          type="warning"
          showIcon
          message={`${blockedRows.length} draft${blockedRows.length !== 1 ? "s" : ""} can't be shipped`}
          description="They're listed below with the reason and will be skipped. Fix them from the draft (pickup address, delivery pincode, weight) and try again."
        />
      )}

      {selectedDrafts.length > BULK_SHIP_MAX && (
        <Alert
          type="warning"
          showIcon
          message={`Select at most ${BULK_SHIP_MAX} drafts at a time`}
          description="Booking is a live call to each courier, so larger batches risk timing out."
        />
      )}

      <ResponsiveTable<RowState>
        size="small"
        rowKey={(r) => r.order.id}
        dataSource={rows}
        columns={columns}
        pagination={rows.length > 25 ? { pageSize: 25, showSizeChanger: false } : false}
        rowClassName={(r: RowState) => (r.status === "blocked" ? "bg-amber-500/[0.06]" : "")}
        scroll={{ x: 900 }}
        locale={{ emptyText: "No drafts selected" }}
      />
    </motion.div>
  );
}

export default ShipDraftsPage;
