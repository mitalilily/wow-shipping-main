import type { PublicTrackingResult } from "./publicTools.js";

type ExternalTracking = {
  order: { awb: string; carrier: string; status: string };
  events: { title?: string; description?: string; occurred_at?: string }[];
};

function publicStatus(value: string): string {
  const text = value.toLowerCase().replace(/[_-]+/g, " ");
  if (/return|\brto\b/.test(text)) return /delivered/.test(text) ? "rto_delivered" : "rto_in_transit";
  if (/failed|exception|undeliver|not delivered|\bndr\b/.test(text)) return "ndr";
  if (/\bdelivered\b|signed for/.test(text)) return "delivered";
  if (/out for delivery|delivery vehicle/.test(text)) return "out_for_delivery";
  if (/pickup|picked up|collected/.test(text)) return "pickup_initiated";
  if (/transit|facility|depart|arriv|dispatch|handover|shipped|import|export|customs/.test(text)) return "in_transit";
  if (/booked|label|manifest|information received/.test(text)) return "booked";
  return "processing";
}

/** Public tracking shows scans only; the external account's order and recipient stay private. */
export function publicExternalTracking(tracking: ExternalTracking): PublicTrackingResult {
  const latest = tracking.events[0];
  return {
    courierException: null,
    awb: tracking.order.awb,
    status: publicStatus(tracking.order.status || latest?.title || ""),
    currentStatusText: tracking.order.status || latest?.title || null,
    courier: { name: "International courier services", logoUrl: null },
    origin: { city: null, state: null },
    destination: { city: null, state: null },
    bookedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    events: tracking.events.map((event) => ({
      status: publicStatus(event.title || ""),
      statusText: event.title || null,
      location: tracking.order.carrier === "skynet" ? null : event.description || null,
      remarks: tracking.order.carrier === "skynet" ? event.description || null : null,
      timestamp: event.occurred_at || null,
    })),
  };
}
