import type { NormalizedWebhookPayload } from "./webhookProcessor.js";
export function shipmozoScanTime(value: unknown): string | undefined {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
  )
    return;
  const date = new Date(value.replace(" ", "T") + "Z");
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 19) !== value.replace(" ", "T")
  )
    return;
  return date.toISOString();
}
export function normalizeShipmozoTracking(
  awb: string,
  data: Record<string, unknown>,
): NormalizedWebhookPayload | null {
  if (
    String(data.awb_number) !== awb ||
    typeof data.current_status !== "string" ||
    !data.current_status.trim()
  )
    return null;
  const scans = Array.isArray(data.scan_detail) ? data.scan_detail : [];
  const last = scans
    .filter(
      (s: any) =>
        s && s.status === data.current_status && shipmozoScanTime(s.date),
    )
    .sort((a: any, b: any) => String(a.date).localeCompare(String(b.date)))
    .at(-1);
  return {
    awb,
    provider: "shipmozo",
    courierStatus: data.current_status,
    location: last?.location,
    eventTimestamp: shipmozoScanTime(last?.date),
    rawPayload: data,
  };
}
