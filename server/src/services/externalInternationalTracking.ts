import { AppError } from "../utils/AppError.js";
import { M5cClient } from "./m5c.js";
import { m5cAccounts } from "./m5cAccounts.js";
import { normalizeInternationalTracking } from "./internationalTrackingPoller.js";
import { shipmozoAccount } from "./shipmozoAccount.js";
import { shipmozoScanTime } from "./shipmozoTracking.js";
import { skynetAccount } from "./skynetAccount.js";
import { skynetTrackingView } from "./skynet.js";

export type LiveTrackingCarrier = "m5c" | "shipmozo" | "skynet";

export function trackingCarrier(value: unknown): LiveTrackingCarrier | undefined {
  if (value === undefined || value === "" || value === "auto") return undefined;
  if (value === "m5c" || value === "shipmozo" || value === "skynet") return value;
  throw new AppError(400, "Select a connected courier or use automatic detection");
}

function safeText(value: unknown, length = 300): string {
  return typeof value === "string" ? value.trim().slice(0, length) : "";
}

function m5cEventTime(value: string): string {
  const match = value.match(/^(\d{4}-\d{2}-\d{2})(?:T00:00:00)?\s+(\d{2}:\d{2}(?::\d{2})?)$/);
  return match ? `${match[1]} ${match[2]}` : value;
}

export function normalizeExternalM5c(awb: string, raw: any) {
  const root = Array.isArray(raw) ? raw[0] : raw?.data ?? raw?.Data ?? raw;
  const details = root?.trackDetails ?? root?.TrackDetails ?? root?.trackingDetails;
  const matching = (Array.isArray(details) ? details : [details]).filter(
    (detail: any) => String(detail?.Awbno ?? detail?.AwbNo ?? "").toUpperCase() === awb.toUpperCase(),
  );
  if (!matching.length) return null;
  const normalized = normalizeInternationalTracking("m5c", { ...root, trackDetails: matching });
  if (!normalized.status && !normalized.scans.length) return null;
  return {
    order: { awb, carrier: "m5c" as const, status: safeText(normalized.status) || "Tracking received", reference: "" },
    events: normalized.scans.slice(0, 100).map((scan) => ({
      title: safeText(scan.title), description: safeText(scan.description),
      occurred_at: m5cEventTime(safeText(scan.occurredAt, 50)),
    })),
    mode: "live" as const, canAdvance: false, message: "Live courier tracking",
  };
}

export async function lookupExternalInternationalTracking(
  awb: string,
  selected?: LiveTrackingCarrier,
) {
  if (!/^[A-Za-z0-9_-]{4,100}$/.test(awb)) throw new AppError(400, "Enter a valid AWB");

  const m5c = async () => {
    const config = await m5cAccounts();
    const accounts = config.accounts.filter((account) => account.enabled).sort((a, b) =>
      Number(b.accountCode === "PB2169") - Number(a.accountCode === "PB2169"),
    );
    for (const account of accounts) {
      try {
        const raw = await new M5cClient(account).call("tracking", { Awbno: awb });
        const result = normalizeExternalM5c(awb, raw);
        if (result) return result;
      } catch {
        // Another enabled account may own this AWB.
      }
    }
    return null;
  };

  const shipmozo = async () => {
    try {
      const { client } = await shipmozoAccount();
      const raw = await client.call("tracking", { awb_number: awb });
      const data = Array.isArray(raw) ? raw[0] : raw;
      if (String(data?.awb_number ?? "").toUpperCase() !== awb.toUpperCase()) return null;
      const status = safeText(data.current_status);
      const scans = Array.isArray(data.scan_detail) ? data.scan_detail : [];
      if (!status && !scans.length) return null;
      return {
        order: { awb, carrier: "shipmozo" as const, status: status || "Tracking received", reference: "" },
        events: scans.slice(0, 100).map((scan: any) => ({
          title: safeText(scan.status), description: safeText(scan.location),
          occurred_at: shipmozoScanTime(scan.date) || "",
        })),
        mode: "live" as const, canAdvance: false, message: "Live courier tracking",
      };
    } catch { return null; }
  };

  const skynet = async () => {
    try {
      const { client } = await skynetAccount();
      const raw = await client.tracking(awb);
      const view = skynetTrackingView(raw);
      if (!view.available) return null;
      return {
        order: { awb, carrier: "skynet" as const, status: safeText(view.status), reference: "" },
        events: view.events.slice(0, 100).map((event) => ({
          title: safeText(event.title), description: safeText(event.description),
          occurred_at: safeText(event.occurred_at, 50),
        })),
        mode: "live" as const, canAdvance: false, message: "Live courier tracking",
      };
    } catch { return null; }
  };

  const lookups = { m5c, shipmozo, skynet };
  if (selected) {
    const result = await lookups[selected]();
    if (result) return result;
  } else {
    // Numeric M5C AWBs can be resolved without spending calls on other couriers.
    const triedM5c = /^\d{8,12}$/.test(awb);
    if (triedM5c) {
      const result = await m5c();
      if (result) return result;
    }
    const results = await Promise.all([...(triedM5c ? [] : [m5c()]), shipmozo(), skynet()]);
    const result = results.find(Boolean);
    if (result) return result;
  }
  if (/^1Z/i.test(awb))
    throw new AppError(404, "No connected courier returned this UPS number. Enter its linked M5C AWB to see M5C tracking.");
  throw new AppError(404, "No connected courier returned tracking for this AWB. Check the number or select its courier.");
}
