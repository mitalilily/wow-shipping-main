import { Activity, MapPin } from "lucide-react";

type TrackingEvent = {
  title?: string;
  status?: string;
  description?: string;
  location?: string;
  stage?: string;
  occurred_at?: string;
};

function eventStage(event: TrackingEvent) {
  const title = (event.stage || event.title || event.status || "").trim();
  const text = (/^(na|n\/a|update)?$/i.test(title) ? event.description || "" : title).replace(/[_-]+/g, " ").toLowerCase();
  if (/failed|exception|undeliver|not delivered|return to origin|rto|ndr|lost|cancelled|canceled/.test(text)) return "exception";
  if (/\bdelivered\b|delivery completed|signed for/.test(text)) return "delivered";
  if (/out for delivery|delivery vehicle/.test(text)) return "out-for-delivery";
  if (/customs|clearance|clearing agency|government agency|import scan|export scan/.test(text)) return "customs";
  if (/pickup|picked up|collected/.test(text)) return "pickup";
  if (/\bcreated\b|label created|information received|manifest|booked/.test(text)) return "created";
  if (/transit|facility|depart|arriv|processing|dispatch|handover|shipment received|shipped/.test(text)) return "transit";
  return "update";
}

const stageLabels: Record<string, string> = {
  delivered: "Delivered",
  "out-for-delivery": "Out for delivery",
  exception: "Attention needed",
  customs: "Customs",
  pickup: "Picked up",
  created: "Booking",
  transit: "In transit",
  update: "Update",
};

function displayTime(value?: string) {
  if (!value) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?$/.exec(value);
  if (match) {
    const [, year, month, day, hour, minute] = match;
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${day} ${months[Number(month) - 1] || month} ${year}, ${hour}:${minute}`;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function TrackingHistory({ events }: { events?: TrackingEvent[] }) {
  return (
    <div className="wow-tracking-history">
      <div className="wow-tracking-history__header">
        <Activity size={18} aria-hidden="true" />
        <h3>Tracking history</h3>
      </div>
      {events?.length ? (
        <ol className="wow-tracking-timeline">
          {events.map((event, index) => {
            const stage = eventStage(event);
            return (
              <li key={`${event.occurred_at || "scan"}-${index}`} data-stage={stage}>
                <div className="wow-tracking-timeline__meta">
                  <span className="wow-tracking-timeline__badge">{stageLabels[stage]}</span>
                  {event.occurred_at && <time>{displayTime(event.occurred_at)}</time>}
                </div>
                <strong>{event.title || event.status || "Tracking update"}</strong>
                {event.location && <p className="wow-tracking-timeline__location"><MapPin size={13} aria-hidden="true" />{event.location}</p>}
                {event.description && <p>{event.description}</p>}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="wow-tracking-history__empty">No courier scans are available yet.</p>
      )}
    </div>
  );
}
