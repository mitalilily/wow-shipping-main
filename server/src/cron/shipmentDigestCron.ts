import { registerCron } from "./index.js";
import { sendPendingShipmentDigests } from "../services/shipmentDigest.js";
import logger from "../config/logger.js";

registerCron({
  name: "shipment-email-digest",
  schedule: "0 20 * * *",
  timezone: "Asia/Kolkata",
  handler: async () => {
    const result = await sendPendingShipmentDigests();
    logger.info(`[ShipmentDigestCron] sent=${result.sent} failed=${result.failed} skipped=${result.skipped}`);
  },
});
