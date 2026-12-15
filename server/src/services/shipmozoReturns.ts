import { eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import {
  orders,
  pickupAddresses,
  platformSettings,
  users,
} from "../db/schema.js";
import { AppError } from "../utils/AppError.js";
import {
  shipmozoAccount,
  shipmozoFingerprint,
  shipmozoWarehouse,
} from "./shipmozoAccount.js";
import { shipmozoArray, shipmozoAssignment } from "./shipmozo.js";
import { sealInternational, openInternational } from "./international.js";
import { fetchAvailableCouriers } from "./courierAvailability.js";
import {
  claimBookingAttempt,
  markBookingProviderAccepted,
  markBookingSucceeded,
  markBookingUnknown,
  markBookingFailed,
} from "./bookingProtection.js";
import { reserveBookingFunds, cleanupBookingFunds } from "./bookingFunds.js";
import { debitWalletOrCredit } from "./creditBilling.js";
import { nextSystemOrderId } from "./identifiers.js";

export function shipmozoReturnInput(source: any, input: any) {
  const address = source.deliveryAddress || {},
    customer = source.customer || {};
  const pickup = {
    name: address.contactName || customer.name,
    phone: address.phone || customer.phone,
    email: customer.email,
    address1: address.addressLine1,
    address2: address.addressLine2 || "",
    pincode: address.pincode,
    city: address.city,
    state: address.state,
  };
  if (
    !/^[A-Za-z .]+$/.test(pickup.name || "") ||
    !/^\d{10}$/.test(
      String(pickup.phone || "")
        .replace(/\D/g, "")
        .replace(/^91(?=\d{10}$)/, ""),
    ) ||
    !/^\d{6}$/.test(pickup.pincode || "") ||
    !pickup.address1 ||
    (pickup.address1 + pickup.address2).length > 200
  )
    throw new AppError(
      400,
      "Complete a valid original customer name, phone and pickup address before requesting the return",
    );
  const out: any = {
    pickup,
    request: input.request,
    reasonId: String(input.reasonId || ""),
    qc: input.qc === true,
    comment: typeof input.comment === "string" ? input.comment.trim() : "",
  };
  if (
    !["REFUND", "EXCHANGE"].includes(out.request) ||
    !/^\d{1,10}$/.test(out.reasonId) ||
    out.comment.length > 500
  )
    throw new AppError(
      400,
      "Select a return reason and refund/exchange request",
    );
  const dimensions = source.dimensions || {};
  for (const [key, fallback] of Object.entries({
    weight: source.weight,
    length: dimensions.length,
    breadth: dimensions.breadth ?? dimensions.width,
    height: dimensions.height,
  })) {
    const n = Number(input[key] ?? fallback);
    if (!Number.isFinite(n) || n <= 0 || n > 10000000)
      throw new AppError(400, `Complete return ${key}`);
    out[key] = n;
  }
  // Return the original product set; refunds/exchanges are merchant operations.
  out.products = Array.isArray(source.items) ? source.items : [];
  if (!out.products.length)
    throw new AppError(400, "Original shipment products are missing");
  return out;
}
async function sourceFor(user: string, id: string) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new AppError(400, "Invalid order");
  const source = await db.query.orders.findFirst({ where: eq(orders.id, id) });
  if (
    !source ||
    source.userId !== user ||
    source.serviceProvider !== "shipmozo"
  )
    throw new AppError(404, "Shipment not found");
  if (
    source.status !== "delivered" ||
    (source.metadata as any)?.shipmentDirection === "RETURN"
  )
    throw new AppError(
      409,
      "Create customer returns from a delivered forward shipment",
    );
  const warehouse = source.pickupAddressId
    ? await db.query.pickupAddresses.findFirst({
        where: eq(pickupAddresses.id, source.pickupAddressId),
      })
    : null;
  if (!warehouse?.isActive || warehouse.userId !== user)
    throw new AppError(409, "Original return warehouse is unavailable");
  return { source, warehouse };
}
async function offersFor(
  user: string,
  source: any,
  warehouse: any,
  input: any,
) {
  const data = shipmozoReturnInput(source, input),
    { client, account } = await shipmozoAccount();
  const reasons = shipmozoArray(await client.call("reasons"));
  if (!reasons.some((r) => String(r.id) === data.reasonId))
    throw new AppError(400, "Select a current courier return reason");
  const seller = await db.query.users.findFirst({ where: eq(users.id, user) });
  const actual = shipmozoArray(
    await client.call("rates", {
      pickup_pincode: data.pickup.pincode,
      delivery_pincode: warehouse.pincode,
      payment_type: "PREPAID",
      shipment_type: "RETURN",
      order_amount: Number(source.declaredValue),
      type_of_package: "SPS",
      rov_type: "ROV_OWNER",
      weight: data.weight,
      dimensions: [
        {
          no_of_box: 1,
          length: data.length,
          width: data.breadth,
          height: data.height,
        },
      ],
    }),
  );
  const native = await fetchAvailableCouriers({
    origin: data.pickup.pincode,
    destination: warehouse.pincode,
    weight: data.weight,
    length: data.length,
    breadth: data.breadth,
    height: data.height,
    paymentType: "prepaid",
    orderAmount: Number(source.declaredValue),
    plan: seller?.plan || "basic",
    orderType: "B2C",
  });
  const courierRows = (
    await db.execute(
      sql`SELECT id,meta_data FROM couriers WHERE service_provider='shipmozo' AND is_enabled=true`,
    )
  ).rows as any[];
  const offers = native
    .filter((n) => n.serviceProviderId === account.accountId)
    .flatMap((n) => {
      const row = courierRows.find((r) => r.id === n.courierId);
      const upstream = actual.find(
        (r) => String(r.id) === String(row?.meta_data?.courierId),
      );
      return upstream ? [{ ...n, upstreamId: String(upstream.id) }] : [];
    });
  return { data, offers, client, account };
}
export async function quoteShipmozoReturn(
  user: string,
  id: string,
  input: any,
) {
  const { source, warehouse } = await sourceFor(user, id),
    { data, offers, account } = await offersFor(user, source, warehouse, input);
  const key = `shipmozo.return.quote.${id}`;
  const quote = {
    fingerprint: shipmozoFingerprint([source, warehouse, data, account]),
    expires: Date.now() + 900000,
    offers,
    data,
  };
  await db
    .insert(platformSettings)
    .values({
      key,
      value: { encrypted: sealInternational(JSON.stringify(quote), key) },
    })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: {
        value: { encrypted: sealInternational(JSON.stringify(quote), key) },
        updatedAt: new Date(),
      },
    });
  return {
    offers: offers.map((o) => ({
      id: o.courierId,
      name: o.name,
      total: o.rate.totalCharge,
    })),
    expiresAt: new Date(quote.expires).toISOString(),
  };
}
export async function bookShipmozoReturn(user: string, id: string, input: any) {
  if (input.confirmLive !== true)
    throw new AppError(
      400,
      "Confirm the return shipment and displayed shipping charge",
    );
  const { source, warehouse } = await sourceFor(user, id),
    { data, offers, client, account } = await offersFor(
      user,
      source,
      warehouse,
      input,
    );
  const quoteKey = `shipmozo.return.quote.${id}`,
    saved = await db.query.platformSettings.findFirst({
      where: eq(platformSettings.key, quoteKey),
    });
  const quote = saved
    ? JSON.parse(openInternational((saved.value as any).encrypted, quoteKey))
    : null;
  const chosen = offers.find((o) => o.courierId === input.courierId),
    old = quote?.offers.find((o: any) => o.courierId === input.courierId);
  if (
    !chosen ||
    !old ||
    quote.expires < Date.now() ||
    quote.fingerprint !==
      shipmozoFingerprint([source, warehouse, data, account]) ||
    chosen.rate.totalCharge !== old.rate.totalCharge
  )
    throw new AppError(409, "Load current return rates before booking");
  const reference = `RET${id.replace(/-/g, "").slice(0, 17)}`;
  const claim = await claimBookingAttempt({
    userId: user,
    sellerOrderId: reference,
  });
  if (claim.kind !== "claimed")
    throw new AppError(
      409,
      claim.kind === "blocked"
        ? claim.message
        : "This return is already booked",
    );
  const rate = { ...chosen.rate, zone: chosen.zone.code };
  let sent = false;
  try {
    await reserveBookingFunds(claim.attemptId, user, rate.totalCharge, {
      rate,
      scope: shipmozoFingerprint([source.id, data, chosen.courierId]),
    });
    const systemOrderId = await nextSystemOrderId();
    await db.execute(
      sql`UPDATE booking_attempts SET metadata=coalesce(metadata,'{}'::jsonb)||'{"genericProviderRequested":true}'::jsonb WHERE id=${claim.attemptId}`,
    );
    sent = true;
    const target = await shipmozoWarehouse(
      client,
      account.accountId,
      warehouse,
    );
    const pushed = await client.call("returnPush", {
      order_id: systemOrderId.replace(/[^A-Za-z0-9]/g, ""),
      order_date: new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
      }).format(new Date()),
      pickup_name: data.pickup.name,
      pickup_phone: String(data.pickup.phone).replace(/\D/g, "").slice(-10),
      ...(data.pickup.email ? { pickup_email: data.pickup.email } : {}),
      pickup_address_line_one: data.pickup.address1,
      pickup_address_line_two: data.pickup.address2,
      pickup_pin_code: data.pickup.pincode,
      pickup_city: data.pickup.city,
      pickup_state: data.pickup.state,
      payment_type: "PREPAID",
      weight_unit: "gm",
      weight: data.weight,
      length: data.length,
      width: data.breadth,
      height: data.height,
      warehouse_id: target,
      return_reason_id: data.reasonId,
      customer_request: data.request,
      reason_comment: data.comment,
      is_qc: data.qc ? "YES" : "NO",
      product_detail: data.products.map((p: any) => ({
        name: p.name,
        quantity: p.quantity,
        unit_price: p.unitPrice ?? p.price,
        ...(p.hsn ? { hsn: p.hsn } : {}),
        ...(p.sku ? { sku_number: p.sku } : {}),
        ...(p.brand ? { brand: p.brand } : {}),
        ...(p.color ? { color: p.color } : {}),
      })),
    });
    if (!pushed?.order_id)
      throw new AppError(
        502,
        "Return confirmation is missing; reconcile before retrying",
      );
    await db.execute(
      sql`UPDATE booking_attempts SET provider_order_id=${String(pushed.order_id)},provider_slug='shipmozo',provider_account_id=${account.accountId} WHERE id=${claim.attemptId}`,
    );
    const assignment = shipmozoAssignment(
      await client.call("assign", {
        order_id: pushed.order_id,
        courier_id: chosen.upstreamId,
      }),
    );
    await markBookingProviderAccepted({
      attemptId: claim.attemptId,
      systemOrderId,
      providerSlug: "shipmozo",
      providerOrderId: String(pushed.order_id),
      awb: assignment.awb,
    });
    const result = await db.transaction(async (tx) => {
      await debitWalletOrCredit(tx, {
        userId: user,
        amount: rate.totalCharge,
        reason: "Customer return shipping",
        ref: reference,
        bookingAttemptId: claim.attemptId,
        meta: {
          awb: assignment.awb,
          courier_name: chosen.name,
          source_order_id: source.id,
        },
      });
      const [pickup] = await tx
        .insert(pickupAddresses)
        .values({
          userId: user,
          nickname: `Return ${reference}`,
          contactName: data.pickup.name,
          phone: data.pickup.phone,
          email: data.pickup.email,
          addressLine1: data.pickup.address1,
          addressLine2: data.pickup.address2,
          pincode: data.pickup.pincode,
          city: data.pickup.city,
          state: data.pickup.state,
          country: "India",
          isActive: true,
        })
        .returning();
      const [row] = await tx
        .insert(orders)
        .values({
          userId: user,
          orderId: reference,
          systemOrderId,
          orderType: "b2c",
          awb: assignment.awb,
          courierId: chosen.courierId,
          serviceProvider: "shipmozo",
          pickupAddressId: pickup.id,
          status: "booked",
          paymentMode: "prepaid",
          declaredValue: source.declaredValue,
          codAmount: "0",
          weight: data.weight,
          dimensions: {
            length: data.length,
            breadth: data.breadth,
            height: data.height,
          },
          items: source.items,
          customer: {
            name: warehouse.contactName,
            phone: warehouse.phone,
            email: warehouse.email,
          },
          deliveryAddress: {
            contactName: warehouse.contactName,
            phone: warehouse.phone,
            addressLine1: warehouse.addressLine1,
            addressLine2: warehouse.addressLine2,
            city: warehouse.city,
            state: warehouse.state,
            pincode: warehouse.pincode,
            country: "India",
          },
          rateSnapshot: rate,
          awbAssignedAt: new Date(),
          metadata: {
            serviceProviderId: account.accountId,
            providerOrderId: String(pushed.order_id),
            providerShipmentId: String(pushed.order_id),
            shipmentDirection: "RETURN",
            sourceOrderId: source.id,
            returnRequest: data.request,
            returnReasonId: data.reasonId,
            returnQC: data.qc,
          },
        })
        .returning();
      return row;
    });
    await markBookingSucceeded({
      attemptId: claim.attemptId,
      orderId: result.id,
      awb: assignment.awb,
    });
    return result;
  } catch (error) {
    if (sent)
      await markBookingUnknown(claim.attemptId, (error as Error).message);
    else await markBookingFailed(claim.attemptId, (error as Error).message);
    await cleanupBookingFunds(claim.attemptId);
    throw error;
  }
}
