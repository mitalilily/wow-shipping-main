import axios, { AxiosError } from "axios";
import logger from "../../config/logger.js";
import type {
  ServiceabilityParams,
  ServiceabilityResult,
  OrderCreationParams,
  OrderCreationResult,
} from "../../types/provider.js";

/**
 * Coerce a courier error detail into a human-readable string. Couriers are
 * inconsistent: Delhivery returns arrays (`{ error: [...] }`), some return a
 * plain string, others a nested object. Returns undefined for empty/missing
 * values so the caller can fall through to the next candidate.
 */
function stringifyDetail(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value === "string") return value.trim() || undefined;
  if (Array.isArray(value)) {
    const parts = value.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).filter(Boolean);
    return parts.length > 0 ? parts.join("; ") : undefined;
  }
  return undefined;
}

/**
 * Stringify a request/response body for logging without ever throwing.
 * - Buffers/ArrayBuffers (arraybuffer responseType) are decoded to text/JSON.
 * - Circular structures fall back to String().
 * - Output is capped so a huge label/manifest response can't flood the logs.
 */
function safeJsonForLog(value: unknown, maxLen = 4000): string {
  let out: string;
  try {
    let v = value;
    if (Buffer.isBuffer(v) || v instanceof ArrayBuffer) {
      const text = Buffer.from(v as ArrayBuffer).toString("utf-8");
      try {
        v = JSON.parse(text);
      } catch {
        v = text;
      }
    }
    out = typeof v === "string" ? v : JSON.stringify(v, null, 2);
  } catch {
    out = String(value);
  }
  if (out == null) return String(value);
  return out.length > maxLen ? `${out.slice(0, maxLen)}… [truncated ${out.length - maxLen} chars]` : out;
}

interface CredentialBlock {
  fields?: Array<{ key: string; label: string; type: string; required: boolean }>;
  description?: string;
  values?: Record<string, string>;
}

interface B2bCredentialBlock extends CredentialBlock {
  sameAsB2c?: boolean;
}

export interface ServiceProviderCredentials {
  b2c?: CredentialBlock;
  b2b?: B2bCredentialBlock;
}

/**
 * Lean view of a `service_providers` row passed into every provider instance.
 * One row = one account; multiple rows can share a slug (multi-account per brand).
 */
export interface ProviderAccount {
  /** `service_providers.id` — uniquely identifies this account row. */
  id: string;
  /** `service_providers.slug` — the integration this account belongs to (e.g. "xpressbees"). */
  slug: string;
  /** Display name for logs and UI (e.g. "Xpressbees", "Expressbees-2"). */
  name: string;
  /** Parsed credentials JSON (b2c + b2b blocks). */
  credentials: ServiceProviderCredentials | null;
  /**
   * `service_providers.poll_tracking` — whether the tracking cron pulls this
   * account's status API. Off means the account is webhook-only.
   */
  pollTracking: boolean;
}

export type {
  ServiceabilityParams,
  ServiceabilityResult,
  OrderCreationParams,
  OrderCreationResult,
};

/**
 * Base class for all courier service providers.
 *
 * Each subclass is generic — it does not hardcode a slug. Provider instances
 * are constructed per `service_providers` row, so two accounts of the same
 * brand (e.g. two Xpressbees franchises) live as two independent instances
 * with their own credentials and token caches.
 */
export abstract class BaseProvider {
  /** Human-readable name for logging (subclass may include account name) */
  abstract readonly displayName: string;

  /** The account row this instance is bound to. */
  readonly account: ProviderAccount;

  constructor(account: ProviderAccount) {
    this.account = account;
  }

  // ── Convenience accessors ──

  get accountId(): string {
    return this.account.id;
  }

  /** Integration slug (e.g. "xpressbees"). */
  get slug(): string {
    return this.account.slug;
  }

  /** Account display name (e.g. "Expressbees-2"). */
  get accountName(): string {
    return this.account.name;
  }

  // ── Token cache (shared across all instances via static) ──
  // Keyed by `${className}:${accountId}` so:
  //   - two accounts under the same brand have independent tokens
  //   - B2B/B2C variant classes on the same account also don't collide

  private static tokenCache: Record<string, { token: string; expiresAt: number }> = {};

  private get tokenCacheKey(): string {
    return `${this.constructor.name}:${this.account.id}`;
  }

  protected getCachedToken(): string | null {
    const entry = BaseProvider.tokenCache[this.tokenCacheKey];
    if (entry && Date.now() < entry.expiresAt) return entry.token;
    return null;
  }

  protected setCachedToken(token: string, ttlMs: number): void {
    BaseProvider.tokenCache[this.tokenCacheKey] = { token, expiresAt: Date.now() + ttlMs };
  }

  protected clearCachedToken(): void {
    delete BaseProvider.tokenCache[this.tokenCacheKey];
  }

  // ── Credentials (read straight off the in-memory account row) ──
  // Kept async so existing `await this.getCredentials(...)` call sites need no churn.

  protected async getCredentials(businessType: "b2c" | "b2b" = "b2c"): Promise<Record<string, string> | null> {
    const creds = this.account.credentials;
    if (!creds) {
      this.log("warn", "Provider credentials missing");
      return null;
    }

    let vals: Record<string, string> | undefined;

    if (businessType === "b2b") {
      const b2bBlock = creds.b2b;
      // If sameAsB2c flag is set or B2B values are empty, fall back to B2C
      if (b2bBlock?.sameAsB2c || !b2bBlock?.values || Object.keys(b2bBlock.values).length === 0) {
        vals = creds.b2c?.values;
      } else {
        vals = b2bBlock.values;
      }
    } else {
      vals = creds.b2c?.values;
    }

    if (!vals || Object.keys(vals).length === 0) {
      this.log("warn", `No ${businessType.toUpperCase()} credentials configured`);
      return null;
    }

    return vals;
  }

  // ── Logging ──

  protected log(level: "debug" | "info" | "warn" | "error", message: string): void {
    logger[level](`[${this.displayName}] ${message}`);
  }

  /**
   * POST that logs the full request payload and the response (or error body).
   *
   * Use this for outbound courier calls we want a complete audit trail for —
   * e.g. pickup scheduling, where support needs to see exactly what we sent to
   * Shiprocket/Delhivery/Xpressbees and what came back. The endpoint URL and
   * JSON body are logged before the call; the HTTP status + response body after
   * (and on failure the error status + body, before the error is rethrown).
   *
   * Auth headers are deliberately NOT logged — tokens must not leak into logs.
   *
   * @param op   short label for the operation (e.g. "requestPickup")
   * @param url  endpoint being called
   * @param payload  request body (logged as pretty JSON)
   * @param config   axios config (headers/timeout) — passed through untouched
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  protected async loggedPost<T = any>(
    op: string,
    url: string,
    payload: unknown,
    config?: Parameters<typeof axios.post>[2],
  ): Promise<import("axios").AxiosResponse<T>> {
    this.log("info", `${op} → POST ${url}\n  payload: ${safeJsonForLog(payload)}`);
    try {
      const res = await axios.post<T>(url, payload, config);
      this.log("info", `${op} ← HTTP ${res.status}\n  response: ${safeJsonForLog(res.data)}`);
      return res;
    } catch (err) {
      if (err instanceof AxiosError) {
        const status = err.response?.status ?? "N/A";
        const body = this.parseResponseData(err.response?.data) ?? err.response?.data ?? err.message;
        this.log("error", `${op} ← HTTP ${status} (error)\n  response: ${safeJsonForLog(body)}`);
      } else {
        this.log("error", `${op} ← ${(err as Error).message}`);
      }
      throw err;
    }
  }

  // ── Error formatting ──

  protected formatError(err: unknown): string {
    if (err instanceof AxiosError) {
      const status = err.response?.status ?? "N/A";
      const data = this.parseResponseData(err.response?.data);
      // Some providers nest the detail (e.g. DTDC: { error: { message, reason } }).
      const nested =
        data && typeof data.error === "object" && data.error !== null
          ? (data.error as Record<string, unknown>)
          : null;
      // Ekart returns { description, message, severity } — prefer description for human-readable detail.
      // Delhivery's pickup/edit endpoints return errors as arrays — { error: [...] } or
      // { errors: [...] } — so check those before falling back to the generic axios message.
      const msg =
        (data?.description as string | undefined) ||
        (data?.message as string | undefined) ||
        (nested?.message as string | undefined) ||
        stringifyDetail(data?.error) ||
        stringifyDetail(data?.errors) ||
        stringifyDetail(data?.rmk) ||
        // Last resort: surface the raw body so a 400 is never opaque in the logs.
        (data ? JSON.stringify(data) : undefined) ||
        err.message;
      const reason = nested?.reason ? ` (${nested.reason})` : "";
      return `HTTP ${status} — ${msg}${reason}`;
    }
    return (err as Error).message;
  }

  /**
   * Safely parse response data that may be a Buffer/ArrayBuffer (from arraybuffer responseType)
   * or a plain object (from default JSON responseType).
   */
  private parseResponseData(data: unknown): Record<string, unknown> | null {
    if (!data) return null;
    if (Buffer.isBuffer(data) || data instanceof ArrayBuffer) {
      try {
        const text = Buffer.from(data as ArrayBuffer).toString("utf-8");
        return JSON.parse(text);
      } catch {
        return null;
      }
    }
    if (typeof data === "object") return data as Record<string, unknown>;
    return null;
  }

  /** Returns true if the error is a 401 — subclasses should clear token cache on this */
  protected isUnauthorized(err: unknown): boolean {
    return err instanceof AxiosError && err.response?.status === 401;
  }

  // ── Result helpers (stamp accountId + slug on every return) ──

  protected serviceabilityResult(
    serviceable: boolean,
    extra: Partial<Omit<ServiceabilityResult, "accountId" | "provider" | "serviceable">> = {},
  ): ServiceabilityResult {
    return {
      accountId: this.account.id,
      provider: this.account.slug,
      serviceable,
      ...extra,
    };
  }

  protected orderResult(
    fields: Omit<OrderCreationResult, "accountId" | "provider">,
  ): OrderCreationResult {
    return {
      accountId: this.account.id,
      provider: this.account.slug,
      ...fields,
    };
  }

  // ── Abstract methods (each provider must implement) ──

  abstract checkServiceability(params: ServiceabilityParams): Promise<ServiceabilityResult>;

  abstract createOrder(params: OrderCreationParams): Promise<OrderCreationResult>;

  // ── Optional methods (providers override if supported) ──

  /** Cancel a shipment by AWB. Returns success/error. */
  async cancelOrder(_awb: string): Promise<{ success: boolean; error?: string }> {
    this.log("warn", "No cancel API available — refusing local-only success");
    return { success: false, error: `Cancellation is not supported by ${this.account.name}` };
  }

  /** Take an NDR action (reattempt, reschedule, RTO). Returns success/error. */
  async ndrAction(
    _awb: string,
    _params: {
      action: string;
      remarks?: string;
      rescheduledDate?: string;
      updatedPhone?: string;
      updatedAddress?: string;
    },
  ): Promise<{ success: boolean; error?: string }> {
    this.log("warn", "No NDR action API available — refusing local-only success");
    return { success: false, error: `NDR actions are not supported for provider ${this.account.name}` };
  }

  /** Track a shipment by AWB. Returns raw tracking data or null. */
  async trackOrder(_awb: string): Promise<Record<string, unknown> | null> {
    this.log("info", "No tracking API available — skipping");
    return null;
  }

  /** Request pickup for a shipment. Returns success/error. */
  async requestPickup(
    _awb: string,
    _params: { pickupDate?: string; pickupTime?: string; pickupLocation?: string; shipmentId?: string },
  ): Promise<{ success: boolean; error?: string }> {
    this.log("info", "No separate pickup API — handled via order creation");
    return { success: true };
  }

  /**
   * The carrier's OWN label PDF for a shipment.
   *
   * Only carriers that refuse a label we draw need this — Amazon Shipping sorts
   * on a routing block only Amazon assigns, so our sheet is unusable at their
   * hub (see services/documents/courierLabel.ts). Providers that can hand one
   * back override this; the default null means "there is no carrier label to
   * print", never "print ours instead" — that decision belongs to the caller.
   *
   * @param _opts.shipmentId provider-side shipment id (metadata.providerShipmentId)
   * @param _opts.labelUrl   label URL already captured at booking, if any
   */
  async fetchLabelPdf(
    _awb: string,
    _opts: { shipmentId?: string | null; labelUrl?: string | null } = {},
  ): Promise<Buffer | null> {
    this.log("info", "No carrier-label API available — skipping");
    return null;
  }
}

export { axios, AxiosError };
