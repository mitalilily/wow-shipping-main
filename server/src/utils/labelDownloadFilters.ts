import { sql } from "drizzle-orm";
import { orders } from "../db/schema.js";

// Label work queues are separate from courier tracking. Cancelled/unbooked
// orders must not be presented as actionable labels awaiting download.
export const pendingLabelDownload = sql<boolean>`coalesce((
  ${orders.awb} IS NOT NULL AND ${orders.awb} <> ''
  AND ${orders.status} NOT IN ('ready_to_ship','draft','cancelled','delivered','rto_delivered','lost')
  AND ${orders.awbAssignedAt} >= (select started_at from label_download_tracking_state where singleton=true)
  AND coalesce(${orders.metadata}->>'labelDownloadedAt','') = ''
), false)`;
