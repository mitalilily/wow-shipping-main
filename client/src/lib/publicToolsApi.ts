import { api } from "./api";

/* ── Rate estimate (landing page) ───────────────────────────
   Rates come from the pricing configured in admin for the
   default plan. The API deliberately omits courier and
   service-provider identities. */

export interface PublicRateOption {
  id: string;
  serviceName: string;
  mode: "air" | "surface";
  modeLabel: "Air" | "Surface";
  tag?: "cheapest" | "fastest";
  freightCharge: number;
  codCharges: number;
  otherCharges: number;
  totalCharge: number;
}

export interface PublicRateEstimate {
  zone: { code: string; name: string };
  chargeableWeight: number;
  paymentType: "prepaid" | "cod";
  options: PublicRateOption[];
}

export interface PublicRateEstimateParams {
  origin: string;
  destination: string;
  weight: number; // grams
  length?: number;
  breadth?: number;
  height?: number;
  paymentType: "prepaid" | "cod";
  orderAmount?: number;
}

/* ── Public AWB tracking ─────────────────────────────────── */

export interface PublicTrackingEvent {
  status: string | null;
  statusText: string | null;
  location: string | null;
  remarks: string | null;
  timestamp: string | null;
}

export interface PublicTrackingResult {
  courierException?: { label: string; statusText: string; activity: string; location: string | null; at: string | null } | null;
  awb: string;
  status: string;
  currentStatusText: string | null;
  courier: { name: string | null; logoUrl: string | null };
  origin: { city: string | null; state: string | null };
  destination: { city: string | null; state: string | null };
  bookedAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  events: PublicTrackingEvent[];
}

export const publicToolsApi = {
  estimateRates: async (
    params: PublicRateEstimateParams,
  ): Promise<PublicRateEstimate> => {
    const { data } = await api.post<{ success: boolean; data: PublicRateEstimate }>(
      "/public/rate-estimate",
      params,
    );
    return data.data;
  },

  trackShipment: async (awb: string): Promise<PublicTrackingResult> => {
    try {
      const { data } = await api.get<{ success: boolean; data: PublicTrackingResult }>(
        `/public/track/${encodeURIComponent(awb.trim())}`,
      );
      return data.data;
    } catch (error: any) {
      throw new Error(error?.response?.data?.error || error?.message || "Tracking is unavailable right now.");
    }
  },
};
