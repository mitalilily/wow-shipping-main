import {inrOffers} from "../services/inr.js";
import { observeBookingResponses } from "../services/internationalCourierResponses.js";
import {
  internationalMarkup,
  internationalOfferRules,
  internationalPrice,
  sellerShipmozoOffer,
  assertAcceptedPrice,
  reserveInternationalCharge,
  confirmInternationalCharge,
} from "../services/internationalPricing.js";
import { Router } from "express";
import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "../config/db.js";
import { users, pickupAddresses, platformSettings, wallets } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { AppError } from "../utils/AppError.js";
import {
  rows,
  openInternational,
  sealInternational,
  assignedInternationalCarriers,
  internationalAudit,
} from "../services/international.js";
import { validateInternationalOrder } from "../services/internationalValidation.js";
import { requireClearanceReview } from "../services/internationalReadiness.js";
import { requireLiveCourierBooking } from "../services/liveBookingGate.js";
import {
  shipmozoAccount,
  shipmozoWarehouse,
  shipmozoFingerprint,
  importShipmozoCouriers,
} from "../services/shipmozoAccount.js";
import {
  shipmozoDestination,
  shipmozoInternationalPayload,
  shipmozoInternationalRatePayload,
  shipmozoBookingReference,
} from "../services/shipmozoInternational.js";
import { shipmozoArray, shipmozoAssignment, shipmozoOrderDetail } from "../services/shipmozo.js";
import { cachedInternationalPdf } from "../services/internationalDocumentStorage.js";

export const shipmozoInternationalRouter = Router();
shipmozoInternationalRouter.use(requireAuth, (req, res, next) => {
  void (async () => {
    if (res.locals.isDemo)
      throw new AppError(403, "Live courier APIs are unavailable in demo mode");
    const actor = await db.query.users.findFirst({
      where: eq(users.id, req.actorId!),
    });
    if (!actor?.isActive) throw new AppError(403, "Account is inactive");
    if (
      actor.parentUserId &&
      !actor.permissions?.includes(
        req.method === "GET" ? "orders.view" : "orders.create",
      )
    )
      throw new AppError(403, "Insufficient order permissions");
    if (
      !(await assignedInternationalCarriers(req.userId!)).includes("shipmozo")
    )
      throw new AppError(403, "courier is not assigned to this seller");
    res.setHeader("Cache-Control", "no-store");
  })()
    .then(() => next())
    .catch(next);
});
export async function shipmozoInternationalOrder(user: string, id: string) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new AppError(400, "Invalid order");
  const [order] = await rows(
    sql`SELECT * FROM wowshipping_international_orders WHERE id=${id}::uuid AND user_id=${user}::uuid AND carrier='shipmozo'`,
  );
  if (!order) throw new AppError(404, "Shipment not found");
  return order;
}
export async function shipmozoBookingFor(user: string, id: string) {
  await shipmozoInternationalOrder(user, id);
  const key = `shipmozo.international.${id}`;
  const saved = await db.query.platformSettings.findFirst({
    where: eq(platformSettings.key, key),
  });
  if ((saved?.value as any)?.state !== "booked")
    throw new AppError(409, "Booking confirmation is pending");
  return JSON.parse(openInternational((saved!.value as any).encrypted, key));
}
export async function shipmozoInternationalLabel(user: string, id: string) {
  const booking = await shipmozoBookingFor(user, id);
  const { client, account } = await shipmozoAccount();
  if (account.accountId !== booking.accountId)
    throw new AppError(
      409,
      "Restore the booking account before downloading this label",
    );
  return cachedInternationalPdf(user, id, "shipmozo-label", booking.awb, () =>
    client.label(booking.awb),
  );
}
export async function shipmozoInternationalTracking(user: string, id: string) {
  const booking = await shipmozoBookingFor(user, id);
  return (await shipmozoAccount()).client.call("tracking", {
    awb_number: booking.awb,
  });
}
shipmozoInternationalRouter.post(
  "/orders/:id/quote",
  asyncHandler(async (req, res) => {
    const order = await shipmozoInternationalOrder(req.userId!, req.params.id);
    if (!["draft", "ready"].includes(order.status))
      throw new AppError(409, "This shipment has already been submitted");
    const data = validateInternationalOrder(
      JSON.parse(
        openInternational(
          order.encrypted_data,
          `${req.userId}:order:${order.id}`,
        ),
      ),
      false,
    );
    const pickup = await db.query.pickupAddresses.findFirst({
      where: eq(pickupAddresses.id, data.pickupAddressId),
    });
    if (!pickup?.isActive || pickup.userId !== req.userId)
      throw new AppError(404, "Pickup address not found");
    const { client, account } = await shipmozoAccount();
    client.responseObserver = observeBookingResponses("shipmozo", order.id, req.actorId!, [
      "countries", "internationalRates",
    ]);
    const destination = await shipmozoDestination(client, data, false);
    const rules = await internationalOfferRules(
      "shipmozo",
      req.userId!,
      account,
    );
    if (!rules.length)
      throw new AppError(
        409,
        "No added courier has a configured rate on your plan",
      );
    const offers = shipmozoArray(
      await client.call(
        "internationalRates",
        shipmozoInternationalRatePayload(data, pickup, destination.countryId),
      ),
    );
    const pricedOffers = (await inrOffers(offers,"total_charges")).flatMap((offer) => {
      const rule = rules.find((r) => r.remoteId === String(offer.id));
      return rule
        ? [
            {
              ...offer,
              name: rule.displayName,
              wowPrice: internationalPrice(
                offer.inrTotal,rule.policy,
              ),
            },
          ]
        : [];
    });
    await importShipmozoCouriers(offers, "international", account.accountId);
    const key = `shipmozo.quote.${order.id}`;
    const quote = {
      id: randomUUID(),
      expires: Date.now() + 15 * 60 * 1000,
      fingerprint: shipmozoFingerprint([order.encrypted_data, pickup, account]),
      offers: pricedOffers,
    };
    const value = { encrypted: sealInternational(JSON.stringify(quote), key) };
    await db
      .insert(platformSettings)
      .values({ key, value })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value, updatedAt: new Date() },
      });
    const wallet = req.actorId === req.userId || res.locals.internationalAdminSeller
      ? await db.query.wallets.findFirst({
          columns: { balance: true, currency: true },
          where: eq(wallets.userId, req.userId!),
        })
      : undefined;
    res.json({
      walletBalance: wallet?.currency === "INR" ? Number(wallet.balance) : null,
      quoteId: quote.id,
      expiresAt: new Date(quote.expires).toISOString(),
      offers: pricedOffers.map((r) => sellerShipmozoOffer(r, r.wowPrice)),
      billing:
        "The displayed shipping price is reserved from your WOW wallet when booking. Carrier adjustments and duties may apply.",
    });
  }),
);
shipmozoInternationalRouter.post(
  "/orders/:id/book",
  asyncHandler(async (req, res) => {
    requireLiveCourierBooking();
    if (req.body.confirmLive !== true)
      throw new AppError(
        400,
        "Confirm live shipment creation and carrier charges",
      );
    const order = await shipmozoInternationalOrder(req.userId!, req.params.id);
    const data = validateInternationalOrder(
      JSON.parse(
        openInternational(
          order.encrypted_data,
          `${req.userId}:order:${order.id}`,
        ),
      ),
      true,
    );
    if (
      JSON.stringify(
        validateInternationalOrder(req.body.expectedData, true),
      ) !== JSON.stringify(data)
    )
      throw new AppError(409, "Save the current form before booking");
    const { kyc, pickup } = await requireClearanceReview(
      req.userId!,
      order,
      data,
    );
    const { client, account } = await shipmozoAccount();
    const quoteKey = `shipmozo.quote.${order.id}`;
    const quoteRow = await db.query.platformSettings.findFirst({
      where: eq(platformSettings.key, quoteKey),
    });
    const quote = quoteRow
      ? JSON.parse(
          openInternational((quoteRow.value as any).encrypted, quoteKey),
        )
      : null;
    if (
      !quote ||
      quote.id !== req.body.quoteId ||
      !Number.isFinite(quote.expires) ||
      quote.expires <= Date.now() ||
      quote.fingerprint !==
        shipmozoFingerprint([order.encrypted_data, pickup, account])
    )
      throw new AppError(409, "Load a fresh quote for the saved shipment");
    const offer = quote.offers.find(
      (r: any) => String(r.id) === String(req.body.courierId),
    );
    if (!offer) throw new AppError(400, "Select a courier from this quote");
    const price = assertAcceptedPrice(
      offer.wowPrice,
      req.body.acceptedTotal,
      await internationalMarkup(
        "shipmozo",
        req.userId!,
        offer.wowPrice?.courierId || "00000000-0000-0000-0000-000000000000",
      ),
    );
    const destination = await shipmozoDestination(client, data);
    // Validate the complete payload before any live mutation.
    const providerReference = shipmozoBookingReference(order.id);
    shipmozoInternationalPayload(
      data,
      kyc,
      "pending",
      "pending",
      destination,
      providerReference,
    );
    const key = `shipmozo.international.${order.id}`;
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`,
      );
      const locked = (
        await tx.execute(
          sql`SELECT * FROM wowshipping_international_orders WHERE id=${order.id}::uuid FOR UPDATE`,
        )
      ).rows[0];
      if (
        !locked ||
        locked.encrypted_data !== order.encrypted_data ||
        !["draft", "ready"].includes(String(locked.status)) ||
        (await tx.query.platformSettings.findFirst({
          where: eq(platformSettings.key, key),
        }))
      )
        throw new AppError(
          409,
          "Shipment was changed or already submitted. Reconcile before retrying.",
        );
      await reserveInternationalCharge(tx, {
        orderId: order.id,
        userId: req.userId!,
        carrier: "shipmozo",
        quoteId: quote.id,
        price,
      });
      await tx.insert(platformSettings).values({
        key,
        value: {
          state: "submitted",
          accountId: account.accountId,
          plannedProviderOrderId: providerReference,
          at: new Date().toISOString(),
        },
      });
      await tx.execute(
        sql`UPDATE wowshipping_international_orders SET status='booking_pending',updated_at=now() WHERE id=${order.id}::uuid`,
      );
    });
    client.responseObserver = observeBookingResponses("shipmozo", order.id, req.actorId!, [
      "warehouses", "createWarehouse", "shipper", "internationalPush", "assign", "detail",
    ]);
    const warehouse = await shipmozoWarehouse(
      client,
      account.accountId,
      pickup,
    );
    const shipper = await client.call("shipper", {
      name: kyc.contactName || kyc.companyName,
      phone: String(kyc.contactPhone || pickup.phone)
        .replace(/\D/g, "")
        .slice(-10),
      email: kyc.contactEmail || pickup.email,
      address_line_one: kyc.registeredAddress1,
      address_line_two: kyc.registeredAddress2 || undefined,
      pin_code: kyc.registeredPostcode,
      status: 1,
    });
    if (!shipper?.shipper_id)
      throw new AppError(
        502,
        "Shipper confirmation missing; reconcile before resubmitting",
      );
    const pushed = await client.call(
      "internationalPush",
      shipmozoInternationalPayload(
        data,
        kyc,
        warehouse,
        String(shipper.shipper_id),
        destination,
        providerReference,
      ),
    );
    if (!pushed?.order_id)
      throw new AppError(
        502,
        "Order confirmation missing; reconcile before resubmitting",
      );
    const providerOrderId = String(pushed.order_id);
    const snapshot = {
      providerOrderId,
      accountId: account.accountId,
      exporterSnapshot: kyc,
      pickupSnapshot: pickup,
      quote,
      selectedOffer: offer,
      pricing: price,
      orderData: data,
    };
    await db
      .update(platformSettings)
      .set({
        value: {
          state: "pushed",
          accountId: account.accountId,
          providerOrderId,
          encrypted: sealInternational(JSON.stringify(snapshot), key),
        },
        updatedAt: new Date(),
      })
      .where(eq(platformSettings.key, key));
    const assigned = await client.call("assign", {
      order_id: providerOrderId,
      courier_id: String(offer.id),
    });
    const assignment = await resolveShipmozoAssignment(client, assigned, providerOrderId);
    const booking = { ...snapshot, awb: assignment.awb, assignment: assignment.data };
    await confirmShipmozoOrder(order.id, key, booking);
    await internationalAudit(
      req.actorId!,
      req.userId!,
      "shipmozo-book",
      order.id,
    );
    res.json({
      booked: true,
      awb: booking.awb,
      sellingTotal: price.sellingTotalMinor / 100,
      currency: price.currency,
    });
  }),
);
async function resolveShipmozoAssignment(
  client: Awaited<ReturnType<typeof shipmozoAccount>>["client"],
  response: unknown,
  providerOrderId: string,
) {
  const row = Array.isArray(response) ? response[0] : response;
  if (row?.order_id && String(row.order_id) !== providerOrderId)
    throw new AppError(502, "Shipmozo returned a different order reference");
  if (row?.awb_number || row?.shipping_details?.awb_number)
    return shipmozoAssignment(row);

  // The documented assignment response can acknowledge the service without an AWB.
  const detail = shipmozoOrderDetail(await client.call("detail", {}, providerOrderId), providerOrderId);
  if (!detail?.awb_number && !detail?.shipping_details?.awb_number)
    throw new AppError(409, "Shipmozo has not issued an AWB yet. Check the existing order in Courier responses.");
  return shipmozoAssignment(detail);
}

async function confirmShipmozoOrder(id: string, key: string, booking: any) {
  await db.transaction(async tx => {
    const order = (await tx.execute(sql`SELECT status,awb FROM wowshipping_international_orders
      WHERE id=${id}::uuid FOR UPDATE`)).rows[0];
    if (order?.status === "booked" && order.awb === booking.awb) return;
    const journal = await tx.query.platformSettings.findFirst({ where: eq(platformSettings.key, key) });
    const state = journal?.value as { state?: string; providerOrderId?: string } | undefined;
    const charge = (await tx.execute(sql`SELECT status,quote_id FROM wowshipping_international_charges
      WHERE order_id=${id}::uuid AND carrier='shipmozo' FOR UPDATE`)).rows[0];
    if (order?.status !== "booking_pending" || state?.state !== "pushed" ||
        state.providerOrderId !== booking.providerOrderId || charge?.status !== "reserved" ||
        charge.quote_id !== booking.quote.id)
      throw new AppError(409, "Booking details changed. Reload this order before confirming it.");
    await confirmInternationalCharge(tx, id);
    await tx.update(platformSettings)
      .set({
        value: { state: "booked", encrypted: sealInternational(JSON.stringify(booking), key) },
        updatedAt: new Date(),
      })
      .where(eq(platformSettings.key, key));
    await tx.execute(sql`UPDATE wowshipping_international_orders SET status='booked',
      awb=${booking.awb},courier_name=${String(booking.selectedOffer.name || "International courier")},
      courier_logo=(SELECT coalesce(b.logo_url,c.logo) FROM couriers c LEFT JOIN courier_brands b ON b.id=c.brand_id
        WHERE c.id=${booking.pricing.courierId}::uuid LIMIT 1),updated_at=now() WHERE id=${id}::uuid`);
  });
}

export async function checkPendingShipmozoOrder(id: string, actor: string) {
  const [order] = await rows(
    sql`SELECT id,user_id FROM wowshipping_international_orders
        WHERE id=${id}::uuid AND carrier='shipmozo' AND status='booking_pending'`,
  );
  if (!order) throw new AppError(409, "Only a pending Shipmozo order can be checked");
  const key = `shipmozo.international.${id}`;
  const journal = await db.query.platformSettings.findFirst({ where: eq(platformSettings.key, key) });
  const submission = journal?.value as { providerOrderId?: string; accountId?: string; encrypted?: string } | undefined;
  if (!submission?.providerOrderId)
    throw new AppError(409, "Shipmozo did not confirm an order reference. Check the booking responses.");
  const { client, account } = await shipmozoAccount();
  if (account.accountId !== submission.accountId)
    throw new AppError(409, "Restore the Shipmozo account used for this booking");
  client.responseObserver = observeBookingResponses("shipmozo", id, actor, ["detail"]);
  const detail = await client.call("detail", {}, submission.providerOrderId);
  const match = shipmozoOrderDetail(detail, submission.providerOrderId);
  if (!match) throw new AppError(502, "Shipmozo did not return the requested order reference");
  await internationalAudit(actor, order.user_id, "shipmozo-check-booking", id);
  const rawAwb = match.awb_number ?? match.shipping_details?.awb_number;
  const awb = rawAwb ? shipmozoAssignment(match).awb : null;
  let confirmed = false;
  if (awb && submission.encrypted) {
    const snapshot = JSON.parse(openInternational(submission.encrypted, key));
    const status = String(match.order_status || "").toUpperCase();
    if (status !== "CANCELLED" && status !== "CANCELED") {
      await confirmShipmozoOrder(id, key, { ...snapshot, awb, assignment: match });
      confirmed = true;
    }
  }
  return {
    providerOrderId: submission.providerOrderId,
    status: String(match.order_status || "Unknown"),
    awb,
    confirmed,
  };
}
shipmozoInternationalRouter.get(
  "/orders/:id/tracking",
  asyncHandler(async (req, res) => {
    res.json({
      tracking: await shipmozoInternationalTracking(req.userId!, req.params.id),
    });
  }),
);
shipmozoInternationalRouter.get(
  "/orders/:id/label",
  asyncHandler(async (req, res) => {
    res
      .type("pdf")
      .send(await shipmozoInternationalLabel(req.userId!, req.params.id));
  }),
);
for (const action of ["pickup", "cancel"] as const)
  shipmozoInternationalRouter.post(
    `/orders/:id/${action}`,
    asyncHandler(async (req, res) => {
      requireLiveCourierBooking();
      const booking = await shipmozoBookingFor(req.userId!, req.params.id);
      if (
        action === "pickup" &&
        booking.selectedOffer?.pickups_automatically_scheduled === "YES"
      ) {
        res.json({ success: true, automaticallyScheduled: true });
        return;
      }
      const result = await (
        await shipmozoAccount()
      ).client.call(action, {
        order_id: booking.providerOrderId,
        ...(action === "cancel" ? { awb_number: booking.awb } : {}),
      });
      if (action === "cancel")
        await db.execute(
          sql`UPDATE wowshipping_international_orders SET status='cancelled',updated_at=now() WHERE id=${req.params.id}::uuid AND user_id=${req.userId!}::uuid`,
        );
      res.json({ success: true, result });
    }),
  );
