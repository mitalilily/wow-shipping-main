import { LiveInternationalCalculator } from "./LiveInternationalCalculator";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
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
  const autoTracked = useRef("");
  const tracking = useMutation({
    mutationFn: async (target: string) =>
      (await api.get("/international/tracking", { params: { awb: target } }))
        .data,
  });
  useEffect(() => {
    const target = params.get("awb");
    if (target && autoTracked.current !== target) {
      autoTracked.current = target;
      setAwb(target);
      tracking.mutate(target);
    }
  }, [params, tracking]);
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
        description="Find an international shipment in your account using its AWB."
      >
        <form
          className="wow-tracking-form"
          onSubmit={(e) => {
            e.preventDefault();
            tracking.mutate(awb);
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
            {tracking.isPending ? "Tracking…" : "Track"}
          </button>
        </form>
      </Section>
      {tracking.error && <Notice error>{errorMessage(tracking.error)}</Notice>}
      {tracking.data && (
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
