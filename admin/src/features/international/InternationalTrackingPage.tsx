import { useEffect, useState, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
export default function InternationalTrackingPage() {
  const [params] = useSearchParams();
  const [awb, setAwb] = useState(params.get("awb") || "");
  const once = useRef("");
  const tracking = useMutation({
    mutationFn: async (value: string) => {
      const order = (
        await api.get("/international/tracking/resolve", {
          params: { awb: value.trim() },
        })
      ).data;
      return (
        await api.get(
          `/international/sellers/${order.sellerId}/workspace/international/tracking`,
          { params: { awb: order.awb } },
        )
      ).data;
    },
  });
  useEffect(() => {
    const value = params.get("awb");
    if (value && once.current !== value) {
      once.current = value;
      tracking.mutate(value);
    }
  }, [params]);
  return (
    <div className="wow-international">
      <h1>Shipment tracking</h1>
      <nav className="wow-tabs">
        <Link to="/order-tracking">Domestic</Link>
        <Link aria-current="page" to="/international/tracking">
          International
        </Link>
        <Link to="/orders/international">International Orders</Link>
      </nav>
      <section className="wow-section">
        <h2>Track international shipment</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            tracking.mutate(awb);
          }}
          className="wow-order-toolbar"
        >
          <label className="wow-field">
            <span>AWB / tracking number</span>
            <input
              required
              value={awb}
              onChange={(e) => setAwb(e.target.value)}
            />
          </label>
          <button className="wow-primary" disabled={tracking.isPending}>
            {tracking.isPending ? "Loading tracking…" : "Track shipment"}
          </button>
        </form>
      </section>
      {tracking.error && (
        <p role="alert" className="wow-notice">
          {(tracking.error as any)?.response?.data?.error ||
            tracking.error.message}
        </p>
      )}
      {tracking.data && (
        <section className="wow-section">
          <h2>
            {tracking.data.order.awb} · {tracking.data.order.status}
          </h2>
          <p>{tracking.data.message}</p>
          <ol className="wow-tracking-timeline">
            {tracking.data.events?.map((e: any, i: number) => (
              <li key={i}>
                <strong>{e.title || e.status}</strong>
                <p>{e.description}</p>
                <time>{e.occurred_at}</time>
              </li>
            ))}
          </ol>
          {!tracking.data.events?.length && (
            <p>No courier scans available yet.</p>
          )}
        </section>
      )}
    </div>
  );
}
