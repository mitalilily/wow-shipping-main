import "dotenv/config";
import { sql } from "drizzle-orm";
import { db, connectDB, disconnectDB } from "../config/db.js";
import { ensureCommercialVersions } from "./ensureCommercialVersions.js";
import { compactPricingAudit, pricingAuditSnapshotFromMetadata, resolvePricingAuditSnapshot } from "../services/pricingAudit.js";
import { refreshUnsettledWeightPricing } from "../services/weightManagement.js";

await connectDB();
try {
  const apply = process.argv.includes("--apply");
  if (!apply) {
    console.log(JSON.stringify((await db.execute(sql`SELECT status,count(*) FROM weight_discrepancies GROUP BY status`)).rows));
    console.log("Dry run. --apply archives existing snapshot definitions and reprices unresolved discrepancies only; it never mutates wallets.");
  } else {
    await ensureCommercialVersions();
    const relink = process.argv.includes("--relink");
    let linked = 0, unavailable = 0;
    const rows = (await db.execute(sql`SELECT id,user_id,metadata FROM orders WHERE metadata->'pricingAuditSnapshot' IS NOT NULL AND (${relink}::boolean OR metadata->'pricingVersionLink' IS NULL) AND coalesce(metadata->'pricingAuditSnapshot'->>'version','')<>'2' ORDER BY metadata->'pricingAuditSnapshot'->>'capturedAt',id`)).rows;
    for (const row of rows) {
      const snapshot = pricingAuditSnapshotFromMetadata(row.metadata);
      if (!snapshot || snapshot.captureStatus !== "complete") { unavailable++; continue; }
      const hydrated = await resolvePricingAuditSnapshot({ pricingAuditSnapshot: snapshot }) ?? snapshot;
      if (hydrated.pricingModel === "b2c" && !(hydrated.pricingCard as Record<string, unknown> | null)?.selectedZoneRate) { unavailable++; continue; }
      const compact = await compactPricingAudit(hydrated, String(row.user_id));
      if (compact.version !== 2 || !compact.pricingCardVersionId) { unavailable++; continue; }
      await db.execute(sql`UPDATE orders SET metadata=jsonb_set(metadata,'{pricingVersionLink}',${JSON.stringify(compact)}::jsonb) WHERE id=${row.id}::uuid`);
      linked++;
    }
    const counts: Record<string, number> = {};
    const discrepancies = (await db.execute(sql`SELECT id FROM weight_discrepancies WHERE status IN ('new','dispute_raised') AND coalesce(metadata->>'calculationVersion','')<>'2'`)).rows;
    for (const row of discrepancies) {
      const result = await refreshUnsettledWeightPricing(String(row.id)); counts[result] = (counts[result] ?? 0) + 1;
    }
    console.log(JSON.stringify({ linkedBookings: linked, unavailable, discrepancies: counts, walletMutations: 0 }));
  }
} finally { await disconnectDB(); }
