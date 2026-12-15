/**
 * ──────────────────────────────────────────────────────────────────────────
 *  EMAIL CONFIG — transport (SMTP) + sender identity + logo strategy.
 * ──────────────────────────────────────────────────────────────────────────
 *  Everything about *how* an email leaves the system lives here so the
 *  templates (config/notificationEvents.ts) stay pure markup and the mailer
 *  (services/mailer.ts) stays a thin send loop.
 *
 *  Transport priority:
 *    1. SMTP  — used whenever SMTP_HOST + SMTP_USER + SMTP_PASS are set.
 *               This is what lets the client send from *their own* mailbox
 *               (e.g. no-reply@theirdomain.com) instead of a shared sender.
 *    2. Brevo — HTTP API fallback, used only when SMTP is not configured.
 *
 *  Logo strategy (why the logo used to go missing):
 *    HTML emails can only show an image the recipient's mail client can fetch.
 *    A self-hosted <API_PUBLIC_URL>/assets/logo.png is unreachable from Gmail
 *    when the API runs on localhost or an undeployed domain, so the header
 *    rendered as a broken image. With SMTP we now embed the logo file *inside*
 *    the message as an inline (CID) attachment — it always renders, with no
 *    public hosting required.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { brand } from "./brand.js";

/** Directory of this module — dist/config at runtime, src/config under tsx. */
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

function env(key: string, fallback = ""): string {
  const v = process.env[key];
  return v && v.trim() ? v.trim() : fallback;
}

// ── SMTP transport ─────────────────────────────────────────────────────────

const smtpHost = env("SMTP_HOST");
const smtpUser = env("SMTP_USER");
const smtpPass = env("SMTP_PASS");
const smtpPort = Number(env("SMTP_PORT", "587"));

export const smtpConfig = {
  host: smtpHost,
  port: Number.isFinite(smtpPort) ? smtpPort : 587,
  /** Implicit TLS on 465; STARTTLS on 587/25. Override with SMTP_SECURE. */
  secure: env("SMTP_SECURE") ? env("SMTP_SECURE") === "true" : smtpPort === 465,
  /** Require STARTTLS unless using implicit TLS; internal relays may opt out. */
  requireTLS: env("SMTP_REQUIRE_TLS", "true") !== "false",
  user: smtpUser,
  pass: smtpPass,
  /** Set SMTP_ALLOW_SELF_SIGNED=true only for internal relays with a self-signed cert. */
  allowSelfSigned: env("SMTP_ALLOW_SELF_SIGNED") === "true",
  /** True when we have enough to open a connection. */
  enabled: Boolean(smtpHost && smtpUser && smtpPass),
} as const;

// ── Sender identity ────────────────────────────────────────────────────────

/**
 * The "From" the recipient sees. Defaults to EMAIL_FROM (brand config); when
 * that is blank we fall back to the SMTP login, which is the address most
 * providers accept without extra verification.
 */
export const sender = {
  address: brand.fromEmail || smtpConfig.user,
  name: brand.fromName || brand.name,
  /** Where replies go. Defaults to the support inbox, not the no-reply box. */
  replyTo: env("EMAIL_REPLY_TO", brand.supportEmail),
} as const;

/**
 * Providers such as Gmail / Outlook silently rewrite the From header when it
 * doesn't match the authenticated mailbox — the classic "I keep getting mail
 * from some other address" complaint. Surfaced at boot so it is fixable.
 */
export function getSenderMismatchWarning(): string | null {
  if (!smtpConfig.enabled || !smtpConfig.user || !sender.address) return null;
  if (sender.address.toLowerCase() === smtpConfig.user.toLowerCase()) return null;
  return (
    `EMAIL_FROM (${sender.address}) differs from SMTP_USER (${smtpConfig.user}). ` +
    `Most providers only allow sending as the authenticated mailbox or a verified ` +
    `alias — recipients may see ${smtpConfig.user} instead. Either set ` +
    `EMAIL_FROM=${smtpConfig.user} or authorise ${sender.address} as a send-as alias.`
  );
}

// ── Logo ───────────────────────────────────────────────────────────────────

/** Placeholder the email templates emit; substituted at send time. */
export const LOGO_BLOCK_TOKEN = "__BRAND_LOGO_BLOCK__";

/** Content-ID used when the logo travels inside the message. */
export const LOGO_CID = "brandlogo";

/**
 * Local logo file embedded in emails. Defaults to the wordmark lockup shipped
 * at server/src/assets/logo.png; override with BRAND_EMAIL_LOGO_FILE (absolute
 * path or path relative to the server working directory).
 *
 * Resolution is deliberately cwd-independent: a deployment that runs
 * `node dist/index.js` from another directory — or that ships only dist/ — used
 * to find nothing here and silently fall back to the plain initial badge, which
 * is exactly the "logo missing from the email" symptom. Module-relative
 * candidates cover both layouts, and `npm run build` copies src/assets → dist/assets.
 */
export function resolveLogoFile(): string | null {
  const candidates = [
    env("BRAND_EMAIL_LOGO_FILE"),
    // cwd-relative (dev: tsx from server/)
    path.resolve(process.cwd(), "src/assets/logo.png"),
    path.resolve(process.cwd(), "dist/assets/logo.png"),
    // module-relative: dist/config/email.js → dist/assets, src/config → src/assets
    path.resolve(MODULE_DIR, "../assets/logo.png"),
    path.resolve(MODULE_DIR, "../../src/assets/logo.png"),
  ].filter(Boolean);

  for (const c of candidates) {
    const abs = path.isAbsolute(c) ? c : path.resolve(process.cwd(), c);
    if (fs.existsSync(abs)) return abs;
  }
  return null;
}

/** Directory the public /assets route should serve, whichever layout is deployed. */
export function resolveAssetsDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "src/assets"),
    path.resolve(process.cwd(), "dist/assets"),
    path.resolve(MODULE_DIR, "../assets"),
  ];
  return candidates.find((c) => fs.existsSync(c)) ?? candidates[0];
}

/** A hosted logo only helps if the recipient's mail client can actually load it. */
export function hasPubliclyFetchableLogo(): boolean {
  const url = brand.logoUrl;
  return /^https:\/\//i.test(url) && !/localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(url);
}

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const TEXT_PRIMARY = "#0F1B2D";
const BRAND_PRIMARY = "#1E3A6E";

/**
 * Header block markup. With a usable image we show the brand lockup on its
 * own; otherwise we degrade to a coloured badge + wordmark so the header is
 * never a broken image icon.
 *
 * NOTE: this is injected at send time, i.e. *after* the `{{var}}` pass in
 * notificationService — so it must use real values, never template tokens.
 */
export function renderLogoBlock(src: string | null): string {
  if (src) {
    return `<img src="${src}" alt="${brand.name}" width="160"
                 style="display: block; width: 160px; max-width: 160px; height: auto; border: 0; outline: none; text-decoration: none;" />`;
  }

  const initial = (brand.name.trim().charAt(0) || "E").toUpperCase();
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td style="vertical-align: middle; padding-right: 12px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"
                 style="width: 40px; height: 40px; border-radius: 10px; background: ${BRAND_PRIMARY};">
            <tr>
              <td align="center" valign="middle"
                  style="width: 40px; height: 40px; font-family: ${FONT}; font-size: 20px; font-weight: 800; color: #ffffff; line-height: 40px; text-align: center;">
                ${initial}
              </td>
            </tr>
          </table>
        </td>
        <td style="vertical-align: middle; color: ${TEXT_PRIMARY}; font-family: ${FONT}; font-size: 20px; font-weight: 700; letter-spacing: -0.3px;">
          ${brand.name}
        </td>
      </tr>
    </table>`;
}
