import { useEffect, useState, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useDebounce } from "@/hooks/useDebounce";
export default function InternationalTrackingPage() {
  const [params] = useSearchParams();
  const [awb, setAwb] = useState(params.get("awb") || "");
  const [courier, setCourier] = useState("");
  const [trackedKey, setTrackedKey] = useState("");
  const debouncedAwb = useDebounce(awb.trim(), 700);
  const once = useRef("");
  const tracking = useMutation({
    mutationFn: async (value: { awb: string; courier: string }) => {
      const lookupKey = `${value.awb}|${value.courier}`;
      try {
        const order = (await api.get("/international/tracking/resolve", { params: { awb: value.awb } })).data;
        const result = (await api.get(
          `/international/sellers/${order.sellerId}/workspace/international/tracking`,
          { params: value },
        )).data;
        return { ...result, lookupKey };
      } catch (error: any) {
        if ((error?.status ?? error?.response?.status) !== 404) throw error;
        const result = (await api.get("/international/tracking/live", { params: value })).data;
        return { ...result, lookupKey };
      }
    },
  });
  useEffect(() => {
    const value = params.get("awb");
    if (value) setAwb(value);
  }, [params]);
  useEffect(() => {
    const key = `${debouncedAwb}|${courier}`;
    if (/^[A-Za-z0-9_-]{8,100}$/.test(debouncedAwb) && once.current !== key) {
      once.current = key;
      setTrackedKey(key);
      tracking.mutate({ awb: debouncedAwb, courier });
    }
  }, [debouncedAwb, courier]);
  return (
    <div className="wow-international">
      <section className="wow-section">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const target = awb.trim();
            const key = `${target}|${courier}`;
            once.current = key;
            setTrackedKey(key);
            tracking.mutate({ awb: target, courier });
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
          <label className="wow-field">
            <span>Courier (optional)</span>
            <select value={courier} onChange={(e) => setCourier(e.target.value)}>
              <option value="">Detect automatically</option>
              <option value="m5c">M5C</option>
              <option value="shipmozo">Shipmozo</option>
              <option value="skynet">SkyNet</option>
            </select>
          </label>
          <button className="wow-primary" disabled={tracking.isPending}>
            {tracking.isPending ? "Loading tracking…" : "Refresh tracking"}
          </button>
        </form>
      </section>
      {tracking.error && tracking.variables && `${tracking.variables.awb}|${tracking.variables.courier}` === `${awb.trim()}|${courier}` && (
        <p role="alert" className="wow-notice">
          {(tracking.error as any)?.response?.data?.error ||
            tracking.error.message}
        </p>
      )}
      {tracking.data?.lookupKey === trackedKey && trackedKey === `${awb.trim()}|${courier}` && (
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
