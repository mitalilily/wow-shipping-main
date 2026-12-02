import "../boot.js";
import { connectDB, disconnectDB } from "../config/db.js";
import { ensureProviderCostLedgerSchema } from "./ensureProviderCostLedger.js";
import { reconcileShiprocketProviderCosts } from "../services/providerCostReconciliation.js";

const arg = (name: string, fallback: number) => {
  const value = Number(process.argv.find((item) => item.startsWith(`--${name}=`))?.split("=")[1]);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
};

async function main() {
  if (!process.argv.includes("--apply")) {
    throw new Error("Refusing to call courier APIs without --apply. Example: npm run backfill:provider-costs -- --apply");
  }
  await connectDB();
  await ensureProviderCostLedgerSchema();
  const limit = Math.min(Math.max(arg("limit", 500), 1), 500);
  const offset = arg("offset", 0);
  // Match the existing one-request-per-second Shiprocket pacing. This makes the
  // job safe to resume with the next offset after a restart or provider outage.
  const result = await reconcileShiprocketProviderCosts(limit, offset, 1000);
  console.log(JSON.stringify({ offset, limit, ...result }));
}

main()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(async () => { await disconnectDB(); });
