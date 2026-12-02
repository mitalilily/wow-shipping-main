/**
 * Audit / repair pickup-address registration on the courier portals.
 *
 * Pickup locations used to be pushed to the portals fire-and-forget, so a
 * rejection (Shiprocket refusing an address line with no house number, a
 * transient 5xx) left the row in our DB with no counterpart on the portal —
 * and nothing surfaced it. This walks every active address and re-pushes it.
 *
 *   npx tsx src/scripts/syncPickupAddresses.ts            # report only
 *   npx tsx src/scripts/syncPickupAddresses.ts --apply    # re-register
 *   npx tsx src/scripts/syncPickupAddresses.ts --apply --user <userId>
 *
 * Re-registration is idempotent: a nickname the portal already knows comes
 * back as "already exists" and is counted as a success.
 */
import "dotenv/config";
import { and, asc, eq } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { pickupAddresses } from "../db/schema.js";
import { syncPickupAddressToAllAccounts } from "../services/pickupAddress.js";
import logger from "../config/logger.js";

const TAG = "[SyncPickupAddresses]";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main() {
  const apply = process.argv.includes("--apply");
  const userId = arg("user");

  await connectDB();

  const rows = await db
    .select()
    .from(pickupAddresses)
    .where(
      userId
        ? and(eq(pickupAddresses.isActive, true), eq(pickupAddresses.userId, userId))
        : eq(pickupAddresses.isActive, true),
    )
    .orderBy(asc(pickupAddresses.createdAt));

  logger.info(`${TAG} ${rows.length} active address(es)${userId ? ` for user ${userId}` : ""}`);

  // Addresses a portal will refuse outright — reported, never pushed, because
  // the fix is an edit by the seller, not a retry.
  const unregisterable = rows.filter((r) => !/\d/.test(r.addressLine1 ?? ""));
  for (const row of unregisterable) {
    logger.warn(
      `${TAG} "${row.nickname}" (${row.id}) — address line 1 "${row.addressLine1}" has no house/flat/road number; couriers will reject it. Edit the address first.`,
    );
  }

  if (!apply) {
    logger.info(`${TAG} Dry run. Re-run with --apply to re-register on the portals.`);
    return;
  }

  let ok = 0;
  let failed = 0;
  for (const row of rows) {
    if (unregisterable.includes(row)) continue;
    const results = await syncPickupAddressToAllAccounts(row);
    for (const r of results) {
      if (r.success) {
        ok++;
        logger.info(`${TAG} "${row.nickname}" → ${r.provider}/${r.account}: OK`);
      } else {
        failed++;
        logger.error(`${TAG} "${row.nickname}" → ${r.provider}/${r.account}: ${r.error}`);
      }
    }
  }

  logger.info(
    `${TAG} Done — ${ok} registration(s) OK, ${failed} failed, ${unregisterable.length} skipped (need editing).`,
  );
}

main()
  .then(async () => {
    await disconnectDB();
    process.exit(0);
  })
  .catch(async (err) => {
    logger.error(`${TAG} Failed`, err);
    await disconnectDB().catch(() => {});
    process.exit(1);
  });
