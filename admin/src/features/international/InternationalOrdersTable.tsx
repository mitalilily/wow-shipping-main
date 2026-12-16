import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { BulkBooking } from "./BulkBooking";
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
  const [status, setStatus] = useState("all"),
    [search, setSearch] = useState(""),
    [page, setPage] = useState(1),
    [selection, setSelection] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [booking, setBooking] = useState(false),
    [tracking, setTracking] = useState<any>();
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
    admin
      ? `/international/bookings/${o.id}?sellerId=${o.user_id}`
      : `/international/orders/${o.id}`;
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
          <Link
            className="wow-secondary"
            to={
              admin
                ? "/international/bulk-upload"
                : "/international/orders/bulk-upload"
            }
          >
            Bulk upload
          </Link>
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
      <nav className="wow-order-navigation" aria-label="Shipping tools">
        <Link to={admin ? "/order-tracking" : "/tools/order-tracking"}>
          Domestic tracking
        </Link>
        <Link
          to={
            admin ? "/international/tracking" : "/tools/international-tracking"
          }
        >
          International tracking
        </Link>
        <Link
          to={
            admin ? "/rate-calculator" : "/tools/international-rate-calculator"
          }
        >
          Rate calculator
        </Link>
        {admin && <Link to="/international">Seller KYC & documents</Link>}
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
        </div>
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
          <div className="wow-table-scroll">
            <table className="wow-table wow-orders-table">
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
                  <th>Recipient / destination</th>
                  <th>Package</th>
                  <th>Courier / AWB</th>
                  <th>Status / payment</th>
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
                      <Link to={open(o)}>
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
                      <small>
                        {o.data?.city} · {o.data?.country}
                      </small>
                      <small>{o.data?.postalCode}</small>
                    </td>
                    <td>
                      {o.data?.weight || "—"} kg
                      <small>{o.data?.packages?.length || 1} package(s)</small>
                      <small>{o.data?.products?.length || 0} product(s)</small>
                    </td>
                    <td>
                      {o.courierName ||
                        o.courier_name ||
                        (o.awb ? "Courier service" : "Awaiting selection")}
                      <small>
                        {o.awb ? (
                          <button
                            className="wow-text-button"
                            disabled={busy}
                            onClick={() => track(o)}
                          >
                            {o.awb}
                          </button>
                        ) : (
                          "Not booked"
                        )}
                      </small>
                    </td>
                    <td>
                      <span className="wow-status">
                        {o.status.replaceAll("_", " ")}
                      </span>
                      <small>
                        Prepaid
                        {o.shippingPrice != null
                          ? ` · INR ${Number(o.shippingPrice).toFixed(2)}`
                          : ""}
                      </small>
                    </td>
                    <td>
                      <Link className="wow-secondary" to={open(o)}>
                        {["draft", "ready"].includes(o.status)
                          ? "Edit / Book"
                          : "View shipment"}
                      </Link>
                      {o.awb && (
                        <button
                          className="wow-text-button"
                          onClick={() => track(o)}
                        >
                          Track shipment
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filtered.length && (
              <div className="wow-empty">No orders match these filters.</div>
            )}
          </div>
        )}
        <div className="wow-row">
          <span>
            {filtered.length} shipment(s) · Page {page} of{" "}
            {Math.max(1, Math.ceil(filtered.length / 20))}
          </span>
          <div className="wow-form-actions">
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
    </div>
  );
}
