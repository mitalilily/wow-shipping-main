/**
 * ──────────────────────────────────────────────────────────────────────────
 *  BRAND CONFIG (admin) — single source of truth for brand identity.
 * ──────────────────────────────────────────────────────────────────────────
 *  Mirrors client/src/config/brand.ts (kept separate so each app builds
 *  independently). Change the brand here ONCE for the admin app.
 *
 *  Keep this file PURE DATA (no React / asset imports) so it can also be
 *  imported from vite.config.ts to inject the HTML <title>/<meta> tags.
 */

export interface AdminBrand {
  /** Display name / wordmark, e.g. "WOW Shippings" */
  name: string;
  /** Full legal entity name */
  legalName: string;
  /** Label shown next to the logo in the admin shell */
  panelLabel: string;
  /** Short tagline (meta) */
  tagline: string;
  /** SEO meta description */
  seoDescription: string;
  /** Support inbox (placeholder shown on the login form, etc.) */
  supportEmail: string;
}

export const brand: AdminBrand = {
  name: "WOW Shippings",
  legalName: "WOW Shippings",
  panelLabel: "",
  tagline: "Admin",
  seoDescription: "WOW Shipping — internal admin console.",
  // TODO(client): real admin support inbox
  supportEmail: "info@wowshippings.com",
};
