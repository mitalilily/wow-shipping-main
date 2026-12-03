import { AppError } from "../utils/AppError.js";

/** Live purchasing is opt-in. Demo booking has a separate isolated handler. */
export function requireLiveCourierBooking(
  enabled = process.env.LIVE_COURIER_BOOKING_ENABLED,
): void {
  if (enabled !== "true")
    throw new AppError(
      403,
      "Live courier booking is disabled. Use the demo workspace to create sample shipments.",
    );
}
