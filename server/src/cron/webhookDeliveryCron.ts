import { registerCron } from "./index.js";
import { processDueWebhookDeliveries } from "../services/webhook.js";
import logger from "../config/logger.js";

registerCron({
  name: "outbound-webhook-delivery",
  schedule: "* * * * *",
  runOnStartup: true,
  handler: async () => {
    const processed = await processDueWebhookDeliveries();
    if (processed) logger.info(`[WebhookCron] Processed ${processed} due delivery attempt(s)`);
  },
});
