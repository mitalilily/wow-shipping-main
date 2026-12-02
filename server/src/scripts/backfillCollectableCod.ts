/** Dry-run by default. Only local unbooked orders; optional, guarded in-place
 * repair of known Shiprocket pending drafts. NO create/AWB/pickup/cancel/wallet
 * calls. Original metadata and cached-label reference retained for audit.
 */
import "dotenv/config";
import { sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { collectableCodBackfillPlan } from "../services/collectableCodBackfill.js";
import { loadAccountById, ShiprocketProvider } from "../services/providers/index.js";
import { shiprocketBookingFingerprint, shiprocketImmutableFingerprint } from "../services/providers/shiprocketBooking.js";
import { providerDiscountForOrder } from "../utils/bookingAmounts.js";
import type { OrderCreationParams } from "../types/provider.js";
import { bookingRateScope } from "../services/bookingRate.js";
import type { CreateOrderInput } from "../services/orderCreation.js";

const apply = process.argv.includes("--apply");
const repairRemote = process.argv.includes("--repair-pending");
const reference = process.argv.find(x => x.startsWith("--reference="))?.slice(12);
async function main() {
  await connectDB();
  const rows = (await db.execute(sql`SELECT id FROM orders WHERE awb IS NULL AND deleted_at IS NULL
    AND status IN ('draft','ready_to_ship') AND payment_mode='cod' AND cod_amount>0 AND cod_amount<declared_value
    ${reference ? sql`AND (system_order_id=${reference} OR EXISTS (SELECT 1 FROM booking_attempts b WHERE b.draft_order_id=orders.id AND b.system_order_id=${reference}))` : sql``} ORDER BY created_at`)).rows;
  const summary = { mode: apply ? "apply" : "dry-run", scanned: rows.length, changed: 0, unchanged: 0,
    remoteUpdated: 0, remoteWouldUpdate: 0, skipped: {} as Record<string, number>, errors: 0 };
  for (const { id } of rows) {
    try {
      const outcome = await db.transaction(async tx => {
        // Same serialization point as booking claims. Do not wait for a live
        // booking and then silently take over; skip busy rows immediately.
        const attempts = (await tx.execute(sql`SELECT * FROM booking_attempts WHERE draft_order_id=${id} FOR UPDATE NOWAIT`)).rows as any[];
        if (attempts.some(a => ["in_progress","provider_accepted","unknown","succeeded"].includes(a.status) || a.awb)) return { skip: "active_or_ambiguous_booking" };
        const o = (await tx.execute(sql`SELECT * FROM orders WHERE id=${id} FOR UPDATE NOWAIT`)).rows[0] as any;
        if (!o) return { skip: "missing" };
        // Block a pending attempt under the same seller reference but a
        // different draft. Such a history must never be adopted here.
        const other = (await tx.execute(sql`SELECT id FROM booking_attempts WHERE user_id=${o.user_id} AND seller_order_id=${o.order_id}
          AND draft_order_id IS DISTINCT FROM ${id}::uuid AND (status IN ('in_progress','awb_pending','unknown','provider_accepted') OR provider_order_id IS NOT NULL) LIMIT 1`)).rows;
        if (other.length) return { skip: "different_draft_pending" };
        const plan = collectableCodBackfillPlan({ ...o, declaredValue: o.declared_value, codAmount: o.cod_amount,
          paymentMode: o.payment_mode, deletedAt: o.deleted_at });
        if (plan.skip !== undefined) return { skip: plan.skip };
        const remote = attempts.filter(a => a.provider_order_id || a.provider_shipment_id);
        let action = "none", verification: unknown;
        if (remote.length) {
          if (!repairRemote || remote.length !== 1) return { skip: "pending_requires_explicit_repair" };
          const a = remote[0];
          if (a.status !== "awb_pending" || a.provider_slug !== "shiprocket" || !a.provider_order_id || !a.provider_shipment_id ||
              (o.system_order_id && a.system_order_id !== o.system_order_id) || ![1,2].includes(Number(a.metadata?.shiprocketPayloadVersion ?? 1)))
            return { skip: "ineligible_remote_checkpoint" };
          // Drafts need not persist their final selector choices. Enumerate
          // only this seller's pickups and this account's couriers, then demand
          // ONE exact match to BOTH original hashes and the reserved quote scope.
          // Never choose today's default/cheapest option as a reconstruction.
          const pickups = (await tx.execute(sql`SELECT * FROM pickup_addresses WHERE user_id=${o.user_id}
            ${o.pickup_address_id ? sql`AND id=${o.pickup_address_id}` : sql``}`)).rows as any[];
          const couriers = (await tx.execute(sql`SELECT * FROM couriers WHERE service_provider='shiprocket'
            ${o.courier_id ? sql`AND id=${o.courier_id}` : sql``}`)).rows as any[];
          const d = o.delivery_address ?? {}, dims = o.dimensions ?? {}, meta = o.metadata ?? {};
          const matches: OrderCreationParams[] = [];
          for (const pickup of pickups) for (const courier of couriers) {
          if (courier.meta_data?.serviceProviderId && courier.meta_data.serviceProviderId !== a.provider_account_id) continue;
          const params: OrderCreationParams = { orderId: a.system_order_id, orderDate: meta.orderDate ?? "", orderType: "B2C", paymentType: "cod",
            pickup: { nickname: pickup.nickname, contactName: pickup.contact_name, phone: pickup.phone, email: pickup.email,
              addressLine1: pickup.address_line1, addressLine2: pickup.address_line2, city: pickup.city, state: pickup.state, country: pickup.country ?? "India", pincode: pickup.pincode },
            delivery: { name: d.contactName ?? o.customer?.name, phone: d.phone ?? o.customer?.phone, email: d.email ?? o.customer?.email,
              addressLine1: d.addressLine1, addressLine2: d.addressLine2, city: d.city, state: d.state, country: "India", pincode: d.pincode },
            weight: Number(o.weight), length: dims.length, breadth: dims.breadth, height: dims.height, products: o.items,
            orderAmount: plan.total, codAmount: plan.cod, shippingCharges: 0, discount: providerDiscountForOrder(meta, meta.discount), metaData: courier.meta_data ?? {} };
          const scope = bookingRateScope({ ...params, courierId: courier.id, pickupAddressId: pickup.id,
            pincode: d.pincode } as unknown as CreateOrderInput, pickup.pincode);
          if (shiprocketBookingFingerprint(params) === a.metadata?.requestFingerprint &&
              shiprocketImmutableFingerprint(params) === a.metadata?.immutableFingerprint &&
              (!a.metadata?.walletReservation?.scope || scope === a.metadata.walletReservation.scope)) matches.push(params);
          }
          if (matches.length !== 1) return { skip: "original_checkpoint_mismatch" };
          const params = matches[0];
          const account = await loadAccountById(a.provider_account_id);
          if (!account || account.slug !== "shiprocket") return { skip: "inactive_account" };
          const legacy = Number(a.metadata?.shiprocketPayloadVersion ?? 1) === 1;
          const result = await new ShiprocketProvider(account).repairPendingCollectable(params, a.provider_order_id, a.provider_shipment_id, a.metadata.immutableFingerprint, apply && legacy);
          if (!result.success) return { skip: "remote_not_verified", reason: result.error };
          if (!legacy && result.action === "would_update") return { skip: "new_payload_remote_total_mismatch" };
          action = result.action; verification = "verification" in result ? result.verification : undefined;
          if (apply && verification && !a.metadata?.paymentMigration) await tx.execute(sql`UPDATE booking_attempts SET metadata=coalesce(metadata,'{}'::jsonb)||
            ${JSON.stringify({ shiprocketPayloadVersion: (verification as any).mode === "normal_cod_collectable" ? 2 : 1,
              requestedPaymentSnapshot: plan.snapshot, paymentMigration: {
              version: 1, originalSellerInvoice: plan.total, action: result.action,
              previousProviderTotal: "beforeTotal" in result ? result.beforeTotal : undefined,
              verification, verifiedAt: new Date().toISOString() } })}::jsonb,
            error=NULL,updated_at=now() WHERE id=${a.id} AND status='awb_pending' AND awb IS NULL`);
        }
        if (apply && plan.changed) {
          const metadata = { ...plan.metadata, collectableCodBackfillOriginal: o.metadata?.collectableCodBackfillOriginal ?? {
            financialSnapshot: o.metadata?.financialSnapshot ?? null, localPaymentSnapshot: o.metadata?.localPaymentSnapshot ?? null, labelUrl: o.label_url ?? null } };
          await tx.execute(sql`UPDATE orders SET metadata=${JSON.stringify(metadata)}::jsonb,label_url=NULL,updated_at=now()
            WHERE id=${id} AND awb IS NULL AND deleted_at IS NULL AND status IN ('draft','ready_to_ship')`);
        }
        return { changed: plan.changed, action, reference: o.system_order_id ?? o.order_id, total: plan.total, cod: plan.cod };
      });
      if ("skip" in outcome) { summary.skipped[outcome.skip!] = (summary.skipped[outcome.skip!] ?? 0) + 1;
        if ("reason" in outcome) console.log(JSON.stringify({ id, ...outcome })); }
      else { if (outcome.changed) summary.changed++; else summary.unchanged++;
        if (outcome.action === "updated") summary.remoteUpdated++; if (outcome.action === "would_update") summary.remoteWouldUpdate++;
        console.log(JSON.stringify(outcome)); }
    } catch (error) { summary.errors++; console.log(JSON.stringify({ id, error: (error as Error).message })); }
  }
  console.log(JSON.stringify(summary));
  if (summary.errors || summary.skipped.remote_not_verified) process.exitCode = 2;
}
main().catch(error => { console.error((error as Error).message); process.exitCode = 1; }).finally(() => disconnectDB());
