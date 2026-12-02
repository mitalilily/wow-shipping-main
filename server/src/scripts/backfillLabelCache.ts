import { and, eq } from "drizzle-orm";
import { connectDB, db } from "../config/db.js";
import { orders } from "../db/schema.js";
import { getOrderLabel } from "../services/documents/index.js";
import logger from "../config/logger.js";

const TAG = "[BackfillLabelCache]";

function arg(name: string): string | null {
  const prefix = `--${name}=`;
  const inline = process.argv.find((value) => value.startsWith(prefix));
  if (inline) return inline.slice(prefix.length).trim() || null;
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1]?.trim() || null : null;
}

const orderId = arg("order-id");
const awb = arg("awb");
const apply = process.argv.includes("--apply");

if (!apply || (!orderId && !awb)) {
  console.error("Usage: npm run backfill:label-cache -- --apply --order-id=<id> | --awb=<awb>");
  process.exit(1);
}

await connectDB();

const order = await db.query.orders.findFirst({
  where: orderId ? eq(orders.id, orderId) : and(eq(orders.awb, awb!)),
});

if (!order) {
  console.error(`${TAG} Order not found`);
  process.exit(1);
}
if (!order.awb) {
  console.error(`${TAG} Order ${order.orderId} has no AWB; nothing to regenerate`);
  process.exit(1);
}

logger.info(`${TAG} Regenerating ${order.orderId} for AWB=${order.awb} (oldLabel=${order.labelUrl ?? "none"})`);

// Clear the pointer first. getOrderLabel then creates a fresh PDF from the
// current row and stamps the AWB used to create its barcode into metadata.
await db.update(orders).set({ labelUrl: null, updatedAt: new Date() }).where(eq(orders.id, order.id));
const refreshed = { ...order, labelUrl: null };
const result = await getOrderLabel(refreshed);
logger.info(`${TAG} Completed ${order.orderId}: bytes=${result.buffer.length}, AWB=${order.awb}`);
