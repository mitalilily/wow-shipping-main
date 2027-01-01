import { Check, CircleCheck, MapPin, Package, Route, Truck } from "lucide-react";
import "./tracking-journey.css";

export type JourneyFact = { label: string; value: string };

type Props = {
  awb: string;
  status: string;
  carrier?: string | null;
  reference?: string | null;
  logoUrl?: string | null;
  alert?: string | null;
  facts?: JourneyFact[];
};

const steps = [
  { label: "Received", icon: Package },
  { label: "Picked up", icon: Truck },
  { label: "In transit", icon: Route },
  { label: "Out for delivery", icon: MapPin },
  { label: "Delivered", icon: CircleCheck },
];

function progressFor(status: string) {
  const value = status.replace(/[_-]+/g, " ").toLowerCase();
  if (/delivered|signed for/.test(value) && !/not delivered|undelivered/.test(value)) return 4;
  if (/out for delivery|delivery vehicle/.test(value)) return 3;
  if (/transit|shipped|facility|customs|clearance/.test(value)) return 2;
  if (/picked|pickup|collected/.test(value)) return 1;
  return 0;
}

function isException(status: string) {
  return /failed|exception|undeliver|not delivered|return|rto|ndr|lost|cancel/i.test(status);
}

export function TrackingJourney({ awb, status, carrier, reference, logoUrl, alert, facts = [] }: Props) {
  const progress = progressFor(status);
  const exception = isException(status) || Boolean(alert);
  return (
    <section className="tracking-journey" aria-label="Shipment journey">
      <div className="tracking-journey__top">
        <div className="tracking-journey__identity">
          <div className="tracking-journey__mark" aria-hidden="true">
            {logoUrl ? <img src={logoUrl} alt="" /> : <Package size={22} />}
          </div>
          <div className="tracking-journey__title">
            <span className="tracking-journey__eyebrow">Shipment journey</span>
            <h2>{carrier || "Courier shipment"}</h2>
            <p>AWB <strong>{awb}</strong></p>
            {reference && reference !== awb && <p className="tracking-journey__reference">Reference {reference}</p>}
          </div>
        </div>
        <span className="tracking-journey__status" data-exception={exception} data-delivered={progress === 4}>{status.replace(/[_-]+/g, " ") || "Tracking received"}</span>
      </div>
      <ol className="tracking-journey__steps" aria-label="Travel progress">
        {steps.map(({ label, icon: Icon }, index) => {
          const state = exception ? (index < progress ? "done" : "upcoming") : index < progress ? "done" : index === progress ? "current" : "upcoming";
          return (
            <li key={label} data-state={state}>
              <span className="tracking-journey__icon" aria-hidden="true">{state === "done" ? <Check size={19} /> : <Icon size={19} />}</span>
              <span className="tracking-journey__step-label">{label}</span>
              <span className="tracking-journey__step-state">{state === "done" ? "Complete" : state === "current" ? "Current stage" : "Upcoming"}</span>
            </li>
          );
        })}
      </ol>
      {exception && <p className="tracking-journey__alert">{alert || "This shipment needs attention."} See the latest courier update below.</p>}
      {facts.length > 0 && <dl className="tracking-journey__facts">{facts.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    </section>
  );
}
