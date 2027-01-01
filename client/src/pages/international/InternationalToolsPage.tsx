import { LiveInternationalCalculator } from "./LiveInternationalCalculator";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useDebounce } from "@/hooks/useDebounce";
import { TrackingHistory } from "./TrackingHistory";
import {
  CarrierLogo,
  errorMessage,
  Field,
  Notice,
  Section,
} from "./common";
export function InternationalRateCalculatorPage() { return <LiveInternationalCalculator />; }
export function InternationalTrackingPage() {
  const [params] = useSearchParams();
  const [awb, setAwb] = useState(params.get("awb") || "");
  const [trackedKey, setTrackedKey] = useState("");
  const debouncedAwb = useDebounce(awb.trim(), 700);
  const autoTracked = useRef("");
  const tracking = useMutation({
    mutationFn: async (target: string) => ({
      ...(await api.get("/international/tracking", { params: { awb: target } })).data,
      lookupKey: target,
    }),
  });
  useEffect(() => {
    const target = params.get("awb");
    if (target) setAwb(target);
  }, [params]);
  useEffect(() => {
    if (/^[A-Za-z0-9_-]{8,100}$/.test(debouncedAwb) && autoTracked.current !== debouncedAwb) {
      autoTracked.current = debouncedAwb;
      setTrackedKey(debouncedAwb);
      tracking.mutate(debouncedAwb);
    }
  }, [debouncedAwb]);
  return (
    <div className="wow-international">
      <h1>Track Your Shipment</h1>
      <nav className="wow-tabs" aria-label="Tracking type">
        <Link to="/tools/order-tracking">Domestic</Link>
        <Link aria-current="page" to="/tools/international-tracking">
          International
        </Link>
      </nav>
      <Section
        title="International Shipment Tracking"
        description="Enter an AWB to fetch live tracking from connected courier accounts."
      >
        <form
          className="wow-tracking-form"
          onSubmit={(e) => {
            e.preventDefault();
            const target = awb.trim();
            autoTracked.current = target;
            setTrackedKey(target);
            tracking.mutate(target);
          }}
        >
          <Field label="AWB Number">
            <input
              required
              value={awb}
              onChange={(e) => setAwb(e.target.value.trim())}
              placeholder="Enter your international AWB"
              maxLength={100}
            />
          </Field>
          <button className="wow-primary" disabled={tracking.isPending}>
            {tracking.isPending ? "Tracking…" : "Refresh tracking"}
          </button>
        </form>
      </Section>
      {tracking.error && tracking.variables === awb.trim() && <Notice error>{errorMessage(tracking.error)}</Notice>}
      {tracking.data?.lookupKey === trackedKey && trackedKey === awb.trim() && (
        <Section title="Shipment Details">
          <div className="wow-row">
            <CarrierLogo carrier={tracking.data.order.carrier} />
            <span className="wow-status">{tracking.data.order.status}</span>
          </div>
          <p>{tracking.data.order.reference}</p>
          <p>AWB: {tracking.data.order.awb}</p>
          {tracking.data.message && tracking.data.message !== "Live courier tracking" && <Notice>{tracking.data.message}</Notice>}
          <TrackingHistory events={tracking.data.events} />
        </Section>
      )}
    </div>
  );
}
