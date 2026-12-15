import nodemailer, { type Transporter } from "nodemailer";
import logger from "../config/logger.js";
import { brand } from "../config/brand.js";
import {
  LOGO_BLOCK_TOKEN,
  LOGO_CID,
  getSenderMismatchWarning,
  hasPubliclyFetchableLogo,
  renderLogoBlock,
  resolveLogoFile,
  sender,
  smtpConfig,
} from "../config/email.js";

const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";
const TAG = "[Mailer]";

export interface EmailAttachment {
  filename: string;
  /** Raw bytes, or a base64 string when the caller already encoded them. */
  content: Buffer | string;
  contentType?: string;
}

export interface SendEmailParams {
  to: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: EmailAttachment[];
}

// ── Transport ──────────────────────────────────────────────────────────────

let transporter: Transporter | null = null;

/** EMAIL_DRY_RUN=true composes the message and logs it instead of delivering. */
const DRY_RUN = process.env.EMAIL_DRY_RUN === "true";

/** Lazily built so a bad SMTP config can't crash boot. */
function getTransporter(): Transporter | null {
  if (DRY_RUN) {
    transporter ??= nodemailer.createTransport({ jsonTransport: true });
    return transporter;
  }
  if (!smtpConfig.enabled) return null;
  if (transporter) return transporter;

  transporter = nodemailer.createTransport({
    host: smtpConfig.host,
    port: smtpConfig.port,
    secure: smtpConfig.secure,
    requireTLS: !smtpConfig.secure && smtpConfig.requireTLS,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    auth: { user: smtpConfig.user, pass: smtpConfig.pass },
    ...(smtpConfig.allowSelfSigned ? { tls: { rejectUnauthorized: false } } : {}),
  });

  return transporter;
}

/**
 * Optional boot-time check — verifies SMTP credentials so a typo shows up in
 * the logs immediately instead of silently swallowing every notification.
 */
export async function verifyMailer(): Promise<boolean> {
  const mismatch = getSenderMismatchWarning();
  if (mismatch) logger.warn(`${TAG} ${mismatch}`);

  if (DRY_RUN) {
    // The dry-run transport always "connects", so report the real config state
    // instead of a misleading all-clear.
    logger.warn(
      `${TAG} EMAIL_DRY_RUN=true — messages are composed and logged, never delivered. ` +
        `Live transport would be: ${smtpConfig.enabled ? `SMTP ${smtpConfig.host}:${smtpConfig.port}` : process.env.BREVO_API_KEY ? "Brevo API" : "none (emails skipped)"}`,
    );
    return true;
  }

  const tx = getTransporter();
  if (!tx) {
    // Half-configured SMTP is the common case (host filled in, password still
    // pending) — call it out rather than quietly falling back to a transport
    // that will reject the sender.
    if (smtpConfig.host && !smtpConfig.pass) {
      logger.warn(
        `${TAG} SMTP_PASS is empty for ${smtpConfig.user || smtpConfig.host} — SMTP is disabled, so mail cannot be sent as ${sender.address}`,
      );
    }
    logger.info(
      process.env.BREVO_API_KEY
        ? `${TAG} SMTP not configured — falling back to the Brevo API (${sender.address} must be a verified sender there)`
        : `${TAG} No email transport configured (set SMTP_HOST/SMTP_USER/SMTP_PASS) — emails will be skipped`,
    );
    return false;
  }

  try {
    await tx.verify();
    logger.info(
      `${TAG} SMTP ready — ${smtpConfig.host}:${smtpConfig.port} sending as "${sender.name}" <${sender.address}>`,
    );
    // Echo the values the templates actually interpolate. A stale deployment
    // env (e.g. an old support@…com) is otherwise invisible until a recipient
    // notices it in the footer.
    logger.info(
      `${TAG} Email footer identity — brand="${brand.name}" support=${brand.supportEmail} app=${brand.appUrl}`,
    );
    const logoFile = resolveLogoFile();
    logger.info(
      logoFile
        ? `${TAG} Brand logo embedded from ${logoFile}`
        : `${TAG} No brand logo file found — emails will fall back to the initial badge. Set BRAND_EMAIL_LOGO_FILE or ship src/assets/logo.png`,
    );
    return true;
  } catch (err) {
    logger.error(`${TAG} SMTP verification failed: ${(err as Error).message}`);
    return false;
  }
}

// ── Logo embedding ─────────────────────────────────────────────────────────

/**
 * Swap the template's logo placeholder for something the recipient can see.
 * SMTP gets the logo embedded in the message (cid:) so it renders without any
 * public hosting; the API fallback uses the hosted URL when it is reachable.
 */
function applyLogo(html: string, viaSmtp: boolean): { html: string; inlineLogoPath: string | null } {
  if (!html.includes(LOGO_BLOCK_TOKEN)) return { html, inlineLogoPath: null };

  const logoFile = resolveLogoFile();

  if (viaSmtp && logoFile) {
    return {
      html: html.replace(new RegExp(LOGO_BLOCK_TOKEN, "g"), renderLogoBlock(`cid:${LOGO_CID}`)),
      inlineLogoPath: logoFile,
    };
  }

  const src = hasPubliclyFetchableLogo() ? brand.logoUrl : null;
  if (!src) {
    logger.warn(
      `${TAG} No embeddable logo — set BRAND_LOGO_URL to a public HTTPS image or configure SMTP so the logo can be inlined`,
    );
  }
  return {
    html: html.replace(new RegExp(LOGO_BLOCK_TOKEN, "g"), renderLogoBlock(src)),
    inlineLogoPath: null,
  };
}

// ── Send ───────────────────────────────────────────────────────────────────

/**
 * Low-level email send. Returns true on success.
 * Uses SMTP when configured, else the Brevo HTTP API, else no-ops (a missing
 * email transport must never break the request path that triggered it).
 */
export async function sendEmail(params: SendEmailParams): Promise<boolean> {
  const tx = getTransporter();
  if (tx) {
    const sent = await sendViaSmtp(tx, params);
    if (sent) return true;
    if (process.env.BREVO_API_KEY) {
      logger.warn(`${TAG} SMTP failed; attempting Brevo fallback for ${params.to}`);
      return sendViaBrevo(params);
    }
    return false;
  }
  return sendViaBrevo(params);
}

async function sendViaSmtp(tx: Transporter, params: SendEmailParams): Promise<boolean> {
  const { html, inlineLogoPath } = applyLogo(params.html, true);

  try {
    const info = await tx.sendMail({
      from: { name: sender.name, address: sender.address },
      ...(sender.replyTo ? { replyTo: sender.replyTo } : {}),
      to: params.to,
      subject: params.subject,
      text: params.text ?? stripHtml(html),
      html,
      attachments: [
        ...(inlineLogoPath
          ? [
              {
                filename: "logo.png",
                path: inlineLogoPath,
                cid: LOGO_CID,
                contentDisposition: "inline" as const,
              },
            ]
          : []),
        ...(params.attachments ?? []).map((a) => ({
          filename: a.filename,
          content: a.content,
          ...(a.contentType ? { contentType: a.contentType } : {}),
        })),
      ],
    });

    if (DRY_RUN) {
      logger.info(`${TAG} DRY RUN — composed message for ${params.to}:\n${info.message}`);
      return true;
    }

    logger.info(`${TAG} Sent via SMTP to ${params.to}: ${params.subject}`);
    return true;
  } catch (err) {
    logger.error(`${TAG} SMTP send to ${params.to} failed: ${(err as Error).message}`);
    return false;
  }
}

async function sendViaBrevo(params: SendEmailParams): Promise<boolean> {
  const apiKey = process.env.BREVO_API_KEY;

  if (!apiKey) {
    logger.warn(`${TAG} No SMTP config and no BREVO_API_KEY — skipping email to ${params.to}`);
    return false;
  }

  const { html } = applyLogo(params.html, false);

  try {
    const res = await fetch(BREVO_API_URL, {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: { name: sender.name, email: sender.address },
        ...(sender.replyTo ? { replyTo: { email: sender.replyTo } } : {}),
        to: [{ email: params.to }],
        subject: params.subject,
        textContent: params.text ?? stripHtml(html),
        htmlContent: html,
        ...(params.attachments?.length
          ? {
              attachment: params.attachments.map((a) => ({
                name: a.filename,
                content: Buffer.isBuffer(a.content)
                  ? a.content.toString("base64")
                  : Buffer.from(a.content).toString("base64"),
              })),
            }
          : {}),
      }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      logger.error(`${TAG} Brevo send to ${params.to} failed`, body);
      return false;
    }

    logger.info(`${TAG} Sent via Brevo to ${params.to}: ${params.subject}`);
    return true;
  } catch (err) {
    logger.error(`${TAG} Brevo error sending to ${params.to}: ${(err as Error).message}`);
    return false;
  }
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

/** Legacy helper used by existing auth flow — kept for back-compat, now routes through notify(). */
export async function sendOtpEmail(email: string, code: string): Promise<boolean> {
  const { notify } = await import("./notificationService.js");
  const delivered = await notify({
    userId: null,
    overrideEmail: email,
    event: "auth.otp",
    data: { code },
  });
  return delivered.includes("email");
}
