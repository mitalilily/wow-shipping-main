import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { orders } from "../db/schema.js";
import { unbookedOrder, hasSellerConfirmation } from "../services/orderConfirmation.js";
import { pendingLabelDownload } from "./labelDownloadFilters.js";
import { effectiveOrderCreatedAt } from "./orderSort.js";
import { parseDateFilterBoundary } from "./dateFilters.js";
import { courierStatusMap, OFD_KEYWORDS, NDR_KEYWORDS, RTO_KEYWORDS } from "../config/courierStatusMap.js";
import { SHIPROCKET_EXCEPTION_LABELS, PROTECTED_COURIER_LABELS } from "./courierException.js";

export const ORDER_FILTER_STATUSES = ["", "ready_to_ship", "confirmed", "pending_label", "created", "processing", "booked",
  "pickup_initiated", "shipped", "in_transit", "out_for_delivery", "delivered", "ndr", "rto_initiated", "rto_in_transit",
  "rto_delivered", "rto", "cancelled", "lost"] as const;
const canonical = ORDER_FILTER_STATUSES.filter(s => !["", "ready_to_ship", "confirmed", "pending_label", "rto"].includes(s));
const mappings = Object.fromEntries(Object.entries(courierStatusMap).map(([provider, map]) =>
  [provider, Object.fromEntries(Object.entries(map).map(([key, value]) => [key.toLowerCase(), value]))]));

// Same precedence as resolveOrderStatus, without rewriting historical scans.
// New scans already have canonical status_code; older provider codes use the
// shared mapping/keywords. Courier event timestamps are used, never order.updated_at.
const map = sql`(${JSON.stringify(mappings)}::jsonb -> ${orders.serviceProvider})`;
const composite = sql`${map}->>lower(coalesce(e.courier_event_code,e.status_code,'') || ':' || coalesce(e.status_text,''))`;
const bare = sql`${map}->>lower(coalesce(e.status_text,e.status_code,''))`;
const contains = (words: string[]) => sql`exists (select 1 from unnest(ARRAY[${sql.join(words.map(w=>sql`${w}`),sql`, `)}]::text[]) kw
  where position(kw in lower(coalesce(e.status_text,'') || ' ' || coalesce(e.remarks,'')))>0)`;
export const normalizedTrackingStatus = sql`case
  when ${orders.serviceProvider}='shiprocket' and
    upper(regexp_replace(replace(replace(trim(coalesce(e.status_text,'')),'_',' '),'-',' '),'[[:space:]]+',' ','g')) not in (${sql.join(PROTECTED_COURIER_LABELS.map(s=>sql`${s}`),sql`, `)}) and
    (upper(regexp_replace(replace(replace(trim(coalesce(e.status_text,'')),'_',' '),'-',' '),'[[:space:]]+',' ','g')) in (${sql.join(SHIPROCKET_EXCEPTION_LABELS.map(s=>sql`${s}`),sql`, `)})
    or upper(trim(coalesce(e.remarks,'')))='SHIPMENT SHORTAGE') then 'courier_exception'
  when e.status_code in (${sql.join(canonical.map(s=>sql`${s}`),sql`, `)}) then e.status_code
  else coalesce(${composite}, case
    when ${bare} in ('rto_initiated','rto_in_transit','rto_delivered') then ${bare}
    when ${contains(RTO_KEYWORDS)} then 'rto_initiated'
    when ${bare} is not null then ${bare}
    when ${contains(NDR_KEYWORDS)} then 'ndr'
    when ${contains(OFD_KEYWORDS)} then 'out_for_delivery' end) end`;

export function orderStatusFilter(status: string = "", fromValue?: unknown, toValue?: unknown, eventStatuses?: SQL, creationDate = effectiveOrderCreatedAt): SQL {
  const from = parseDateFilterBoundary(fromValue, "start"), to = parseDateFilterBoundary(toValue, "end");
  const hasRange = !!(from || to);
  const range = (column: SQL) => and(from ? sql`${column} >= ${from}` : undefined, to ? sql`${column} <= ${to}` : undefined) ?? sql`true`;
  const current = status === "in_transit" ? inArray(orders.status,["shipped","in_transit"])
    : status === "rto" ? inArray(orders.status,["rto_initiated","rto_in_transit","rto_delivered"])
    : status === "confirmed" ? and(unbookedOrder,hasSellerConfirmation)
    : ["draft","ready_to_ship"].includes(status) ? and(unbookedOrder,sql`not (${hasSellerConfirmation})`)
    : status === "pending_label" ? pendingLabelDownload
    : status ? eq(orders.status,status) : sql`true`;
  if (!hasRange) return current!;
  if (!status || ["draft","ready_to_ship"].includes(status)) return and(current,range(creationDate))!;
  if (status === "confirmed") {
    const at=sql`${orders.metadata}->'sellerConfirmation'->>'confirmedAt'`;
    return and(current,from?sql`${at}>=${from.toISOString()}`:undefined,to?sql`${at}<=${to.toISOString()}`:undefined)!;
  }
  if (status === "pending_label") return and(current,range(sql`${orders.awbAssignedAt}`))!;
  // A booking is a dated event, even after the shipment progresses/cancels.
  if (status === "booked") return and(sql`${orders.awb} is not null and ${orders.awb}<>''`,range(sql`${orders.awbAssignedAt}`))!;
  const matches = status === "in_transit" ? ["shipped","in_transit"] : status === "rto" ? ["rto_initiated","rto_in_transit","rto_delivered"] : [status];
  const event = eventStatuses ? sql`${eventStatuses} && ARRAY[${sql.join(matches.map(s=>sql`${s}`),sql`, `)}]::text[]` : sql`exists(select 1 from tracking_events e where e.order_id=${orders.id}
    and e.awb is not distinct from ${orders.awb} and ${range(sql`e.event_timestamp`)}
    and ${normalizedTrackingStatus} in (${sql.join(matches.map(s=>sql`${s}`),sql`, `)}))`;
  const native = status === "delivered" ? and(eq(orders.status,"delivered"),range(sql`${orders.deliveredAt}`))
    : status === "cancelled" ? and(eq(orders.status,"cancelled"),range(sql`${orders.cancelledAt}`)) : undefined;
  const local = matches.map(s=>{
    const at=sql`${orders.metadata}->'statusDateEvidence'->${s}->>'at'`;
    return and(from?sql`${at}>=${from.toISOString()}`:undefined,to?sql`${at}<=${to.toISOString()}`:undefined);
  });
  const pickupAt=sql`${orders.metadata}->>'pickupRequestedAt'`;
  const pickup=status==='pickup_initiated'?and(
    from?sql`${pickupAt}>=${from.toISOString()}`:undefined,to?sql`${pickupAt}<=${to.toISOString()}`:undefined):undefined;
  const ndr=status==='ndr'?sql`exists(select 1 from ndr_events n where n.order_id=${orders.id}
    and n.awb is not distinct from ${orders.awb} and ${range(sql`n.attempt_date`)})`:undefined;
  return or(event,native,...local,pickup,ndr)!;
}
