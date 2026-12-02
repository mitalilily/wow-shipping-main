/**
 * Email address handling for account identity.
 *
 * Two distinct operations, deliberately kept apart:
 *
 *  - {@link normalizeEmailInput} is what we *store*. It only trims and
 *    lowercases, so the address stays exactly as the seller typed it. This
 *    replaces express-validator's `normalizeEmail()`, which silently rewrites
 *    Gmail addresses (drops dots, drops `+tags`) — that rewrite was applied on
 *    the OTP and onboarding routes but not on Google/password login, so the
 *    same person ended up with two accounts depending on which button they
 *    pressed, and could not log in with the address they signed up with.
 *
 *  - {@link canonicalizeEmail} is used only to *find* an existing account. It
 *    reproduces the old Gmail-canonical form so accounts created before the
 *    fix (stored dot-stripped) are still reachable when the seller types their
 *    real address.
 */

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/** Trim + lowercase. The stored, canonical-for-us form of an address. */
export function normalizeEmailInput(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

/**
 * The Gmail-canonical form of an address: dots removed and any `+tag` dropped
 * from the local part. Non-Gmail addresses are returned unchanged (beyond the
 * trim/lowercase), because dots and plus-tags are significant elsewhere.
 */
export function canonicalizeEmail(value: unknown): string {
  const email = normalizeEmailInput(value);
  const at = email.lastIndexOf("@");
  if (at <= 0) return email;

  const domain = email.slice(at + 1);
  if (!GMAIL_DOMAINS.has(domain)) return email;

  const local = email.slice(0, at).split("+")[0].replace(/\./g, "");
  if (!local) return email;
  return `${local}@${domain}`;
}
