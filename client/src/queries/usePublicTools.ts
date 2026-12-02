import { useMutation } from "@tanstack/react-query";
import {
  publicToolsApi,
  type PublicRateEstimate,
  type PublicRateEstimateParams,
  type PublicTrackingResult,
} from "@/lib/publicToolsApi";

export type { PublicRateEstimate, PublicRateOption } from "@/lib/publicToolsApi";
export type { PublicTrackingResult, PublicTrackingEvent } from "@/lib/publicToolsApi";

/** Landing-page rate calculator — rates as configured in admin, no courier names. */
export function usePublicRateEstimate() {
  return useMutation<PublicRateEstimate, Error, PublicRateEstimateParams>({
    mutationFn: publicToolsApi.estimateRates,
  });
}

/** Landing-page AWB tracking. */
export function usePublicTracking() {
  return useMutation<PublicTrackingResult, Error, string>({
    mutationFn: publicToolsApi.trackShipment,
  });
}
