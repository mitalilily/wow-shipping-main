import { BaseProvider, axios } from "./BaseProvider.js";
import type {
  ServiceabilityParams,
  ServiceabilityResult,
  OrderCreationParams,
  OrderCreationResult,
} from "../../types/provider.js";
import { externalUrls } from "../../config/externalUrls.js";
import { HTTP_TIMEOUT_SHORT, HTTP_TIMEOUT_MEDIUM } from "../../config/constants.js";
import { shiprocketPaymentAmounts, verifyShiprocketPartialPayment } from "./shiprocketPayments.js";
import { shiprocketOrderPayload, shiprocketFailureMessage, isShiprocketFundingFailure, shiprocketShipmentState, findShiprocketCreatedOrder, shiprocketDeliveryPayload, shiprocketDeliveryMatches, shiprocketPendingOrder, shiprocketPendingDetailsMatch, shiprocketImmutableFingerprint, shiprocketValidationFields } from "./shiprocketBooking.js";

/**
 * Shiprocket aggregator integration.
 *
 * API reference: https://apidocs.shiprocket.in/
 *
 * Auth is email/password → JWT (Bearer). The token is valid for ~240h (10 days);
 * we cache it for 9 days and refresh on expiry / 401.
 *
 * Order creation is a two-step flow:
 *   1. POST /orders/create/adhoc  → returns { order_id, shipment_id }
 *   2. POST /courier/assign/awb   → assigns a courier + AWB to the shipment
 * Pickup is then requested via /courier/generate/pickup.
 *
 * Note: Shiprocket bills against a *registered pickup location nickname*, not an
 * inline pickup address. The nickname is read from `metaData.pickupLocation`
 * (falling back to the pickup contact name); it must already exist in the
 * Shiprocket dashboard / be created via /settings/company/addpickup.
 */
const TOKEN_TTL_MS = 9 * 24 * 60 * 60 * 1000;

/**
 * Does this pickup rejection just mean "one is already scheduled"?
 *
 * Shiprocket raises pickups per courier + pickup location + date, so the second
 * shipment a seller manifests from the same location is answered with an
 * already-exists message (sometimes as `pickup_status: 0`, sometimes a 4xx).
 * That is the state the manifest was asking for — treating it as a failure
 * would leave the order sitting in "booked" while the courier is on its way.
 */
function isAlreadyScheduled(message: string): boolean {
  const m = (message || "").toLowerCase();
  return (
    m.includes("already") &&
    (m.includes("pickup") || m.includes("scheduled") || m.includes("requested") || m.includes("generated"))
  );
}

/**
 * Turn Shiprocket's add-pickup rejection into a sentence a seller can act on.
 *
 * The 422 body packs field errors into `message` as a JSON *string*, e.g.
 * `"{\"address\":[\"Address line 1 should have House no / Flat no / Road no.\"]}"`.
 * Anything that doesn't parse is returned as-is.
 */
function describeAddPickupError(message: unknown): string {
  if (typeof message !== "string" || !message.trim()) return "";
  try {
    const parsed = JSON.parse(message);
    if (parsed && typeof parsed === "object") {
      const messages = Object.values(parsed as Record<string, unknown>)
        .flatMap((v) => (Array.isArray(v) ? v : [v]))
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0);
      if (messages.length) return messages.join(" ");
    }
  } catch {
    // Not JSON — fall through and use the message verbatim.
  }
  return message;
}

export class ShiprocketProvider extends BaseProvider {
  get displayName(): string {
    return `Shiprocket:${this.accountName}`;
  }

  /** Login and cache the JWT. Returns null if creds missing or login fails. */
  private async getToken(): Promise<string | null> {
    const cached = this.getCachedToken();
    if (cached) return cached;

    const creds = await this.getCredentials();
    // The admin UI may store the login id under either `email` or `username`
    // (the field key depends on how the credential field was created), so
    // accept both — Shiprocket's login API expects it as `email`.
    const email = creds?.email || creds?.username;
    if (!email || !creds?.password) {
      this.log("warn", "No email/password configured — cannot authenticate");
      return null;
    }

    try {
      const { data } = await axios.post(
        externalUrls.shiprocket.login,
        { email, password: creds.password },
        { timeout: HTTP_TIMEOUT_SHORT },
      );

      const token = data?.token as string | undefined;
      if (!token) {
        this.log("warn", `Login failed: ${data?.message || "no token in response"}`);
        return null;
      }

      this.setCachedToken(token, TOKEN_TTL_MS);
      this.log("info", "JWT token obtained and cached");
      return token;
    } catch (err) {
      this.log("error", `Login request failed — ${this.formatError(err)}`);
      return null;
    }
  }

  private authHeaders(token: string) {
    return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  }

  async checkServiceability(params: ServiceabilityParams): Promise<ServiceabilityResult> {
    const start = Date.now();
    try {
      const token = await this.getToken();
      if (!token) {
        this.log("warn", "No token available — marking not serviceable");
        return this.serviceabilityResult(false);
      }

      const isCod = params.paymentType === "cod";
      this.log("info", `Checking serviceability ${params.origin} → ${params.destination} (${params.paymentType})`);

      const { data } = await axios.get(externalUrls.shiprocket.serviceability, {
        headers: this.authHeaders(token),
        params: {
          pickup_postcode: params.origin,
          delivery_postcode: params.destination,
          // Shiprocket expects weight in KG.
          weight: (params.weight / 1000).toFixed(2),
          cod: isCod ? 1 : 0,
          declared_value: params.orderAmount ?? 0,
        },
        timeout: HTTP_TIMEOUT_SHORT,
      });

      const couriers =
        (data?.data?.available_courier_companies as Array<Record<string, unknown>> | undefined) ?? [];
      const serviceable = couriers.length > 0;

      this.log(
        "info",
        `${params.origin} → ${params.destination} → ${serviceable ? `SERVICEABLE (${couriers.length} couriers)` : "NOT SERVICEABLE"} (${Date.now() - start}ms)`,
      );

      return this.serviceabilityResult(serviceable, {
        serviceableCouriers: couriers
          .map((c) => c.courier_name as string)
          .filter(Boolean),
      });
    } catch (err) {
      if (this.isUnauthorized(err)) {
        this.clearCachedToken();
        this.log("warn", `Token expired (401) — cleared cache (${Date.now() - start}ms)`);
      } else {
        this.log("error", `Serviceability check FAILED — ${this.formatError(err)} (${Date.now() - start}ms)`);
      }
      return this.serviceabilityResult(false);
    }
  }

  /** Read-only maintenance verification. Never creates, updates or assigns an AWB. */
  async inspectPendingOrder(orderId: string, shipmentId: string, reference: string): Promise<any | null> {
    const token = await this.getToken();
    if (!token) throw new Error("Provider authentication unavailable");
    const response = await axios.get(`${externalUrls.shiprocket.baseUrl}/orders/show/${encodeURIComponent(orderId)}`, { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM });
    return shiprocketPendingOrder(response.data, orderId, shipmentId, reference);
  }

  /** Address repair ONLY. Caller holds claim and supplies a trusted original baseline. */
  async correctPendingDelivery(params: OrderCreationParams, orderId: string, shipmentId: string, immutableFingerprint: string): Promise<{ success: boolean; error?: string }> {
    if (!immutableFingerprint || shiprocketImmutableFingerprint(params) !== immutableFingerprint) return { success: false, error: "Original shipment/phone baseline could not be verified. Contact support before editing this shipment." };
    const token = await this.getToken();
    if (!token) throw new Error("Provider authentication unavailable");
    const readOrder = async () => {
      const response = await axios.get(`${externalUrls.shiprocket.baseUrl}/orders/show/${encodeURIComponent(orderId)}`, { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM });
      const order = shiprocketPendingOrder(response.data, orderId, shipmentId, params.orderId);
      return order && shiprocketPendingDetailsMatch(order, params, true) ? order : null;
    };
    let remote = await readOrder();
    if (!remote) return { success: false, error: "Existing order identity, amount or unassigned status could not be verified. Contact support before retrying." };
    if (!shiprocketDeliveryMatches(remote, params, true)) {
      // A timeout retains the old fingerprint. The next retry reads first.
      const response = await axios.post(`${externalUrls.shiprocket.baseUrl}/orders/address/update`, shiprocketDeliveryPayload(params, orderId), { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM });
      remote = await readOrder();
      if (!remote || !shiprocketDeliveryMatches(remote, params, true)) return { success: false, error: `Address correction was not confirmed. ${shiprocketFailureMessage(response.data)}. No new shipment was created.` };
    }
    const latest = await axios.get(`${externalUrls.shiprocket.baseUrl}/shipments/${encodeURIComponent(shipmentId)}`, { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM });
    const verified = shiprocketShipmentState(latest.data, shipmentId);
    if (!verified.valid || verified.cancelled || verified.awb) return { success: false, error: "Shipment changed during address verification. Contact support before retrying." };
    return { success: true };
  }

  /** Guarded in-place migration of an old, unassigned invoice-total COD draft.
   * Never creates/cancels a shipment, assigns AWB, or touches seller money.
   * The caller must own the booking claim (or hold its row lock in backfill).
   */
  async repairPendingCollectable(params: OrderCreationParams, orderId: string, shipmentId: string,
    immutableFingerprint: string, apply = false) {
    const payment = shiprocketPaymentAmounts(params);
    const blocked = (error: string) => ({ success: false as const, action: "blocked", error });
    if (!payment.partial || !immutableFingerprint || shiprocketImmutableFingerprint(params) !== immutableFingerprint)
      return blocked("Original pending shipment payment/product/phone baseline could not be verified");
    const token = await this.getToken();
    if (!token) return blocked("Provider authentication unavailable");
    const read = async () => {
      const response = await axios.get(`${externalUrls.shiprocket.baseUrl}/orders/show/${encodeURIComponent(orderId)}`,
        { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM });
      return shiprocketPendingOrder(response.data, orderId, shipmentId, params.orderId);
    };
    const before = await read();
    if (!before || !shiprocketPendingDetailsMatch(before, params, true) || !shiprocketDeliveryMatches(before, params, true))
      return blocked("Pending order identity, products, package or delivery changed; no payment update was sent");
    const verified = verifyShiprocketPartialPayment(before, params, orderId, shipmentId);
    if (verified) return { success: true as const, action: "unchanged", verification: verified };
    // Only the specifically identified legacy invoice-total case is eligible.
    // Unexpected totals/advance values are not normalized away.
    if (Math.round(Number(before.total) * 100) !== Math.round(payment.invoice * 100) ||
        Math.round(Number(before.net_total) * 100) !== Math.round(payment.invoice * 100) ||
        (before.partial_cod_collected != null && Number(before.partial_cod_collected) !== 0) ||
        (before.partial_cod_value != null && Number(before.partial_cod_value) !== 0))
      return blocked("Remote payment split is unexpected; support reconciliation is required");
    const shipment = await axios.get(`${externalUrls.shiprocket.baseUrl}/shipments/${encodeURIComponent(shipmentId)}`,
      { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM });
    const state = shiprocketShipmentState(shipment.data, shipmentId);
    if (!state.valid || state.cancelled || state.awb) return blocked("Shipment is no longer safely unassigned");
    if (!apply) return { success: true as const, action: "would_update", beforeTotal: payment.invoice, afterTotal: payment.collectable };
    try {
      // Unlike address/update, update/adhoc resolves the original merchant
      // reference. The numeric provider ID above is only for identity/read-back.
      await axios.post(`${externalUrls.shiprocket.baseUrl}/orders/update/adhoc`,
        shiprocketOrderPayload(params),
        { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM });
    } catch (error) {
      const response = (error as any)?.response;
      if (response?.status && response.status < 500) {
        const fields = shiprocketValidationFields(response.data);
        return blocked(`Courier rejected the pending payment correction: ${this.formatError(error)}${fields.length ? `; Invalid fields: ${fields.join(", ")}` : ""}`);
      }
      throw error; // May have applied: retain checkpoint, read first next time.
    }
    const after = await read();
    const verification = after && shiprocketPendingDetailsMatch(after, params) && shiprocketDeliveryMatches(after, params, true)
      ? verifyShiprocketPartialPayment(after, params, orderId, shipmentId) : null;
    if (!verification || verification.mode !== "normal_cod_collectable")
      return blocked("Courier did not confirm the corrected collectable amount. Original shipment retained; no AWB assigned");
    return { success: true as const, action: "updated", beforeTotal: payment.invoice, afterTotal: payment.collectable, verification };
  }

  async createOrder(params: OrderCreationParams): Promise<OrderCreationResult> {
    const start = Date.now();
    let shipmentId = params.booking?.shipmentId;
    let providerOrderId = params.booking?.providerOrderId;
    let orderData: any = params.booking?.orderData;
    let paymentVerification: ReturnType<typeof verifyShiprocketPartialPayment> = null;
    const legacyPending = !!shipmentId && params.booking?.payloadVersion === 1;
    const priorMutationPossible = !!shipmentId || (!!params.booking && params.booking.phase !== "not_started");
    let stage: "preflight" | "create" | "assign" | "reconcile" | "address" | "payment" = "preflight";
    try {
      const payment = shiprocketPaymentAmounts(params);
      const token = await this.getToken();
      if (!token) {
        this.log("error", "[createOrder] No token available — aborting");
        return this.orderResult({ success: false, error: "No token available", bookingState: shipmentId ? "awb_pending" : priorMutationPossible ? "unknown" : "rejected" });
      }

      this.log("info", "[createOrder] ========== START ==========");
      this.log("info", `[createOrder] orderId: ${params.orderId}`);

      if (!shipmentId && params.booking && params.booking.phase !== "not_started") {
        // A create request may have reached Shiprocket before its response was
        // saved. Never issue a second create; support must reconcile by reference.
        stage = "reconcile";
        const response = await axios.get(`${externalUrls.shiprocket.baseUrl}/orders`, { headers: this.authHeaders(token), params: { filter_by: "channel_order_id", filter: params.orderId, per_page: 100 }, timeout: HTTP_TIMEOUT_MEDIUM });
        const recovered = findShiprocketCreatedOrder(response.data, params.orderId);
        if (!recovered) return this.orderResult({ success: false, bookingState: "unknown", error: "Booking confirmation requires reconciliation before another order can be created" });
        shipmentId = recovered.shipmentId; providerOrderId = recovered.orderId; orderData = recovered.orderData;
        await params.booking.created(providerOrderId, shipmentId, orderData);
      }
      if (shipmentId) {
        stage = "reconcile";
        const { data } = await axios.get(`${externalUrls.shiprocket.baseUrl}/shipments/${encodeURIComponent(shipmentId)}`, { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM });
        const state = shiprocketShipmentState(data, shipmentId);
        if (!state.valid || state.cancelled) return this.orderResult({ success: false, bookingState: "unknown", providerOrderId, shipmentId, error: "Existing shipment is unavailable or cancelled; reconciliation is required" });
        if (state.awb) {
          if (params.booking?.recoveryRequired) return this.orderResult({ success: false, bookingState: "unknown", providerOrderId, shipmentId, error: "An AWB already exists. Shipment details cannot be changed; contact support to reconcile this booking." });
          if (state.courierId && params.metaData?.courierId != null && state.courierId !== String(params.metaData.courierId)) return this.orderResult({ success: false, bookingState: "unknown", providerOrderId, shipmentId, error: "Existing shipment courier differs from the selected courier; reconciliation is required" });
          if (payment.partial) {
            stage = "payment";
            if (providerOrderId) {
              const response = await axios.get(`${externalUrls.shiprocket.baseUrl}/orders/show/${encodeURIComponent(providerOrderId)}`, { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM });
              paymentVerification = verifyShiprocketPartialPayment(response.data?.data, params, providerOrderId, shipmentId, state.awb);
            }
            if (!paymentVerification) return this.orderResult({ success: false, bookingState: "unknown", paymentVerificationFailed: true, providerOrderId, shipmentId, error: "An AWB exists but the remaining COD amount could not be verified. Contact support; do not create another shipment." });
          }
          return this.orderResult({ success: true, awb: state.awb, providerOrderId, shipmentId, rawResponse: { orderData, reconciledShipment: data, ...(paymentVerification ? { paymentVerification } : {}) } });
        }
        if (params.booking?.recoveryRequired) {
          if (!providerOrderId || !params.booking.recovered || !params.booking.immutableFingerprint) throw new Error("Pending shipment recovery checkpoint is incomplete");
          stage = "address";
          const correction = await this.correctPendingDelivery(params, providerOrderId, shipmentId, params.booking.immutableFingerprint);
          if (!correction.success) return this.orderResult({ success: false, bookingState: "awb_pending", providerOrderId, shipmentId, error: correction.error });
          await params.booking.recovered();
        }
      }
      if (!shipmentId) {
      // Shiprocket books against a *registered pickup-location nickname*, not an
      // inline address. Use the selected pickup address's nickname (preferred),
      // falling back to an explicit metaData override, then the contact name.
      const pickupLocation =
        params.pickup.nickname?.trim() ||
        (typeof params.metaData?.pickupLocation === "string" && params.metaData.pickupLocation) ||
        params.pickup.contactName;

      // Ensure the pickup location exists on Shiprocket before booking. This is
      // idempotent (a duplicate nickname resolves to alreadyExists=success), so
      // it safely covers addresses created before the auto-sync existed, or a
      // sync that failed — without it, /orders/create/adhoc rejects the order
      // with "Wrong Pickup location entered".
      const ensured = await this.registerPickupAddress({
        pickupLocation,
        name: params.pickup.contactName || pickupLocation,
        email: params.pickup.email || params.delivery.email || "",
        phone: params.pickup.phone || "",
        address: params.pickup.addressLine1 || "",
        address2: params.pickup.addressLine2 || undefined,
        city: params.pickup.city || "",
        state: params.pickup.state || "",
        country: params.pickup.country || "India",
        pincode: params.pickup.pincode || "",
      });
      if (!ensured.success) {
        this.log(
          "warn",
          `[createOrder] Could not ensure pickup location "${pickupLocation}" on Shiprocket — ${ensured.error}; proceeding anyway`,
        );
      }

      // ── Step 1: create the order ──────────────────────────────
      const payload = shiprocketOrderPayload(params);

      this.log("info", `[createOrder] payload: ${JSON.stringify(payload, null, 2)}`);

      await params.booking?.beforeCreate();
      stage = "create";
      const created = await axios.post(externalUrls.shiprocket.createOrder, payload, {
        headers: this.authHeaders(token),
        timeout: HTTP_TIMEOUT_MEDIUM,
      });
      orderData = created.data;

      this.log("info", `[createOrder] order response: ${JSON.stringify(orderData, null, 2)}`);

      shipmentId = orderData?.shipment_id ? String(orderData.shipment_id) : undefined;
      providerOrderId = orderData?.order_id ? String(orderData.order_id) : undefined;
      if (!shipmentId) {
        const errorMsg = orderData?.message || "Order creation failed (no shipment_id)";
        this.log("warn", `Order creation failed for ${params.orderId} — ${errorMsg} (${Date.now() - start}ms)`);
        return this.orderResult({ success: false, error: errorMsg, rawResponse: orderData, bookingState: "unknown" });
      }
      // Must succeed before AWB assignment. A crash/retry can now resume this shipment.
      await params.booking?.created(providerOrderId ?? shipmentId, shipmentId, orderData);
      }

      if (payment.partial) {
        // Durable order/shipment IDs were checkpointed above. A failure here
        // resumes this same shipment, never creates a replacement draft/AWB.
        stage = "payment";
        if (providerOrderId && shipmentId) {
          const response = await axios.get(`${externalUrls.shiprocket.baseUrl}/orders/show/${encodeURIComponent(providerOrderId)}`, { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM });
          paymentVerification = verifyShiprocketPartialPayment(response.data?.data, params, providerOrderId, shipmentId);
          if (!paymentVerification && legacyPending && params.booking?.immutableFingerprint) {
            const correction = await this.repairPendingCollectable(params, providerOrderId, shipmentId, params.booking.immutableFingerprint, true);
            if (correction.success && "verification" in correction) paymentVerification = correction.verification ?? null;
          }
        }
        if (!paymentVerification) return this.orderResult({ success: false, bookingState: "awb_pending", paymentVerificationFailed: true, providerOrderId, shipmentId,
          error: `Remaining COD amount of Rs. ${payment.collectable.toFixed(2)} was not confirmed by the courier. AWB assignment is paused; contact support. Do not create another shipment.` });
      }

      // ── Step 2: assign courier + AWB ──────────────────────────
      const awbBody: Record<string, unknown> = { shipment_id: shipmentId };
      // Optional explicit courier selection from the Courier document metadata.
      if (params.metaData?.courierId != null) awbBody.courier_id = params.metaData.courierId;

      await params.booking?.beforeAssign();
      stage = "assign";
      const { data: awbData } = await axios.post(externalUrls.shiprocket.assignAwb, awbBody, {
        headers: this.authHeaders(token),
        timeout: HTTP_TIMEOUT_MEDIUM,
      });

      this.log("info", `[createOrder] awb response: ${JSON.stringify(awbData, null, 2)}`);

      const awb =
        awbData?.response?.data?.awb_code ||
        awbData?.awb_code ||
        awbData?.data?.awb_code;

      const assigned = awbData?.response?.data ?? awbData?.data ?? awbData;
      const contradictory = (awbData?.awb_assign_status != null && Number(awbData.awb_assign_status) !== 1) ||
        !!assigned?.awb_assign_error || !!assigned?.error ||
        (assigned?.shipment_id != null && String(assigned.shipment_id) !== String(shipmentId)) ||
        (assigned?.courier_company_id != null && params.metaData?.courierId != null && String(assigned.courier_company_id) !== String(params.metaData.courierId));
      if (awb && contradictory) return this.orderResult({ success: false, providerOrderId, shipmentId, bookingState: "unknown",
        error: "Courier returned conflicting AWB assignment details. Reconcile this shipment before retrying; do not create a replacement.", rawResponse: { orderData, awbData } });

      if (!awb) {
        const errorMsg = shiprocketFailureMessage(awbData);
        this.log("warn", `AWB assignment failed for ${params.orderId} — ${errorMsg} (${Date.now() - start}ms)`);
        // Order exists on Shiprocket but has no AWB — surface so it can be retried/cancelled.
        return this.orderResult({
          success: false,
          providerOrderId: providerOrderId ? String(providerOrderId) : undefined,
          shipmentId: String(shipmentId),
          error: errorMsg,
          rawResponse: { orderData, awbData },
          bookingState: "awb_pending",
          fundingBlocked: isShiprocketFundingFailure(errorMsg),
        });
      }

      this.log("info", `Order ${params.orderId} created — AWB: ${awb}, shipment_id: ${shipmentId} (${Date.now() - start}ms)`);
      return this.orderResult({
        success: true,
        awb: String(awb),
        providerOrderId: String(providerOrderId ?? shipmentId),
        shipmentId: String(shipmentId),
        rawResponse: { orderData, awbData, ...(paymentVerification ? { paymentVerification } : {}) },
      });
    } catch (err) {
      if (this.isUnauthorized(err)) {
        this.clearCachedToken();
        this.log("warn", "[createOrder] Token expired (401) — cleared cache");
      }
      const response = (err as { response?: { status?: number; data?: unknown } })?.response;
      const fields = shiprocketValidationFields(response?.data);
      const message = `${this.formatError(err)}${fields.length ? `; Invalid fields: ${fields.join(", ")}` : ""}`;
      this.log("warn", `[createOrder] ${stage} failed: ${message}`);
      if (stage === "payment") return this.orderResult({ success: false, bookingState: "awb_pending", paymentVerificationFailed: true, providerOrderId, shipmentId,
        error: "The remaining COD amount could not be verified with the courier. Booking is paused; retry the same order or contact support. No replacement shipment was created." });
      const definitiveRejection = stage === "create" && !shipmentId && response?.status && [400,401,403,422].includes(response.status) && !/already|duplicate|exist/i.test(message);
      const bookingState = (stage === "preflight" && !priorMutationPossible) || definitiveRejection ? "rejected" : ["assign", "address"].includes(stage) && response?.status && response.status < 500 ? "awb_pending" : "unknown";
      return this.orderResult({ success: false, error: message, providerOrderId, shipmentId, rawResponse: { orderData, error: response?.data }, bookingState, fundingBlocked: isShiprocketFundingFailure(`${message} ${JSON.stringify(response?.data ?? {})}`) });
    }
  }

  async trackOrder(awb: string): Promise<Record<string, unknown> | null> {
    try {
      const token = await this.getToken();
      if (!token) return null;

      const { data } = await axios.get(`${externalUrls.shiprocket.trackAwb}/${awb}`, {
        headers: this.authHeaders(token),
        timeout: HTTP_TIMEOUT_MEDIUM,
      });
      return (data ?? null) as Record<string, unknown> | null;
    } catch (err) {
      if (this.isUnauthorized(err)) this.clearCachedToken();
      this.log("error", `Track FAILED for AWB=${awb} — ${this.formatError(err)}`);
      return null;
    }
  }

  /**
   * Read the provider's own shipment-commercial record. This is deliberately
   * separate from serviceability: a quote is not an expense. Shiprocket
   * exposes the applied/charged freight and RTO values against shipment id.
   */
  async getShipmentCommercials(shipmentId: string | number): Promise<Record<string, unknown> | null> {
    const normalized = String(shipmentId ?? "").trim();
    if (!normalized) return null;
    try {
      const token = await this.getToken();
      if (!token) return null;
      const { data } = await axios.get(`${externalUrls.shiprocket.baseUrl}/shipments/${encodeURIComponent(normalized)}`, {
        headers: this.authHeaders(token),
        timeout: HTTP_TIMEOUT_MEDIUM,
      });
      return (data?.data ?? data ?? null) as Record<string, unknown> | null;
    } catch (err) {
      if (this.isUnauthorized(err)) this.clearCachedToken();
      this.log("warn", `Commercial lookup failed for shipment=${normalized} â€” ${this.formatError(err)}`);
      return null;
    }
  }

  /**
   * Submit an NDR action to Shiprocket.
   *
   * Shiprocket uses different action values from our internal order status
   * names and requires comments for every action. A 202 response means
   * Shiprocket accepted the request for processing; the courier tracking feed
   * remains the source of truth for the subsequent shipment status.
   */
  async ndrAction(
    awb: string,
    params: {
      action: string;
      remarks?: string;
      rescheduledDate?: string;
      updatedPhone?: string;
      updatedAddress?: string;
    },
  ): Promise<{ success: boolean; error?: string }> {
    const normalizedAwb = String(awb || "").trim();
    if (!normalizedAwb) return { success: false, error: "Missing AWB for Shiprocket NDR action" };

    const token = await this.getToken();
    if (!token) return { success: false, error: "No Shiprocket token available" };

    const actionMap: Record<string, string> = {
      reattempt: "re-attempt",
      rto: "return",
      reschedule: "re-attempt",
    };
    const action = actionMap[params.action];
    if (!action) return { success: false, error: `Unsupported Shiprocket NDR action: ${params.action}` };

    const payload: Record<string, unknown> = {
      action,
      comments: params.remarks?.trim() || `WOW Shipping NDR action: ${params.action}`,
    };
    if (params.updatedPhone) payload.phone = params.updatedPhone;
    if (params.updatedAddress) payload.address1 = params.updatedAddress;
    if (params.rescheduledDate) payload.deferred_date = params.rescheduledDate;

    try {
      const { data } = await this.loggedPost(
        "ndrAction",
        `${externalUrls.shiprocket.ndrAction}/${encodeURIComponent(normalizedAwb)}/action`,
        payload,
        { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM },
      );

      if (data?.success === false || data?.status === false) {
        const error = data?.message || data?.error || data?.status || "Shiprocket rejected NDR action";
        this.log("warn", `Shiprocket rejected NDR action for AWB=${normalizedAwb} — ${String(error)}`);
        return { success: false, error: String(error) };
      }

      this.log("info", `Shiprocket accepted NDR action "${action}" for AWB=${normalizedAwb}`);
      return { success: true };
    } catch (err) {
      if (this.isUnauthorized(err)) this.clearCachedToken();
      const error = this.formatError(err);
      this.log("error", `Shiprocket NDR action FAILED for AWB=${normalizedAwb} — ${error}`);
      return { success: false, error };
    }
  }

  /**
   * The carrier's own label PDF for a shipment.
   *
   * Needed by carriers that will not accept a label we draw — Amazon Shipping,
   * whose hubs sort on a routing block only Amazon fills in. Two steps:
   *   1. POST /courier/generate/label { shipment_id: [id] } → { label_url }
   *   2. download that URL (it is a plain, unauthenticated S3-style link)
   *
   * `label_created: 0` is Shiprocket's "not yet / not possible" answer and
   * carries the reason in `response`. Every failure path returns null — the
   * document layer turns that into an error for the seller rather than quietly
   * substituting a house label, which is the whole point of fetching this.
   */
  async fetchLabelPdf(
    awb: string,
    opts: { shipmentId?: string | null; labelUrl?: string | null } = {},
  ): Promise<Buffer | null> {
    const start = Date.now();
    let url = (opts.labelUrl ?? "").trim() || null;

    if (!url) {
      const shipmentId = (opts.shipmentId ?? "").trim();
      if (!shipmentId) {
        // Same root cause as a pickup with no shipment id: the booking response
        // was never persisted. Say so plainly — it is fixable by re-booking.
        this.log(
          "error",
          `[fetchLabelPdf] AWB=${awb} — no shipment_id saved for this order, so no carrier label can be generated. Re-book or backfill metadata.providerShipmentId.`,
        );
        return null;
      }

      try {
        const token = await this.getToken();
        if (!token) {
          this.log("error", `[fetchLabelPdf] No token available — cannot fetch the carrier label for AWB=${awb}`);
          return null;
        }

        const { data } = await this.loggedPost(
          "fetchLabelPdf",
          externalUrls.shiprocket.generateLabel,
          { shipment_id: [Number(shipmentId) || shipmentId] },
          { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM },
        );

        url = typeof data?.label_url === "string" && data.label_url.trim() ? data.label_url.trim() : null;
        if (!url) {
          const reason = data?.response || data?.message || "no label_url in the response";
          this.log("warn", `[fetchLabelPdf] AWB=${awb} — label not generated: ${reason}`);
          return null;
        }
      } catch (err) {
        if (this.isUnauthorized(err)) this.clearCachedToken();
        this.log("error", `[fetchLabelPdf] AWB=${awb} — label API failed: ${this.formatError(err)}`);
        return null;
      }
    }

    try {
      const res = await axios.get<ArrayBuffer>(url, {
        responseType: "arraybuffer",
        timeout: HTTP_TIMEOUT_MEDIUM,
      });
      const buffer = Buffer.from(res.data);
      // An expired link that 200s an HTML error page would otherwise be handed
      // to the seller as a "label". Real PDFs start with %PDF.
      if (!buffer.subarray(0, 5).toString("latin1").startsWith("%PDF")) {
        this.log("warn", `[fetchLabelPdf] AWB=${awb} — ${url} did not return a PDF (${buffer.length} bytes)`);
        return null;
      }
      this.log(
        "info",
        `[fetchLabelPdf] AWB=${awb} — carrier label fetched, ${buffer.length} bytes (${Date.now() - start}ms)`,
      );
      return buffer;
    } catch (err) {
      this.log("error", `[fetchLabelPdf] AWB=${awb} — could not download ${url}: ${this.formatError(err)}`);
      return null;
    }
  }

  async cancelOrder(awb: string): Promise<{ success: boolean; error?: string }> {
    try {
      const token = await this.getToken();
      if (!token) return { success: false, error: "No token available" };

      // Shiprocket cancels by AWB via the courier cancel endpoint.
      const { data } = await this.loggedPost(
        "cancelOrder",
        `${externalUrls.shiprocket.baseUrl}/orders/cancel/shipment/awbs`,
        { awbs: [awb] },
        { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM },
      );

      if (data?.status_code && data.status_code !== 200) {
        const msg = data?.message || "Cancel failed";
        this.log("error", `Cancel rejected — AWB=${awb} — ${msg}`);
        return { success: false, error: String(msg) };
      }

      this.log("info", `Order cancelled — AWB: ${awb}`);
      return { success: true };
    } catch (err) {
      if (this.isUnauthorized(err)) this.clearCachedToken();
      this.log("error", `Cancel FAILED for AWB=${awb} — ${this.formatError(err)}`);
      return { success: false, error: this.formatError(err) };
    }
  }

  /**
   * Register a pickup location (warehouse) on the Shiprocket account via
   * POST /settings/company/addpickup.
   *
   * Shiprocket bills against a registered pickup *nickname* (`pickup_location`),
   * so every pickup address created in our app must be mirrored here for booking
   * to succeed. The nickname must be unique on the Shiprocket account — if it
   * already exists Shiprocket rejects it, which we treat as a soft success
   * (the location is already registered, which is the desired end state).
   *
   * Returns { success, alreadyExists?, error? }. Fire-and-forget from the caller.
   */
  async registerPickupAddress(params: {
    pickupLocation: string; // the unique nickname Shiprocket bills against
    name: string;
    email: string;
    phone: string;
    address: string;
    address2?: string;
    city: string;
    state: string;
    country?: string;
    pincode: string;
  }): Promise<{ success: boolean; alreadyExists?: boolean; error?: string }> {
    try {
      const token = await this.getToken();
      if (!token) return { success: false, error: "No token available" };

      // Shiprocket wants a bare 10-digit phone.
      const phone = (params.phone || "").replace(/\D/g, "").slice(-10);

      const payload = {
        pickup_location: params.pickupLocation,
        name: params.name,
        email: params.email,
        phone,
        address: params.address,
        address_2: params.address2 || "",
        city: params.city,
        state: params.state,
        country: params.country || "India",
        pin_code: params.pincode,
      };

      const { data } = await this.loggedPost(
        "registerPickupAddress",
        externalUrls.shiprocket.addPickupLocation,
        payload,
        { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM },
      );

      // Success shape: { success: true, address: { ... } } (or pickup_id present).
      const ok = data?.success === true || data?.address != null || data?.pickup_id != null;
      if (ok) {
        this.log("info", `Pickup location "${params.pickupLocation}" registered on Shiprocket`);
        return { success: true };
      }

      const msg = describeAddPickupError(data?.message) || "Add pickup failed";
      this.log("warn", `registerPickupAddress "${params.pickupLocation}" — ${msg}`);
      return { success: false, error: msg };
    } catch (err) {
      if (this.isUnauthorized(err)) this.clearCachedToken();
      const resp = (err as { response?: { status?: number; data?: { message?: string } } })?.response;
      const raw = resp?.data?.message || "";
      // A duplicate nickname comes back as a 422 with an "already"/"exists" message.
      if (resp?.status === 422 && /already|exist/i.test(raw)) {
        this.log("info", `Pickup location "${params.pickupLocation}" already registered on Shiprocket — skipping`);
        return { success: true, alreadyExists: true };
      }
      // Field validation rejections (e.g. "Address line 1 should have House no /
      // Flat no / Road no.") also arrive as a 422, with the field errors packed
      // into `message` as a JSON string. Unwrap them — this text is shown to the
      // seller, and the raw blob is unreadable.
      const described = resp?.status === 422 ? describeAddPickupError(raw) : "";
      const error = described || this.formatError(err);
      this.log("error", `registerPickupAddress FAILED for "${params.pickupLocation}" — ${error}`);
      return { success: false, error };
    }
  }

  async requestPickup(
    awb: string,
    params: { pickupDate?: string; pickupTime?: string; pickupLocation?: string; shipmentId?: string },
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const token = await this.getToken();
      if (!token) return { success: false, error: "No token available" };

      // Shiprocket schedules pickup by shipment_id, not AWB. It is persisted at
      // booking (metadata.providerShipmentId → params.shipmentId). If it is
      // missing the pickup genuinely CANNOT be scheduled — fail loudly instead
      // of silently reporting success, which used to mark the order "manifested"
      // while Shiprocket still had it sitting in "ready to ship".
      const shipmentId = params.shipmentId;
      if (!shipmentId) {
        const msg = `Cannot schedule Shiprocket pickup for AWB=${awb} — no shipment_id was saved for this order. Re-book or backfill metadata.providerShipmentId.`;
        this.log("error", msg);
        return { success: false, error: msg };
      }

      const { data } = await this.loggedPost(
        "requestPickup",
        externalUrls.shiprocket.generatePickup,
        { shipment_id: [shipmentId] },
        { headers: this.authHeaders(token), timeout: HTTP_TIMEOUT_MEDIUM },
      );

      // pickup_status === 0 means Shiprocket rejected it — unless the rejection
      // is "there is already a pickup for this shipment", which is exactly the
      // state we were asking for.
      if (data?.pickup_status === 0) {
        const msg = String(data?.message || "Pickup request failed");
        if (isAlreadyScheduled(msg)) {
          this.log("info", `Pickup already scheduled — shipment_id: ${shipmentId} — ${msg}`);
          return { success: true };
        }
        this.log("error", `Pickup rejected — shipment_id: ${shipmentId} — ${msg}`);
        return { success: false, error: msg };
      }

      this.log("info", `Pickup requested — shipment_id: ${shipmentId} — status: ${data?.pickup_status ?? "?"}`);
      return { success: true };
    } catch (err) {
      if (this.isUnauthorized(err)) this.clearCachedToken();
      const error = this.formatError(err);
      // Shiprocket answers a repeat request with a 4xx rather than a body flag.
      // A pickup that already exists is a success for us: the seller manifested
      // this order, and the courier is coming for it.
      if (isAlreadyScheduled(error)) {
        this.log("info", `Pickup already scheduled for AWB=${awb} (shipment_id=${params.shipmentId ?? "?"}) — ${error}`);
        return { success: true };
      }
      this.log("error", `Pickup request FAILED for AWB=${awb} (shipment_id=${params.shipmentId ?? "?"}) — ${error}`);
      return { success: false, error };
    }
  }
}
