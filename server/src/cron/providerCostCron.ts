import { registerCron } from "./index.js";
import { reconcileRecentShiprocketProviderCosts } from "../services/providerCostReconciliation.js";
import logger from "../config/logger.js";

// A provider-issued commercial record is the sole source of 3PL expense.
// Refresh recent shipments regularly because Shiprocket can finalise values
// after booking (for example after a return or a billing update).
registerCron({
  name: "provider-cost-reconciliation",
  schedule: "17 */6 * * *",
  runOnStartup: true,
  handler: async () => {
    const result = await reconcileRecentShiprocketProviderCosts(50);
    logger.info(`[ProviderCostCron] selected=${result.selected} available=${result.available} unavailable=${result.unavailable} failed=${result.failed}`);
  },
});
