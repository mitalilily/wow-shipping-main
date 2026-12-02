import "dotenv/config";
import { connectDB, disconnectDB } from "../config/db.js";
import logger from "../config/logger.js";
import { pollTrackingUpdates } from "../services/trackingPoller.js";

const TAG = "[BackfillTrackingStatuses]";

function readProvider(): string {
  return process.argv.find((arg) => arg.startsWith("--provider="))?.split("=")[1]?.trim() || "shiprocket";
}

function readLimit(): number | undefined {
  const raw = process.argv.find((arg) => arg.startsWith("--limit="))?.split("=")[1];
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error("--limit must be a positive number");
  }
  return Math.floor(parsed);
}

async function main() {
  await connectDB();
  const limit = readLimit();
  const provider = readProvider();
  logger.info(
    `${TAG} Polling ${limit ? `up to ${limit}` : "all"} active ${provider} shipments with force enabled`,
  );
  const result = await pollTrackingUpdates({ force: true, provider, ...(limit ? { limit } : {}) });
  logger.info(
    `${TAG} Complete polled=${result.polled} updated=${result.updated} errors=${result.errors} skipped=${result.skipped}`,
  );
}

main()
  .then(async () => {
    await disconnectDB();
    process.exit(0);
  })
  .catch((err) => {
    logger.error(`${TAG} Failed`, err);
    disconnectDB().finally(() => process.exit(1));
  });
