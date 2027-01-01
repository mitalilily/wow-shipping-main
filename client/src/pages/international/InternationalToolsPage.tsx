import { LiveInternationalCalculator } from "./LiveInternationalCalculator";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useDebounce } from "@/hooks/useDebounce";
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
  const [courier, setCourier] = useState("");
  const [trackedKey, setTrackedKey] = useState("");
  const debouncedAwb = useDebounce(awb.trim(), 700);
  const autoTracked = useRef("");
  const tracking = useMutation({
    mutationFn: async (target: { awb: string; courier: string }) => ({
      ...(await api.get("/international/tracking", { params: target })).data,
      lookupKey: `${target.awb}|${target.courier}`,
    }),
  });
  useEffect(() => {
    const target = params.get("awb");
    if (target) setAwb(target);
  }, [params]);
  useEffect(() => {
    const key = `${debouncedAwb}|${courier}`;
    if (/^[A-Za-z0-9_-]{8,100}$/.test(debouncedAwb) && autoTracked.current !== key) {
      autoTracked.current = key;
      setTrackedKey(key);
      tracking.mutate({ awb: debouncedAwb, courier });
    }
  }, [debouncedAwb, courier]);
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
            const key = `${target}|${courier}`;
            autoTracked.current = key;
            setTrackedKey(key);
            tracking.mutate({ awb: target, courier });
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
          <Field label="Courier (optional)">
            <select value={courier} onChange={(e) => setCourier(e.target.value)}>
              <option value="">Detect automatically</option>
              <option value="m5c">M5C</option>
              <option value="shipmozo">Shipmozo</option>
              <option value="skynet">SkyNet</option>
            </select>
          </Field>
          <button className="wow-primary" disabled={tracking.isPending}>
            {tracking.isPending ? "Tracking…" : "Refresh tracking"}
          </button>
        </form>
      </Section>
      {tracking.error && tracking.variables && `${tracking.variables.awb}|${tracking.variables.courier}` === `${awb.trim()}|${courier}` && <Notice error>{errorMessage(tracking.error)}</Notice>}
      {tracking.data?.lookupKey === trackedKey && trackedKey === `${awb.trim()}|${courier}` && (
        <Section title="Shipment Details">
          <div className="wow-row">
            <CarrierLogo carrier={tracking.data.order.carrier} />
            <span className="wow-status">{tracking.data.order.status}</span>
          </div>
          <p>{tracking.data.order.reference}</p>
          <p>AWB: {tracking.data.order.awb}</p>
          <Notice>{tracking.data.message}</Notice>
          <ol className="wow-tracking-timeline">
            {tracking.data.events?.map((event: any, index: number) => (
              <li key={event.stage ?? index}>
                <strong>{event.title}</strong>
                <p>{event.description}</p>
                {event.occurred_at && (
                  <time>
                    {Number.isNaN(Date.parse(event.occurred_at))
                      ? event.occurred_at
                      : new Date(event.occurred_at).toLocaleString()}
                  </time>
                )}
              </li>
            ))}
          </ol>
        </Section>
      )}
    </div>
  );
}
