/**
 * Send (or dry-run) a branded test email through the configured transport.
 *
 *   npm run email:test -- someone@example.com          # real send over SMTP
 *   EMAIL_DRY_RUN=true npm run email:test -- a@b.com   # compose + log only
 *
 * Useful after changing SMTP credentials: it verifies the connection, prints
 * the exact From/Reply-To the recipient will see, and confirms the brand logo
 * is embedded in the message.
 */

import "dotenv/config";
import logger from "../config/logger.js";
import { NOTIFICATION_EVENTS } from "../config/notificationEvents.js";
import { renderTemplate } from "../utils/template.js";
import { brand } from "../config/brand.js";
import { sender, smtpConfig, resolveLogoFile } from "../config/email.js";
import { sendEmail, verifyMailer } from "../services/mailer.js";

async function main() {
  const to = process.argv[2];
  if (!to) {
    logger.error("Usage: tsx src/scripts/sendTestEmail.ts <recipient@example.com>");
    process.exit(1);
  }

  logger.info(`Transport : ${smtpConfig.enabled ? `SMTP ${smtpConfig.host}:${smtpConfig.port}` : "Brevo API"}`);
  logger.info(`From      : "${sender.name}" <${sender.address}>`);
  logger.info(`Reply-To  : ${sender.replyTo || "(none)"}`);
  logger.info(`Logo file : ${resolveLogoFile() ?? "(none found — header will show the initial badge)"}`);

  if (!(await verifyMailer()) && smtpConfig.enabled) {
    logger.error("Test email stopped: mail transport verification failed.");
    process.exit(1);
  }

  const event = NOTIFICATION_EVENTS["auth.otp"];
  const data = {
    brand: brand.name,
    appUrl: brand.appUrl,
    supportEmail: brand.supportEmail,
    name: "there",
    year: String(new Date().getFullYear()),
    code: "123456",
  };

  const ok = await sendEmail({
    to,
    subject: `[Test] ${renderTemplate(event.email!.subject, data)}`,
    html: renderTemplate(event.email!.html, data),
  });

  logger.info(ok ? `Test email OK → ${to}` : `Test email FAILED → ${to}`);
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  logger.error(`Test email crashed: ${(err as Error).stack ?? err}`);
  process.exit(1);
});
