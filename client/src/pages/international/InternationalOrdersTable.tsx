import { CourierMark } from "@/components/common/CourierMark";
import { lazy, Suspense, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Copy, MoreHorizontal } from "lucide-react";
import { BulkBooking } from "./BulkBooking";
const InternationalBulkUpload = lazy(() => import("./InternationalBulkUpload"));
const groups: any = {
  all: [],
  draft: ["draft", "ready"],
  booking_pending: ["booking_pending"],
  booked: ["booked"],
  in_transit: ["picked_up", "in_transit", "customs", "out_for_delivery"],
  delivered: ["delivered"],
  cancelled: ["cancelled"],
};
const names: any = {
  all: "All orders",
  draft: "Drafts / ready",
  booking_pending: "Confirmation pending",
  booked: "Booked",
  in_transit: "In transit",
  delivered: "Delivered",
  cancelled: "Cancelled",
};
export function InternationalOrdersTable({
  admin = false,
}: {
  admin?: boolean;
}) {
  const navigate = useNavigate();
  const [status, setStatus] = useState("all"),
    [search, setSearch] = useState(""),
    [page, setPage] = useState(1),
    [selection, setSelection] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [booking, setBooking] = useState(false),
    [tracking, setTracking] = useState<any>();
  const [moreFilters, setMoreFilters] = useState(false);
  const [courierFilter, setCourierFilter] = useState("");
  const [countryFilter, setCountryFilter] = useState("");
  const [uploadOpen, setUploadOpen] = useState(() => new URLSearchParams(window.location.search).get("upload") === "1");
  const q = useQuery({
    queryKey: ["international-order-table", admin],
    queryFn: async () => {
      const r = (
        await api.get(admin ? "/international" : "/international/orders")
      ).data;
      return { rows: r.orders, sellers: r.sellers || [] };
    },
  });
  const rows = q.data?.rows || [];
  const courierOptions = Array.from(new Set<string>(rows.map((o: any) => String(o.courierName || o.data?.carrier || "")).filter(Boolean))).sort();
  const countryOptions = Array.from(new Set<string>(rows.map((o: any) => String(o.data?.country || "")).filter(Boolean))).sort();
  const owner = (o: any) =>
    q.data?.sellers.find((s: any) => s.id === o.user_id);
  const request = (
    o: any,
    path: string,
    method = "get",
    body?: any,
    config?: any,
  ) => {
    const url = admin
      ? `/international/sellers/${o.user_id}/workspace${path}`
      : path;
    return (api as any)[method](
      url,
      ...(method === "get" || method === "delete" ? [config] : [body, config]),
    );
  };
  const filtered = rows.filter(
    (o: any) =>
      (status === "all" || groups[status].includes(o.status)) &&
      (!courierFilter || String(o.courierName || o.data?.carrier || "").toLowerCase() === courierFilter.toLowerCase()) &&
      (!countryFilter || String(o.data?.country || "").toLowerCase() === countryFilter.toLowerCase()) &&
      `${o.reference} ${o.awb || ""} ${o.data?.orderId || ""} ${o.data?.name || ""} ${o.data?.country || ""} ${owner(o)?.seller_code || ""} ${owner(o)?.email || ""}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const visible = filtered.slice((page - 1) * 20, page * 20),
    selected = rows.filter((o: any) => selection.includes(o.id));
  const toggle = (id: string) =>
    setSelection((s) =>
      s.includes(id) ? s.filter((x) => x !== id) : [...s, id],
    );
  const error = (e: any) =>
    e?.response?.data?.error || e.message || "Action failed";
  const open = (o: any) =>
    admin ? `/international/bookings/${o.id}` : `/international/orders/${o.id}`;
  async function cloneOrder(order: any) {
    setBusy(true);
    setNotice("");
    try {
      const { data } = await request(order, `/international/orders/${order.id}/clone`, "post", {});
      await q.refetch();
      navigate(open(data));
    } catch (e) {
      setNotice(error(e));
    } finally {
      setBusy(false);
    }
  }
  async function deleteOrder(order: any) {
    if (!window.confirm(`Delete draft ${order.data?.orderId || order.reference}? This cannot be undone.`)) return;
    setBusy(true);
    setNotice("");
    try {
      await request(order, `/international/orders/${order.id}`, "delete");
      setSelection(values => values.filter(id => id !== order.id));
      await q.refetch();
      setNotice("Draft deleted.");
    } catch (e) {
      setNotice(error(e));
    } finally {
      setBusy(false);
    }
  }
  async function cancelOrder(order: any) {
    if (!window.confirm(`Cancel ${order.data?.orderId || order.reference}?`)) return;
    setBusy(true);
    setNotice("");
    try {
      if (order.status === "booking_pending") throw Error("Reconcile this pending booking before cancellation.");
      if (order.status === "cancelled") throw Error("This order is already cancelled.");
      if (order.awb) {
        if (order.carrier !== "shipmozo") throw Error("This courier does not expose a cancellation API in the connected integration. The shipment was not changed.");
        await request(order, `/international/shipmozo/orders/${order.id}/cancel`, "post", {});
      } else {
        await request(order, `/international/orders/${order.id}/cancel`, "post", {});
      }
      setNotice("Order cancelled.");
      await q.refetch();
    } catch (e) {
      setNotice(error(e));
    } finally {
      setBusy(false);
    }
  }
  async function download(kind: string) {
    setBusy(true);
    setNotice("");
    const files: Record<string, Uint8Array> = {},
      failures: string[] = [];
    try {
      const { zipSync, strToU8 } = await import("fflate");
      for (const o of selected) {
        try {
          const r = await request(
            o,
            `/international/orders/${o.id}/documents/${kind}`,
            "get",
            undefined,
            { responseType: "arraybuffer" },
          );
          files[`${o.awb || o.id}-${kind}.pdf`] = new Uint8Array(r.data);
        } catch (e) {
          failures.push(`${o.reference}: ${error(e)}`);
        }
      }
      if (failures.length)
        files["download-errors.txt"] = strToU8(failures.join("\n"));
      if (!Object.keys(files).length) throw Error("No documents available");
      const bytes = zipSync(files, { level: 0 });
      const url = URL.createObjectURL(
        new Blob([bytes as BlobPart], { type: "application/zip" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `WOW-international-${kind}s.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(
        `${Object.keys(files).filter((x) => x.endsWith(".pdf")).length} documents downloaded.${failures.length ? " Some documents were unavailable; see download-errors.txt in the ZIP." : ""}`,
      );
    } catch (e) {
      setNotice(error(e));
    } finally {
      setBusy(false);
    }
  }
  async function bulk(action: string) {
    if (
      !window.confirm(
        `${action === "delete" ? "Permanently delete eligible unbooked drafts" : "Cancel eligible orders with the courier"} for ${selected.length} selected order(s)? Booked records are never deleted.`,
      )
    )
      return;
    setBusy(true);
    const results: string[] = [];
    for (const o of selected) {
      try {
        if (action === "delete")
          await request(o, `/international/orders/${o.id}`, "delete");
        else if (o.status === "booking_pending")
          throw Error("Reconcile this pending booking before cancellation.");
        else if (o.status === "cancelled")
          throw Error("This order is already cancelled.");
        else if (o.awb) {
          if (o.carrier !== "shipmozo")
            throw Error(
              "Courier cancellation API is unavailable; contact support.",
            );
          await request(
            o,
            `/international/shipmozo/orders/${o.id}/cancel`,
            "post",
            {},
          );
        } else
          await request(o, `/international/orders/${o.id}/cancel`, "post", {});
        results.push(
          `${o.data?.orderId || o.reference}: ${action === "delete" ? "deleted" : "cancelled"}`,
        );
      } catch (e) {
        results.push(`${o.data?.orderId || o.reference}: ${error(e)}`);
      }
    }
    setNotice(results.join("\n"));
    setSelection([]);
    setBusy(false);
    q.refetch();
  }
  async function track(o: any) {
    setBusy(true);
    try {
      const r = await request(o, "/international/tracking", "get", undefined, {
        params: { awb: o.awb },
      });
      setTracking(r.data);
    } catch (e) {
      setNotice(error(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="wow-international">
      <div className="wow-row">
        <div>
          <h1>International Orders</h1>
          <p className="wow-description">
            Manage drafts, shipments, tracking and documents.
          </p>
        </div>
        <div className="wow-form-actions">
          <button className="wow-secondary" type="button" onClick={() => setUploadOpen(true)}>
            Bulk upload
          </button>
          <Link
            className="wow-primary"
            to={
              admin
                ? "/international/bookings/create"
                : "/international/orders/create"
            }
          >
            Create shipment
          </Link>
        </div>
      </div>
      <nav className="wow-tabs" aria-label="Order type">
        <Link to={admin ? "/orders?type=B2C" : "/orders?type=B2C"}>B2C</Link>
        <Link to="/orders?type=B2B">B2B</Link>
        <Link
          aria-current="page"
          to={admin ? "/orders/international" : "/international/orders"}
        >
          International
        </Link>
      </nav>
      <section className="wow-section">
        <div
          className="wow-status-tabs"
          role="group"
          aria-label="Shipment status"
        >
          {Object.keys(groups).map((s) => (
            <button
              type="button"
              key={s}
              aria-pressed={s === status}
              onClick={() => {
                setStatus(s);
                setPage(1);
              }}
            >
              {names[s]}{" "}
              <b>
                {
                  rows.filter(
                    (o: any) => s === "all" || groups[s].includes(o.status),
                  ).length
                }
              </b>
            </button>
          ))}
        </div>
        <div className="wow-order-metrics" aria-label="International order summary">
          {[
            ["Total", rows.length],
            ["Drafts", rows.filter((o: any) => groups.draft.includes(o.status)).length],
            ["Booking pending", rows.filter((o: any) => o.status === "booking_pending").length],
            ["In transit", rows.filter((o: any) => groups.in_transit.includes(o.status)).length],
            ["Delivered", rows.filter((o: any) => o.status === "delivered").length],
            ["Cancelled", rows.filter((o: any) => o.status === "cancelled").length],
          ].map(([label, value]) => <div key={String(label)}><strong>{value}</strong><span>{label}</span></div>)}
        </div>
        <div className="wow-order-toolbar">
          <label className="wow-field">
            <span>
              Search orders, AWB, recipient{admin ? " or seller" : ""}
            </span>
            <input
              value={search}
              placeholder="Search shipments…"
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <button
            className="wow-secondary"
            disabled={busy || q.isFetching}
            onClick={() => q.refetch()}
          >
            Refresh
          </button>
          <button type="button" className="wow-secondary" aria-expanded={moreFilters} onClick={() => setMoreFilters(value => !value)}>
            {moreFilters ? "Hide filters" : "More filters"}
          </button>
        </div>
        {moreFilters && <div className="wow-compact-filters" aria-label="More international order filters">
          <label className="wow-field"><span>Courier</span><select value={courierFilter} onChange={event => { setCourierFilter(event.target.value); setPage(1); }}><option value="">All couriers</option>{courierOptions.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
          <label className="wow-field"><span>Destination country</span><select value={countryFilter} onChange={event => { setCountryFilter(event.target.value); setPage(1); }}><option value="">All countries</option>{countryOptions.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        </div>}
        {selection.length > 0 && (
          <div className="wow-bulk-toolbar">
            <strong>{selection.length} selected</strong>
            <small>Book up to 20 · Download up to 50 per batch</small>
            <button
              disabled={busy || selection.length > 20}
              onClick={() => setBooking(true)}
            >
              Book selected
            </button>
            <button
              disabled={busy || selection.length > 50}
              onClick={() => download("label")}
            >
              Download labels
            </button>
            <button
              disabled={busy || selection.length > 50}
              onClick={() => download("invoice")}
            >
              Download invoices
            </button>
            <button disabled={busy} onClick={() => bulk("cancel")}>
              Cancel selected
            </button>
            <button
              className="wow-danger"
              disabled={busy}
              onClick={() => bulk("delete")}
            >
              Delete drafts
            </button>
            <button onClick={() => setSelection([])}>Clear</button>
          </div>
        )}
        {notice && (
          <div
            role="status"
            className="wow-notice"
            style={{ whiteSpace: "pre-line" }}
          >
            {notice}
          </div>
        )}
        {q.error && (
          <p role="alert">Unable to load shipments. Refresh to retry.</p>
        )}
        {q.isLoading ? (
          <p role="status">Loading shipments…</p>
        ) : (
          <><p className="wow-horizontal-hint">Scroll the table sideways to view courier, AWB, price and actions.</p><div className="wow-table-scroll" role="region" aria-label="International orders table" tabIndex={0}>
            <table className="wow-table wow-orders-table">
              <colgroup>
                <col style={{ width: 44 }} />
                <col style={{ width: 220 }} />
                {admin && <col style={{ width: 155 }} />}
                <col style={{ width: 165 }} />
                <col style={{ width: 135 }} />
                <col style={{ width: 175 }} />
                <col style={{ width: 150 }} />
                <col style={{ width: 125 }} />
                <col style={{ width: 135 }} />
                <col style={{ width: 176 }} />
              </colgroup>
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select all orders on this page"
                      checked={
                        visible.length > 0 &&
                        visible.every((o: any) => selection.includes(o.id))
                      }
                      onChange={(e) =>
                        setSelection((s) =>
                          e.target.checked
                            ? [
                                ...new Set([
                                  ...s,
                                  ...visible.map((o: any) => o.id),
                                ]),
                              ]
                            : s.filter(
                                (x) => !visible.some((o: any) => o.id === x),
                              ),
                        )
                      }
                    />
                  </th>
                  <th>Order details</th>
                  {admin && <th>Seller</th>}
                  <th>Recipient / phone</th>
                  <th>Status</th>
                  <th>Destination / package</th>
                  <th>Courier</th>
                  <th>AWB</th>
                  <th>Shipping price</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((o: any) => (
                  <tr key={o.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${o.reference}`}
                        checked={selection.includes(o.id)}
                        onChange={() => toggle(o.id)}
                      />
                    </td>
                    <td>
                      <Link to={open(o)} title={o.data?.orderId || o.reference}>
                        {o.data?.orderId || o.reference.slice(0, 18)}
                      </Link>
                      <small title={o.reference}>{o.reference}</small>
                      <small>
                        {new Date(o.createdAt).toLocaleDateString()}
                      </small>
                    </td>
                    {admin && (
                      <td>
                        {owner(o)?.seller_code || "Seller"}
                        <small>{owner(o)?.name || owner(o)?.email}</small>
                        <Link to={`/international?sellerId=${o.user_id}`}>
                          KYC & documents
                        </Link>
                      </td>
                    )}
                    <td>
                      {o.data?.name || "—"}
                      <small>{o.data?.phone || "—"}</small>
                    </td>
                    <td>
                      <span className="wow-status">{o.status.replaceAll("_", " ")}</span>
                      <small>Prepaid</small>
                    </td>
                    <td>
                      {[o.data?.city, o.data?.country, o.data?.postalCode].filter(Boolean).join(" · ") || "—"}
                      <small>{o.data?.weight || "—"} kg · {o.data?.packages?.length || 1} package(s)</small>
                    </td>
                    <td>
                      <span className="inline-flex items-center gap-2">
                        {(o.courierName || o.courier_name) && <CourierMark size="sm" name={o.courierName || o.courier_name} logo={o.courierLogo} />}
                        {o.courierName || o.courier_name || (o.awb ? "Courier service" : "Awaiting selection")}
                      </span>
                    </td>
                    <td>
                      {o.awb ? <span className="wow-awb-cell"><button className="wow-text-button" disabled={busy} onClick={() => track(o)} title="View tracking">{o.awb}</button><button className="wow-order-icon" type="button" aria-label={`Copy AWB ${o.awb}`} title="Copy AWB" onClick={() => void navigator.clipboard.writeText(String(o.awb))}><Copy size={14} /></button></span> : "—"}
                    </td>
                    <td>
                      {o.shippingPrice != null ? new Intl.NumberFormat("en-IN", {style:"currency",currency:"INR"}).format(Number(o.shippingPrice)) : "—"}
                    </td>
                    <td>
                      <div className="wow-order-actions">
                        <Link className="wow-secondary wow-order-primary" to={open(o)}>
                          {["draft", "ready"].includes(o.status) ? "Ship now" : "View shipment"}
                        </Link>
                        <button className="wow-order-icon" type="button" aria-label={`Clone ${o.data?.orderId || o.reference}`} title="Clone shipment" disabled={busy} onClick={() => void cloneOrder(o)}><Copy size={15} /></button>
                        <details className="wow-row-action-menu">
                          <summary aria-label={`More actions for ${o.data?.orderId || o.reference}`} title="More actions"><MoreHorizontal size={16} /></summary>
                          <div role="menu">
                            <button type="button" role="menuitem" disabled={busy || o.status === "cancelled" || o.status === "booking_pending" || (!!o.awb && o.carrier !== "shipmozo")} title={o.awb && o.carrier !== "shipmozo" ? "Cancellation API is not available for this courier" : undefined} onClick={() => void cancelOrder(o)}>Cancel order</button>
                            <button type="button" role="menuitem" className="danger" disabled={busy || !!o.awb || !["draft", "ready", "cancelled"].includes(o.status)} onClick={() => void deleteOrder(o)}>Delete draft</button>
                          </div>
                        </details>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filtered.length && (
              <div className="wow-empty">No orders match these filters.</div>
            )}
          </div></>
        )}
        <div className="wow-order-pagination">
          <span>
            {filtered.length} shipment(s) · Page {page} of{" "}
            {Math.max(1, Math.ceil(filtered.length / 20))}
          </span>
          <div className="wow-order-pagination-buttons">
            <button
              className="wow-secondary"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </button>
            <button
              className="wow-secondary"
              disabled={page * 20 >= filtered.length}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        </div>
      </section>
      {tracking && (
        <section className="wow-section">
          <div className="wow-row">
            <h2>Tracking · {tracking.order.awb}</h2>
            <button
              className="wow-secondary"
              onClick={() => setTracking(undefined)}
            >
              Close tracking
            </button>
          </div>
          <p>{tracking.message}</p>
          <ol className="wow-tracking-timeline">
            {tracking.events?.map((e: any, i: number) => (
              <li key={i}>
                <strong>{e.title || e.status}</strong>
                <p>{e.description}</p>
                <time>{e.occurred_at}</time>
              </li>
            ))}
          </ol>
          {!tracking.events?.length && (
            <p>No courier scans are available yet.</p>
          )}
        </section>
      )}
      {booking && (
        <BulkBooking
          orders={selected}
          request={request}
          onClose={() => {
            setBooking(false);
            setSelection([]);
            q.refetch();
          }}
        />
      )}
      {uploadOpen && <div className="wow-modal-backdrop" onClick={() => setUploadOpen(false)}><section className="wow-bulk-dialog wow-upload-dialog" role="dialog" aria-modal="true" aria-label="Bulk upload international orders" onClick={event => event.stopPropagation()}><div className="wow-row"><h2>Bulk international upload</h2><button className="wow-secondary" type="button" onClick={() => setUploadOpen(false)}>Close</button></div><Suspense fallback={<p role="status">Loading upload form...</p>}><InternationalBulkUpload embedded /></Suspense></section></div>}
    </div>
  );
}
