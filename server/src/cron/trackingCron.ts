import { registerCron } from "./index.js";
import { pollTrackingUpdates } from "../services/trackingPoller.js";
import { pollInternationalTracking } from "../services/internationalTrackingPoller.js";
import logger from "../config/logger.js";

const TAG = "[TrackingCron]";

registerCron({
  name: "tracking-poller",
  // Shiprocket is paced at one request/second, so allow a large reconciliation
  // run to finish before the next one begins. Startup covers downtime recovery.
  schedule: "*/30 * * * *", // every 30 minutes
  runOnStartup: true,
  handler: async () => {
    const result = await pollTrackingUpdates();
    logger.info(
      `${TAG} polled=${result.polled} updated=${result.updated} errors=${result.errors} skipped=${result.skipped}`,
    );
  },
});

registerCron({
  name: "international-tracking-poller",
  schedule: "*/5 * * * *",
  runOnStartup: true,
  handler: async () => {
    const result = await pollInternationalTracking();
    logger.info(`${TAG} international claimed=${result.claimed} checked=${result.checked} errors=${result.errors}`);
  },
});
