import axios, { AxiosError, type AxiosRequestConfig, type Method } from "axios";
import logger from "../../config/logger.js";
import { HTTP_TIMEOUT_SHORT } from "../../config/constants.js";
import {
  StoreIntegrationError,
  type StoreAdapter,
  type StoreContext,
  type StorePlatform,
  type NormalizedAddress,
} from "./types.js";

/**
 * Shared HTTP + logging plumbing for storefront adapters.
 *
 * Mirrors what BaseProvider does for couriers: every outbound call goes through
 * one traced request so a failed integration can be debugged from the logs —
 * with the hard rule that credentials never reach them. Header values for
 * Authorization / X-Shopify-Access-Token are replaced with "***" and request
 * bodies are only logged for non-credential endpoints.
 */
export abstract class BaseStoreAdapter implements Partial<StoreAdapter> {
  abstract readonly platform: StorePlatform;

  protected readonly ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  protected get tag(): string {
    return `[Store:${this.platform}:${this.ctx.storeUrl}]`;
  }

  /** Pull the human-readable complaint out of a store's error body. */
  protected static storeMessage(data: unknown): string | null {
    if (!data || typeof data !== "object") return null;
    const body = data as Record<string, unknown>;
    const raw = body.errors ?? body.error_description ?? body.message ?? body.error;
    if (typeof raw === "string") return raw.slice(0, 300);
    if (raw && typeof raw === "object") return JSON.stringify(raw).slice(0, 300);
    return null;
  }

  /** Never let a credential reach a log line. */
  protected static redactHeaders(headers: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      out[k] = /authorization|token|secret|signature|password/i.test(k) ? "***" : v;
    }
    return out;
  }

  /**
   * Perform an API call against the store. Throws StoreIntegrationError with a
   * code the UI can render: the store's 401/403 becomes `invalid_credentials`
   * (raised as HTTP 422 — see below), network failures become
   * `store_unreachable`.
   */
  protected async request<T>(opts: {
    method: Method;
    url: string;
    headers?: Record<string, string>;
    params?: Record<string, unknown>;
    data?: unknown;
    /** Skip logging the body (e.g. token exchange). */
    sensitive?: boolean;
    timeout?: number;
  }): Promise<{ data: T; headers: Record<string, string>; status: number }> {
    const config: AxiosRequestConfig = {
      method: opts.method,
      url: opts.url,
      headers: opts.headers,
      params: opts.params,
      data: opts.data,
      timeout: opts.timeout ?? HTTP_TIMEOUT_SHORT,
      validateStatus: () => true,
    };

    const started = Date.now();
    logger.info(
      `${this.tag} → ${opts.method} ${opts.url} ${JSON.stringify({
        params: opts.params ?? {},
        headers: BaseStoreAdapter.redactHeaders(opts.headers ?? {}),
      })}`,
    );

    let response;
    try {
      response = await axios.request<T>(config);
    } catch (err) {
      const axiosErr = err as AxiosError;
      logger.error(`${this.tag} ✗ ${opts.method} ${opts.url} — ${axiosErr.message}`);
      throw new StoreIntegrationError(
        502,
        "store_unreachable",
        `Could not reach the store at ${this.ctx.storeUrl}. Check that it is online and publicly accessible.`,
      );
    }

    const ms = Date.now() - started;
    if (response.status >= 200 && response.status < 300) {
      logger.info(`${this.tag} ← ${response.status} ${opts.method} ${opts.url} (${ms}ms)`);
      return {
        data: response.data,
        headers: (response.headers ?? {}) as Record<string, string>,
        status: response.status,
      };
    }

    const body = opts.sensitive ? "[redacted]" : JSON.stringify(response.data)?.slice(0, 600);
    logger.warn(`${this.tag} ← ${response.status} ${opts.method} ${opts.url} (${ms}ms) ${body}`);

    /**
     * Stores explain themselves in the body — Shopify in `errors`, WooCommerce
     * in `message`. Swallowing that and reporting only our own guess is how a
     * seller ends up staring at "rejected our credentials" when the store
     * actually said which permission was missing.
     */
    const storeMessage = BaseStoreAdapter.storeMessage(response.data);

    if (response.status === 401 || response.status === 403) {
      /**
       * 422, not 401. A 401 from our API means "your session with *us* is
       * dead", and the panel reacts to it by refreshing its token and, failing
       * that, logging the seller out. The store rejecting *its own* credentials
       * is an ordinary validation failure about the submitted form — it must
       * never cost the seller their session.
       */
      throw new StoreIntegrationError(
        422,
        "invalid_credentials",
        storeMessage
          ? `The store rejected the request: ${storeMessage}`
          : "The store rejected our credentials. Reconnect the store to continue.",
        response.status,
      );
    }
    if (response.status === 404) {
      throw new StoreIntegrationError(
        404,
        "store_unreachable",
        `The store endpoint was not found (${opts.url.replace(/\?.*$/, "")}). ` +
          `Check that the REST API is enabled on this store.`,
      );
    }
    if (response.status === 429) {
      throw new StoreIntegrationError(
        429,
        "sync_failed",
        "The store is rate-limiting us. Try again in a minute.",
      );
    }
    throw new StoreIntegrationError(
      502,
      "sync_failed",
      storeMessage
        ? `The store returned an error: ${storeMessage}`
        : `The store returned an error (HTTP ${response.status}).`,
    );
  }

  // ── Normalization helpers shared by all adapters ──

  protected static num(value: unknown): number {
    const n = typeof value === "number" ? value : Number(String(value ?? "").replace(/[^0-9.-]/g, ""));
    return Number.isFinite(n) ? n : 0;
  }

  protected static str(value: unknown): string {
    return value == null ? "" : String(value).trim();
  }

  /** Join whatever name parts the platform gives us. */
  protected static fullName(first?: unknown, last?: unknown, fallback?: unknown): string {
    const joined = [BaseStoreAdapter.str(first), BaseStoreAdapter.str(last)]
      .filter(Boolean)
      .join(" ")
      .trim();
    return joined || BaseStoreAdapter.str(fallback);
  }

  /**
   * Keep digits only and drop an Indian country code, matching what our order
   * validators accept. Non-Indian numbers are passed through digit-only.
   */
  protected static phone(value: unknown): string {
    const digits = BaseStoreAdapter.str(value).replace(/\D/g, "");
    if (digits.length > 10 && digits.startsWith("91")) return digits.slice(-10);
    return digits.length > 10 ? digits.slice(-10) : digits;
  }

  protected static address(parts: {
    name: string;
    phone?: unknown;
    email?: unknown;
    line1?: unknown;
    line2?: unknown;
    city?: unknown;
    state?: unknown;
    country?: unknown;
    pincode?: unknown;
    company?: unknown;
  }): NormalizedAddress {
    return {
      name: parts.name,
      phone: BaseStoreAdapter.phone(parts.phone),
      email: BaseStoreAdapter.str(parts.email) || undefined,
      addressLine1: BaseStoreAdapter.str(parts.line1),
      addressLine2: BaseStoreAdapter.str(parts.line2) || undefined,
      city: BaseStoreAdapter.str(parts.city),
      state: BaseStoreAdapter.str(parts.state),
      country: BaseStoreAdapter.str(parts.country) || "India",
      pincode: BaseStoreAdapter.str(parts.pincode).replace(/\s/g, ""),
      company: BaseStoreAdapter.str(parts.company) || undefined,
    };
  }

  /**
   * Cash-on-delivery detection across platforms.
   *
   * Gateway ids are inconsistent — WooCommerce core uses exactly `cod`, Indian
   * plugins use `cod_advanced`/`cod-fee`, Shopify labels it "Cash on Delivery
   * (COD)". Tokenising instead of a `\bcod\b` regex matters: `_` is a word
   * character, so `\b` never fires inside `cod_advanced`, and a naive
   * `(^|_)cod($|_)` misses the plain `cod` when other text is appended.
   *
   * Getting this wrong is expensive in both directions: a COD order imported as
   * prepaid ships with nothing to collect at the door.
   */
  protected static looksLikeCod(...values: Array<unknown>): boolean {
    const joined = values.map((v) => BaseStoreAdapter.str(v).toLowerCase()).join(" ");
    if (/cash.?on.?delivery/.test(joined)) return true;
    return joined
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .includes("cod");
  }

  protected static toDate(value: unknown): Date {
    const d = new Date(String(value ?? ""));
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }
}
