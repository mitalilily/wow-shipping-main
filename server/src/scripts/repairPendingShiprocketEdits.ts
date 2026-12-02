/** Explicitly scoped, dry-run-first recovery of old checkpoints from ORIGINAL
 * request logs. The stored SHA256 must match, not just a guessed current payload.
 * Default repair has no provider writes. Optional --sync-address changes only
 * the existing unassigned address. Never books/cancels or changes wallet/credit. */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { loadAccountById, ShiprocketProvider, type OrderCreationParams } from "../services/providers/index.js";
import { shiprocketImmutablePayloadFingerprint, shiprocketImmutableFingerprint } from "../services/providers/shiprocketBooking.js";

const apply = process.argv.includes("--apply");
const syncAddress = process.argv.includes("--sync-address");
if (syncAddress && !apply) throw new Error("--sync-address requires --apply; it updates ONLY the existing unassigned shipment address, never books.");
const manifest = process.argv.find(a => a.startsWith("--manifest="))?.slice(11);
const ids = process.argv.filter(a => a.startsWith("--order=")).map(a => a.slice(8));
if (!manifest || !ids.length || ids.length > 20) throw new Error("Supply --manifest=PATH and explicit --order=UUID (max 20). Default is dry-run.");
for (const id of ids) if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid order UUID");
const entries = JSON.parse(readFileSync(manifest, "utf8"));
await connectDB();
try {
  for (const id of ids) {
    const rows = (await db.execute(sql`SELECT b.*,o.metadata AS local_metadata,o.items,o.delivery_address,o.declared_value,o.cod_amount,o.status AS local_status,o.awb AS local_awb,o.deleted_at,s.normalized
      FROM booking_attempts b JOIN orders o ON o.id=b.draft_order_id JOIN store_orders s ON s.order_id=o.id AND s.user_id=o.user_id AND s.platform='shopify'
      WHERE o.id=${id}`)).rows as any[];
    if (rows.length !== 1) throw new Error(`Expected one linked attempt/store order for ${id}`);
    const row = rows[0];
    if (!["awb_pending", "unknown"].includes(row.status) || !["draft", "ready_to_ship"].includes(row.local_status) || row.local_awb || row.awb || row.deleted_at || row.provider_slug !== "shiprocket") throw new Error(`Order ${id} is not an unassigned pending draft`);
    const entry = entries.find((e: any) => e.payload?.order_id === row.system_order_id);
    if (!entry || entry.orderType !== "B2C") throw new Error(`Original payload missing for ${id}`);
    const hash = createHash("sha256").update(JSON.stringify({ ...entry.payload, order_id: undefined, courierId: entry.courierId, codAmount: entry.codAmount, orderType: entry.orderType })).digest("hex");
    if (hash !== row.metadata?.requestFingerprint) throw new Error(`Original request fingerprint not verified for ${id}`);
    const n = row.normalized;
    const total = Number(entry.payload.sub_total), cod = Number(entry.codAmount);
    if (!n || !Number.isFinite(total) || !Number.isFinite(cod) || Math.abs(Number(n.totalAmount) - total) > .001 ||
        Math.abs(Number(row.declared_value) - total) > .001 || Math.abs(Number(row.cod_amount) - cod) > .001 ||
        (cod > 0 && Math.abs(Number(n.collectableAmount ?? total) - cod) > .001)) throw new Error(`Financial reconciliation required for ${id}`);
    const account = await loadAccountById(row.provider_account_id);
    if (!account || account.slug !== "shiprocket") throw new Error(`Account unavailable for ${id}`);
    const remote = await new ShiprocketProvider(account).inspectPendingOrder(row.provider_order_id, row.provider_shipment_id, row.system_order_id);
    if (!remote || Math.abs(Number(remote.net_total) - total) > .001 || String(remote.payment_method).toLowerCase() !== String(entry.payload.payment_method).toLowerCase()) throw new Error(`Provider identity/amount/unassigned state not verified for ${id}`);
    const canonical = (products: any[], exactName = true) => products.map(p => JSON.stringify([p.sku || p.name, ...(exactName ? [p.name] : []), Number(p.quantity ?? p.units), Number(p.unitPrice ?? p.selling_price ?? p.price)])).sort();
    if (JSON.stringify(canonical(row.items)) !== JSON.stringify(canonical(entry.payload.order_items)) ||
        JSON.stringify(canonical(remote.products, false)) !== JSON.stringify(canonical(entry.payload.order_items, false))) throw new Error(`Product mismatch for ${id}`);
    const immutableFingerprint = shiprocketImmutablePayloadFingerprint(entry.payload, cod, entry.orderType);
    const metadata = { ...row.local_metadata, discount: n.discountAmount ?? 0, discountIncludedInTotal: true, bookingDiscount: 0,
      storeOrder: { currency: n.currency, paymentStatus: n.paymentStatus, fulfillmentStatus: n.fulfillmentStatus, orderStatus: n.orderStatus,
        subtotal: n.subtotal, shippingAmount: n.shippingAmount, discountAmount: n.discountAmount, taxAmount: n.taxAmount,
        totalAmount: total, outstandingAmount: cod } };
    const unchanged = row.status === "awb_pending" && row.metadata?.immutableFingerprint === immutableFingerprint &&
      Object.entries(metadata.storeOrder).filter(([,v]) => v !== undefined).every(([k,v]) => row.local_metadata?.storeOrder?.[k] === v) &&
      row.local_metadata?.discount === metadata.discount && row.local_metadata?.discountIncludedInTotal === true;
    if (apply && !unchanged) await db.transaction(async tx => {
      const locked = (await tx.execute(sql`SELECT b.status,b.metadata,o.updated_at FROM booking_attempts b JOIN orders o ON o.id=b.draft_order_id WHERE b.id=${row.id} AND o.id=${id} FOR UPDATE OF b,o`)).rows[0] as any;
      if (locked?.status !== row.status || locked.metadata?.requestFingerprint !== hash) throw new Error(`Booking changed during repair ${id}`);
      // Compare metadata and money again under both locks; no lost seller edits.
      const updated = await tx.execute(sql`UPDATE orders SET metadata=${JSON.stringify(metadata)}::jsonb,updated_at=now() WHERE id=${id} AND metadata=${JSON.stringify(row.local_metadata)}::jsonb AND declared_value::numeric=${total} AND cod_amount::numeric=${cod} AND awb IS NULL AND deleted_at IS NULL AND status IN ('draft','ready_to_ship') RETURNING id`);
      if (updated.rows.length !== 1) throw new Error(`Draft changed during repair ${id}`);
      await tx.execute(sql`UPDATE booking_attempts SET status='awb_pending',expires_at=NULL,metadata=metadata||${JSON.stringify({ immutableFingerprint, immutableBaselineSource: "sha256_verified_original_request", immutableBaselineRestoredAt: new Date().toISOString() })}::jsonb WHERE id=${row.id}`);
    });
    let addressVerified = false;
    if (syncAddress) {
      const p = entry.payload, d = row.delivery_address;
      const params: OrderCreationParams = { orderId: row.system_order_id, orderType: "B2C", paymentType: p.payment_method === "COD" ? "cod" : "prepaid", orderDate: p.order_date,
        pickup: { nickname: p.pickup_location, contactName: "", phone: "", addressLine1: "", city: "", state: "", country: "India", pincode: "" },
        delivery: { name: d.contactName, phone: d.phone, email: d.email, addressLine1: d.addressLine1, addressLine2: d.addressLine2, city: d.city, state: d.state, country: d.country || "India", pincode: d.pincode },
        products: p.order_items.map((item: any) => ({ name: item.name, sku: item.sku, quantity: item.units, unitPrice: item.selling_price, hsn: item.hsn || undefined, taxRate: item.tax === "" ? undefined : item.tax })),
        weight: p.weight * 1000, length: p.length, breadth: p.breadth, height: p.height, orderAmount: total, codAmount: cod, shippingCharges: p.shipping_charges, discount: p.total_discount };
      if (shiprocketImmutableFingerprint(params) !== immutableFingerprint) throw new Error(`Address-only parameters not verified for ${id}`);
      const claimed = await db.execute(sql`UPDATE booking_attempts SET status='in_progress',expires_at=now()+interval '30 minutes',updated_at=now() WHERE id=${row.id} AND status='awb_pending' AND awb IS NULL AND metadata->>'requestFingerprint'=${hash} RETURNING id`);
      if (claimed.rows.length !== 1) throw new Error(`Booking busy; no address changes made for ${id}`);
      let correctionError = "Address verification incomplete";
      try {
        const result = await new ShiprocketProvider(account).correctPendingDelivery(params, row.provider_order_id, row.provider_shipment_id, immutableFingerprint);
        addressVerified = result.success; correctionError = result.error ?? "Address verified; awaiting seller booking";
        if (!result.success) throw new Error(result.error);
      } catch (error) {
        const response = (error as any)?.response;
        const detail = typeof response?.data?.message === "string" ? response.data.message.slice(0, 250) : error instanceof Error ? error.message.slice(0, 250) : "Provider address correction could not be verified";
        correctionError = response?.status ? `Address update HTTP ${response.status}: ${detail}` : detail;
        throw new Error(correctionError);
      } finally {
        await db.execute(sql`UPDATE booking_attempts SET status=${addressVerified ? "awb_pending" : "unknown"},expires_at=NULL,updated_at=now(),error=${correctionError},
          metadata=metadata||${JSON.stringify({ maintenanceAddressCheckAt: new Date().toISOString(), maintenanceAddressVerified: addressVerified })}::jsonb WHERE id=${row.id} AND status='in_progress'`);
      }
    }
    console.log(JSON.stringify({ order: row.seller_order_id, mode: apply ? "apply" : "dry-run", result: unchanged ? "unchanged" : apply ? "repaired" : "verified_ready", originalFingerprintVerified: true, providerUnassignedVerified: true, total, cod, discount: n.discountAmount ?? 0, addressVerified, providerAddressCheck: syncAddress, bookingWrites: 0, walletWrites: 0 }));
  }
} catch (error) {
  // Never dump an AxiosError/config: it contains provider tokens and customer data.
  console.error(JSON.stringify({ error: error instanceof Error ? error.message : "Pending shipment repair failed" }));
  process.exitCode = 1;
} finally { await disconnectDB(); }
