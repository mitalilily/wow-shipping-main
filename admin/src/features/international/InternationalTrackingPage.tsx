import { useEffect, useState, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useDebounce } from "@/hooks/useDebounce";
import { TrackingHistory } from "./TrackingHistory";
import { TrackingJourney } from "./TrackingJourney";
export default function InternationalTrackingPage() {
  const [params] = useSearchParams();
  const [awb, setAwb] = useState(params.get("awb") || "");
  const [trackedKey, setTrackedKey] = useState("");
  const debouncedAwb = useDebounce(awb.trim(), 700);
  const once = useRef("");
  const tracking = useMutation({
    mutationFn: async (value: string) => {
      const lookupKey = value;
      try {
        const order = (await api.get("/international/tracking/resolve", { params: { awb: value } })).data;
        const result = (await api.get(
          `/international/sellers/${order.sellerId}/workspace/international/tracking`,
          { params: { awb: value } },
        )).data;
        return { ...result, lookupKey };
      } catch (error: any) {
        if ((error?.status ?? error?.response?.status) !== 404) throw error;
        const result = (await api.get("/international/tracking/live", { params: { awb: value } })).data;
        return { ...result, lookupKey };
      }
    },
  });
  useEffect(() => {
    const value = params.get("awb");
    if (value) setAwb(value);
  }, [params]);
  useEffect(() => {
    if (/^[A-Za-z0-9_-]{8,100}$/.test(debouncedAwb) && once.current !== debouncedAwb) {
      once.current = debouncedAwb;
      setTrackedKey(debouncedAwb);
      tracking.mutate(debouncedAwb);
    }
  }, [debouncedAwb]);
  return (
    <div className="wow-international">
      <section className="wow-section">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const target = awb.trim();
            once.current = target;
            setTrackedKey(target);
            tracking.mutate(target);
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
            {tracking.isPending ? "Loading tracking…" : "Refresh tracking"}
          </button>
        </form>
      </section>
      {tracking.error && tracking.variables === awb.trim() && (
        <p role="alert" className="wow-notice">
          {(tracking.error as any)?.response?.data?.error ||
            tracking.error.message}
        </p>
      )}
      {tracking.data?.lookupKey === trackedKey && trackedKey === awb.trim() && (
        <div className="wow-tracking-result">
          <TrackingJourney awb={tracking.data.order.awb} status={tracking.data.order.status} carrier="International courier services" reference={tracking.data.order.reference} />
          {tracking.data.message && tracking.data.message !== "Live courier tracking" && <p>{tracking.data.message}</p>}
          <TrackingHistory events={tracking.data.events} />
        </div>
      )}
    </div>
  );
}
