/**
 * ──────────────────────────────────────────────────────────────────────────
 *  BRAND CONFIG — single source of truth for all brand identity.
 * ──────────────────────────────────────────────────────────────────────────
 *  Change the brand here ONCE and it propagates everywhere: logo wordmark,
 *  page titles/meta, footer, landing copy, emails-facing labels, etc.
 *
 *  RULES
 *   - No brand name / contact / URL should be hardcoded anywhere else.
 *     Import from here instead:  import { brand } from "@/config";
 *   - Keep this file PURE DATA (no React, no asset imports) so it can also be
 *     imported from vite.config.ts to inject the HTML <title>/<meta> tags.
 *   - Colors live in src/theme/theme.ts (the theme is its own single source of
 *     truth). This file owns identity/content; theme.ts owns palette.
 *
 *  TODO(client): replace the placeholder contact/social/legal values below
 *  with the real WOW Shipping details when available.
 */

export interface BrandContact {
  email: string;
  address: {
    label: string;
    lines: string[];
    mapsQuery: string;
  };
  supportHours: string;
}

export interface BrandSocials {
  twitter?: string;
  linkedin?: string;
  instagram?: string;
  youtube?: string;
  facebook?: string;
}

export interface BrandStat {
  value: string;
  label: string;
}

export interface Brand {
  /** Display name / wordmark, e.g. "WOW Shippings" */
  name: string;
  /** Full legal entity name (footer, invoices, legal pages) */
  legalName: string;
  /** Short tagline shown next to the logo / in meta */
  tagline: string;
  /** One-line value proposition (hero sub, social share) */
  shortDescription: string;
  /** Longer SEO meta description */
  seoDescription: string;
  /** Primary public site URL (no trailing slash) */
  url: string;
  contact: BrandContact;
  socials: BrandSocials;
  /** Headline marketing stats (also surfaced on the landing page) */
  stats: BrandStat[];
  /** Country of operation (footer "Made in …") */
  country: string;
}

export const brand: Brand = {
  name: "WOW Shippings",
  legalName: "WOW Shippings",
  tagline: "Ship Smarter. Grow Faster.",
  shortDescription:
    "India's Ecommerce Operating System — shipping, AI, profit tracking, and business health in one intelligent platform.",
  seoDescription:
    "WOW Shipping — India's AI-powered Ecommerce OS. One dashboard for 50+ couriers, AI courier selection, live tracking, RTO recovery, and real-time profit & business health.",
  url: "https://wow-shipping.onrender.com",

  contact: {
    // No public phone number — support is over email only.
    email: "info@wowshippings.com",
    address: {
      label: "Corporate Office",
      lines: [],
      mapsQuery: "",
    },
    supportHours: "9:00 AM – 6:00 PM, Monday to Friday",
  },

  socials: {
    twitter: "#",
    linkedin: "#",
    instagram: "#",
    youtube: "#",
    facebook: "#",
  },

  stats: [
    { value: "50+", label: "Courier Partners" },
    { value: "1.5M+", label: "Orders Processed" },
    { value: "30%", label: "Avg. Cost Saved" },
    { value: "99.98%", label: "Uptime SLA" },
  ],

  country: "India",
};
