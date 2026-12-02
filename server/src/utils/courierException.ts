import { parseCourierTimestamp } from "./courierTime.js";

const clean = (value: unknown) => String(value ?? "").trim();
const normalized = (value: unknown) => clean(value).replace(/[_-]+/g, " ").replace(/\s+/g, " ").toUpperCase();
export const SHIPROCKET_EXCEPTION_LABELS = ["RTO LOCK", "UNTRACEABLE", "SHIPMENT SHORTAGE"];
export const CONFIRMED_RTO_LABELS = ["RTO", "RTO INITIATED", "RTO IN TRANSIT", "RTO DELIVERED", "RTO ACKNOWLEDGED", "RETURNED", "RETURN TO ORIGIN"];
export const PROTECTED_COURIER_LABELS = [...CONFIRMED_RTO_LABELS, "DELIVERED", "LOST", "DAMAGED", "CANCELED", "CANCELLED"];

/** These are exceptions, not proof that return movement or permanent loss occurred. */
export function isCourierException(provider: string, status: string, remark = ""): boolean {
  return provider === "shiprocket" && !PROTECTED_COURIER_LABELS.includes(normalized(status)) && (SHIPROCKET_EXCEPTION_LABELS.includes(normalized(status))
    || normalized(remark) === "SHIPMENT SHORTAGE");
}

export interface CourierException {
  label: string;
  statusText: string;
  activity: string;
  location: string | null;
  at: string | null;
  rawStatus: string;
}

export function courierExceptionFor(provider: string, status: string, remark = "", location?: string | null,
  timestamp?: unknown, raw: Record<string, any> = {}): CourierException | null {
  if (!isCourierException(provider, status, remark)) return null;
  const at = parseCourierTimestamp(timestamp);
  const scans = raw.scans ?? raw.tracking_data?.shipment_track_activities ?? raw.shipment_track_activities ?? [];
  const matching = (Array.isArray(scans) ? scans : []).filter((scan: any) =>
    isCourierException(provider, clean(scan["sr-status-label"]), clean(scan.activity))
    && (!at || parseCourierTimestamp(scan.date)?.getTime() === at.getTime()));
  const scan = matching.at(-1);
  const statusText = clean(scan?.["sr-status-label"]) || clean(status);
  const activity = clean(scan?.activity) || clean(remark);
  return { label: activity || statusText, statusText, activity, location: clean(scan?.location || location) || null,
    at: at?.toISOString() ?? null, rawStatus: clean(raw.tracking_data?.shipment_track?.[0]?.current_status || raw.current_status || status) };
}

export function storedCourierException(metadata: unknown): CourierException | null {
  const value = (metadata as any)?.courierException;
  return value && typeof value.label === "string" && typeof value.statusText === "string" ? value : null;
}
