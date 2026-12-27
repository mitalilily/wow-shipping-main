import { eq, sql } from "drizzle-orm";
import { BaseProvider } from "./BaseProvider.js";
import type {
  OrderCreationParams,
  ServiceabilityParams,
  ServiceabilityResult,
} from "../../types/provider.js";
import { shipmozoAccount, shipmozoWarehouse } from "../shipmozoAccount.js";
import {
  ShipmozoClient,
  shipmozoArray,
  shipmozoAssignment,
} from "../shipmozo.js";
import { db } from "../../config/db.js";
import { orders, platformSettings } from "../../db/schema.js";
import { requireLiveCourierBooking } from "../liveBookingGate.js";
import { AppError } from "../../utils/AppError.js";
import { nonNegativeDecimal } from "../../utils/nonNegativeDecimal.js";

export function shipmozoRatePayload(p: ServiceabilityParams) {
  const dimensions = p.packages?.length
    ? p.packages.map((box) => ({
        no_of_box: 1,
        length: box.length,
        width: box.breadth,
        height: box.height,
      }))
    : [
        {
          no_of_box: 1,
          length: p.length || 10,
          width: p.breadth || 10,
          height: p.height || 10,
        },
      ];
  return {
    pickup_pincode: p.origin,
    delivery_pincode: p.destination,
    payment_type: p.paymentType.toUpperCase(),
    shipment_type: "FORWARD",
    order_amount: p.orderAmount ?? 0,
    type_of_package:
      p.orderType === "B2B" ? "B2B" : dimensions.length > 1 ? "MPS" : "SPS",
    rov_type: "ROV_OWNER",
    weight: p.weight,
    dimensions,
    ...(p.paymentType === "cod"
      ? { cod_amount: p.codAmount ?? p.orderAmount ?? 0 }
      : {}),
  };
}
export function shipmozoDomesticPayload(
  p: OrderCreationParams,
  warehouse: string,
) {
  const id = p.orderId.replace(/[^A-Za-z0-9]/g, "");
  if (!id || id.length > 20)
    throw new AppError(
      400,
      "Shipment reference must contain at most 20 letters/numbers",
    );
  if (
    !/^\d{10}$/.test(
      p.delivery.phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, ""),
    )
  )
    throw new AppError(400, "Enter a ten-digit recipient phone number");
  if (!p.products.length) throw new AppError(400, "Add shipment products");
  const packageCount = p.packages?.reduce((count, box) => count + Number(box.quantity ?? 1), 0) ?? 0;
  if (packageCount > 100 || !Number.isInteger(packageCount)) throw new AppError(400, "At most 100 valid boxes are allowed");
  const expandedPackages = p.packages?.flatMap((box) => Array.from({ length: Math.max(1, Math.floor(box.quantity ?? 1)) }, () => box));
  const type =
    p.orderType === "B2B"
      ? "B2B"
      : expandedPackages?.length && expandedPackages.length > 1
        ? "MPS"
        : "SPS";
  if (
    !Number.isFinite(p.weight) ||
    p.weight <= 0 ||
    p.weight > (type === "SPS" ? 70000 : 3000000)
  )
    throw new AppError(
      400,
      "Shipment weight exceeds the courier package limit",
    );
  for (const box of expandedPackages?.length
    ? expandedPackages
    : [{ length: p.length, breadth: p.breadth, height: p.height }])
    if (
      [box.length, box.breadth, box.height].some(
        (n) => !Number.isFinite(n) || n <= 0 || n > 2000,
      )
    )
      throw new AppError(400, "Complete valid package dimensions");
  if (p.orderAmount > 50000 && !p.invoices?.some((i) => i.ebn))
    throw new AppError(
      400,
      "Add the applicable GST e-waybill before booking this high-value shipment",
    );
  return {
    order_id: id,
    order_date: p.orderDate,
    consignee_name: p.delivery.name,
    consignee_phone: p.delivery.phone.replace(/\D/g, "").slice(-10),
    ...(p.delivery.email ? { consignee_email: p.delivery.email } : {}),
    consignee_address_line_one: p.delivery.addressLine1,
    ...(p.delivery.addressLine2
      ? { consignee_address_line_two: p.delivery.addressLine2 }
      : {}),
    consignee_pin_code: p.delivery.pincode,
    consignee_city: p.delivery.city,
    consignee_state: p.delivery.state,
    product_detail: p.products.map((v) => ({
      name: v.name,
      ...(v.sku ? { sku_number: v.sku } : {}),
      quantity: v.quantity,
      unit_price: v.unitPrice,
      ...(v.hsn ? { hsn: v.hsn } : {}),
      product_category: "Other",
    })),
    payment_type: p.paymentType.toUpperCase(),
    ...(p.paymentType === "cod" ? { cod_amount: p.codAmount } : {}),
    shipping_charges: p.shippingCharges ?? 0,
    weight_unit: "gm",
    weight: p.weight,
    length: p.length,
    width: p.breadth,
    height: p.height,
    warehouse_id: warehouse,
    type_of_package: type,
    ...(expandedPackages?.length
      ? {
          dimensions: expandedPackages.map((b) => ({
            no_of_box: 1,
            weight: b.weight * 1000,
            length: b.length,
            width: b.breadth,
            height: b.height,
          })),
        }
      : {}),
    ...(p.companyGst ? { gstin_number: p.companyGst } : {}),
    ...(p.invoices?.find((i) => i.ebn)
      ? { gst_ewaybill_number: p.invoices.find((i) => i.ebn)!.ebn }
      : {}),
  };
}
export class ShipmozoProvider extends BaseProvider {
  readonly displayName = "Shipmozo";
  private async client() {
    const { account, client } = await shipmozoAccount();
    if (account.accountId !== this.accountId)
      throw new AppError(409, "Courier belongs to another Shipmozo account");
    return client;
  }
  async checkServiceability(params: ServiceabilityParams): Promise<ServiceabilityResult> {
    try {
      const rates = shipmozoArray(
        await (await this.client()).call("rates", shipmozoRatePayload(params)),
      );
      return this.serviceabilityResult(rates.length > 0, {
        serviceableCouriers: rates
          .map((r) => r.name)
          .filter((n) => typeof n === "string"),
        liveQuotes: rates.flatMap((rate) => {
          const serviceId = String(rate.id ?? "").trim();
          const total = nonNegativeDecimal(rate.total_charges);
          const rto = nonNegativeDecimal(rate.rto_charges);
          const currency = rate.currency_code ?? rate.currency;
          if (!serviceId || !total || (currency && String(currency).toUpperCase() !== "INR")) return [];
          return [{ serviceId, total, ...(rto === null ? {} : { rto }) }];
        }),
      });
    } catch {
      return this.serviceabilityResult(false);
    }
  }
  async createOrder(params: OrderCreationParams) {
    requireLiveCourierBooking();
    let client: ShipmozoClient, rate: any;
    try {
      shipmozoDomesticPayload(params, "validation");
      client = await this.client();
      const rates = shipmozoArray(
        await client.call(
          "rates",
          shipmozoRatePayload({
            origin: params.pickup.pincode,
            destination: params.delivery.pincode,
            weight: params.weight,
            length: params.length,
            breadth: params.breadth,
            height: params.height,
            paymentType: params.paymentType,
            orderAmount: params.orderAmount,
            codAmount: params.codAmount,
            orderType: params.orderType,
            packages: params.packages,
          }),
        ),
      );
      rate = rates.find(
        (r) => String(r.id) === String(params.metaData?.courierId),
      );
      if (!rate)
        throw new AppError(
          409,
          "The selected courier no longer services this shipment. Refresh rates.",
        );
    } catch (error) {
      return this.orderResult({
        success: false,
        error: (error as Error).message,
        bookingState: "rejected",
      });
    }
    const key = `shipmozo.domestic.${params.orderId}`;
    // A mutation journal is persisted before creating warehouses or shipments.
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`,
      );
      if (
        await tx.query.platformSettings.findFirst({
          where: eq(platformSettings.key, key),
        })
      )
        throw new AppError(
          409,
          "This shipment already reached Shipmozo. Reconcile before retrying.",
        );
      await tx
        .insert(platformSettings)
        .values({
          key,
          value: {
            state: "submitting",
            accountId: this.accountId,
            reference: params.orderId,
            at: new Date().toISOString(),
          },
        });
    });
    const warehouse = await shipmozoWarehouse(
      client!,
      this.accountId,
      params.pickup,
    );
    const pushed = await client!.call(
      "push",
      shipmozoDomesticPayload(params, warehouse),
    );
    if (!pushed?.order_id)
      throw new AppError(
        502,
        "Shipmozo push confirmation is missing. Reconciliation is required.",
      );
    const providerOrderId = String(pushed.order_id);
    await db
      .update(platformSettings)
      .set({
        value: {
          state: "pushed",
          accountId: this.accountId,
          providerOrderId,
          reference: params.orderId,
        },
        updatedAt: new Date(),
      })
      .where(eq(platformSettings.key, key));
    const automatic = params.metaData?.autoAssign === true;
    const assignment = shipmozoAssignment(
      await client!.call(automatic ? "autoAssign" : "assign", {
        order_id: providerOrderId,
        ...(!automatic ? { courier_id: rate.id } : {}),
      }),
    );
    if (
      automatic &&
      ![
        assignment.data?.courier_company_service,
        assignment.data?.courier_company,
      ].some(
        (name) =>
          typeof name === "string" &&
          name.trim().toLowerCase() === String(rate.name).trim().toLowerCase(),
      )
    )
      throw new AppError(
        409,
        "Auto-assignment selected a different courier. Reconcile the existing AWB before continuing.",
      );
    await db
      .update(platformSettings)
      .set({
        value: {
          state: "booked",
          accountId: this.accountId,
          providerOrderId,
          awb: assignment.awb,
        },
        updatedAt: new Date(),
      })
      .where(eq(platformSettings.key, key));
    return this.orderResult({
      success: true,
      awb: assignment.awb,
      providerOrderId,
      shipmentId: providerOrderId,
      rawResponse: {
        assignment: assignment.data,
        pickups_automatically_scheduled: rate.pickups_automatically_scheduled,
        providerOrderId,
      },
    });
  }
  async trackOrder(awb: string) {
    return (await this.client()).call("tracking", { awb_number: awb });
  }
  async fetchLabelPdf(awb: string) {
    return (await this.client()).label(awb);
  }
  private async reference(awb: string) {
    const row = await db.query.orders.findFirst({ where: eq(orders.awb, awb) });
    const meta = row?.metadata as any;
    if (
      row?.serviceProvider !== "shipmozo" ||
      meta?.serviceProviderId !== this.accountId ||
      !meta?.providerOrderId
    )
      throw new AppError(404, "Owned Shipmozo shipment reference not found");
    return String(meta.providerOrderId);
  }
  async cancelOrder(awb: string) {
    requireLiveCourierBooking();
    try {
      await (
        await this.client()
      ).call("cancel", {
        order_id: await this.reference(awb),
        awb_number: awb,
      });
      return { success: true };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  }
  async requestPickup(awb: string, _params: any) {
    requireLiveCourierBooking();
    try {
      const reference = await this.reference(awb);
      const order = await db.query.orders.findFirst({
        where: eq(orders.awb, awb),
      });
      if (
        (order?.metadata as any)?.providerRawResponse
          ?.pickups_automatically_scheduled === "YES" ||
        (order?.metadata as any)?.rawResponse
          ?.pickups_automatically_scheduled === "YES"
      )
        return { success: true };
      await (await this.client()).call("pickup", { order_id: reference });
      return { success: true };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  }
  async ndrAction(awb: string, params: { action: string }) {
    requireLiveCourierBooking();
    const actions: Record<string, string> = {
      reattempt: "REATTEMPT",
      rto: "RETURN",
      return: "RETURN",
    };
    if (!actions[params.action])
      return {
        success: false,
        error: "Shipmozo supports reattempt or return only",
      };
    try {
      await this.reference(awb);
      await (
        await this.client()
      ).call("ndrAction", { action: actions[params.action] }, awb);
      return { success: true };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  }
}
