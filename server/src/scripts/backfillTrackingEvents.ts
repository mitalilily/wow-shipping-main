import "dotenv/config";
import { connectDB, disconnectDB } from "../config/db.js";
import { deleteTrackingEvents, findDuplicateTrackingEvents } from "../services/trackingEvents.js";
import logger from "../config/logger.js";

const BATCH_SIZE = 500;

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  await connectDB();
  const duplicates = await findDuplicateTrackingEvents();

  logger.info(
    `[BackfillTrackingEvents] ${duplicates.length} duplicate visible tracking event(s) found`,
  );

  if (dryRun || duplicates.length === 0) {
    return;
  }

  let deleted = 0;
  for (let i = 0; i < duplicates.length; i += BATCH_SIZE) {
    const ids = duplicates.slice(i, i + BATCH_SIZE).map((d) => d.delete_id);
    deleted += await deleteTrackingEvents(ids);
    logger.info(`[BackfillTrackingEvents] Deleted ${deleted}/${duplicates.length}`);
  }
}

main()
  .then(async () => {
    await disconnectDB();
    process.exit(0);
  })
  .catch((err) => {
    logger.error("[BackfillTrackingEvents] Failed", err);
    disconnectDB().finally(() => process.exit(1));
  });
