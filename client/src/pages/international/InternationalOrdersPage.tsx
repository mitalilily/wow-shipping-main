import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { CarrierLogo, errorMessage, Notice, ShippingTabs } from "./common";
export function InternationalOrdersPage() {
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["international-orders"],
    queryFn: async () => (await api.get("/international/orders")).data.orders,
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api.post(`/international/orders/${id}/cancel`),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ["international-orders"] }),
  });
  const filtered =
    query.data?.filter(
      (o: any) =>
        (status === "all" ||
          (status === "in_transit"
            ? [
                "picked_up",
                "in_transit",
                "customs",
                "out_for_delivery",
              ].includes(o.status)
            : o.status === status)) &&
        `${o.reference} ${o.awb || ""} ${o.data.name || ""} ${o.data.orderId || ""}`
          .toLowerCase()
          .includes(search.toLowerCase()),
    ) || [];
  return (
    <div className="wow-international">
      <div className="wow-row">
        <h1>Orders</h1>
        <Link className="wow-primary" to="/international/orders/create">
          Add Order
        </Link>
      </div>
      <ShippingTabs international orders />
      <div className="wow-form-actions"><Link className="wow-secondary" to="/international/orders/bulk-upload">Bulk upload international orders</Link></div>
      <div className="wow-section">
        <div className="wow-tabs">
          {[
            "all",
            "draft",
            "ready",
            "booked",
            "in_transit",
            "delivered",
            "cancelled",
          ].map((s) => (
            <button
              type="button"
              aria-current={status === s ? "page" : undefined}
              key={s}
              onClick={() => setStatus(s)}
            >
              {s === "all"
                ? "All Orders"
                : s === "ready"
                  ? "Ready to Ship"
                  : s
                      .replace(/_/g, " ")
                      .replace(/^./, (c: string) => c.toUpperCase())}{" "}
              <small>
                {query.data?.filter(
                  (o: any) =>
                    s === "all" ||
                    (s === "in_transit"
                      ? [
                          "picked_up",
                          "in_transit",
                          "customs",
                          "out_for_delivery",
                        ].includes(o.status)
                      : o.status === s),
                ).length || 0}
              </small>
            </button>
          ))}
        </div>
        <div className="wow-row">
          <input
            className="wow-search"
            aria-label="Search international orders"
            placeholder="Search Order ID, AWB or buyer name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button
            className="wow-secondary"
            type="button"
            onClick={() => query.refetch()}
          >
            Refresh
          </button>
        </div>
        {query.isLoading ? (
          <p role="status">Loading orders…</p>
        ) : query.error ? (
          <Notice error>{errorMessage(query.error)}</Notice>
        ) : (
          <div className="wow-table-scroll">
            <table className="wow-table">
              <thead>
                <tr>
                  <th>Order Details</th>
                  <th>Customer Details</th>
                  <th>Package Details</th>
                  <th>Courier</th>
                  <th>Payment</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((o: any) => (
                  <tr key={o.id}>
                    <td>
                      <Link to={`/international/orders/${o.id}`}>
                        {o.data.orderId || o.reference.slice(0, 18)}
                      </Link>
                      <small>
                        {new Date(o.createdAt).toLocaleDateString()}
                      </small>
                    </td>
                    <td>
                      {o.data.name || "—"}
                      <small>
                        {o.data.city} {o.data.country}
                      </small>
                    </td>
                    <td>
                      {o.data.weight || "—"} kg
                      <small>{o.data.products?.length || 0} product(s)</small>
                    </td>
                    <td>
                      <CarrierLogo
                        carrier={o.carrier}
                        name={o.courierName}
                        logo={o.courierLogo}
                      />
                    </td>
                    <td>
                      Prepaid
                      {o.shippingPrice != null && (
                        <small>
                          Shipping: INR {o.shippingPrice.toFixed(2)} -{" "}
                          {o.billingStatus}
                        </small>
                      )}
                      <small>
                        {o.data.preferences?.currency}{" "}
                        {o.data.products
                          ?.reduce(
                            (t: number, p: any) =>
                              t +
                              (Number(p.price) || 0) *
                                (Number(p.quantity) || 0),
                            0,
                          )
                          .toFixed(2)}
                      </small>
                    </td>
                    <td>
                      <span className="wow-status">{o.status}</span>
                      {o.awb && (
                        <small>
                          <Link
                            to={`/tools/international-tracking?awb=${o.awb}`}
                          >
                            {o.awb}
                          </Link>
                        </small>
                      )}
                    </td>
                    <td>
                      <Link to={`/international/orders/${o.id}`}>
                        {o.booking ? "View Shipment" : "View / Edit"}
                      </Link>
                      {["draft", "ready"].includes(o.status) && (
                        <details>
                          <summary>More</summary>
                          <button
                            type="button"
                            disabled={cancel.isPending}
                            onClick={() => cancel.mutate(o.id)}
                          >
                            Cancel unbooked order
                          </button>
                        </details>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filtered.length && (
              <div className="wow-empty">
                <h2>No orders found</h2>
                <p>Create an international order to get started.</p>
                <Link className="wow-primary" to="/international/orders/create">
                  Add Order
                </Link>
              </div>
            )}
          </div>
        )}
        {cancel.error && <Notice error>{errorMessage(cancel.error)}</Notice>}
      </div>
    </div>
  );
}
