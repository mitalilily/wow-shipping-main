import "dotenv/config";
import { connectDB, disconnectDB } from "../config/db.js";
import { backfillCodRemittanceBatches, ensureCodRemittanceBatchSchema } from "../services/codRemittanceBatches.js";

await connectDB();
try {
  await ensureCodRemittanceBatchSchema();
  const result = await backfillCodRemittanceBatches();
  console.log(JSON.stringify(result));
} finally {
  await disconnectDB();
}
