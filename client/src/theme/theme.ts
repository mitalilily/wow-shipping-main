/**
 * Single source of truth for app theme.
 * No hardcoded colors elsewhere — use these tokens or CSS vars derived from them.
 * To re-brand the whole app's palette, edit ONLY the values in this file.
 *
 * WOW Shipping brand palette (provisional — refine when the final logo lands):
 *   primary = Landing Blue (#0875C8)  — trust / dominant brand color
 *   accent  = Orange    (#E96C24)  — energy / CTA highlights
 * Font: Plus Jakarta Sans
 */

/* ── Color palette shape (shared by light & dark) ── */

export interface ColorPalette {
  primary: string;
  primaryHover: string;
  primaryBg: string;
  primaryLight: string;

  accent: string;
  accentHover: string;
  accentBg: string;

  text: string;
  textSecondary: string;
  textTertiary: string;

  border: string;
  borderLight: string;

  bg: string;
  bgElevated: string;

  heroDark: string;
  heroGradientEnd: string;

  loadingOverlay: string;

  /** Skeleton shimmer stops */
  skeletonFrom: string;
  skeletonVia: string;

  /** Hero-light gradient endpoints */
  heroLightStart: string;
  heroLightEnd: string;

  /** Dot-grid overlay colors (full rgba value) */
  heroDotColor: string;
  heroLightDotColor: string;

  /** Muted surface for icon/logo backgrounds (replaces bg-gray-50) */
  surfaceMuted: string;

  /** Opaque equivalent of primaryBg — used for fixed table cells to prevent bleed-through */
  primaryBgSolid: string;

  /** Semantic status colors */
  success: string;
  successBg: string;
  danger: string;
  dangerBg: string;
}

/* ── Light palette ── */

export const lightColors: ColorPalette = {
  primary: "#0875C8",
  primaryHover: "#075FA4",
  primaryBg: "rgba(8, 117, 200, 0.08)",
  primaryLight: "#DCECF8",

  accent: "#E96C24",
  accentHover: "#CF5817",
  accentBg: "rgba(233, 108, 36, 0.10)",

  text: "#17191F",
  textSecondary: "#48535B",
  textTertiary: "#7C858C",

  border: "#E8DED5",
  borderLight: "rgba(232, 222, 213, 0.6)",

  bg: "#FFF8F2",
  bgElevated: "#FFFFFF",

  heroDark: "#092654",
  heroGradientEnd: "#0B3472",

  loadingOverlay: "rgba(255, 248, 242, 0.92)",

  skeletonFrom: "#F5EEE7",
  skeletonVia: "#E8DED5",

  heroLightStart: "#FFF8F2",
  heroLightEnd: "#FFFFFF",

  heroDotColor: "rgba(8, 117, 200, 0.15)",
  heroLightDotColor: "rgba(8, 117, 200, 0.04)",

  surfaceMuted: "#FFF3E8",

  primaryBgSolid: "#EAF3FB",

  success: "#16A34A",
  successBg: "#DCFCE7",
  danger: "#DC2626",
  dangerBg: "#FEE2E2",
};

/* ── Dark palette (cool navy, slate-inspired) ── */

export const darkColors: ColorPalette = {
  primary: "#5B8DEF",
  primaryHover: "#7BA5F2",
  primaryBg: "rgba(91, 141, 239, 0.16)",
  primaryLight: "#0E2143",

  accent: "#FB8C3C",
  accentHover: "#FCA15C",
  accentBg: "rgba(251, 140, 60, 0.16)",

  text: "#E8EEF6",
  textSecondary: "#9DAAC0",
  textTertiary: "#6E7B92",

  border: "#243349",
  borderLight: "rgba(36, 51, 73, 0.7)",

  bg: "#0A1422",
  bgElevated: "#111E30",

  heroDark: "#060D18",
  heroGradientEnd: "#111E30",

  loadingOverlay: "rgba(10, 20, 34, 0.92)",

  skeletonFrom: "#111E30",
  skeletonVia: "#1B2C45",

  heroLightStart: "#0A1422",
  heroLightEnd: "#111E30",

  heroDotColor: "rgba(91, 141, 239, 0.2)",
  heroLightDotColor: "rgba(91, 141, 239, 0.06)",

  surfaceMuted: "#1B2C45",

  primaryBgSolid: "#0E1F3A",

  success: "#4ADE80",
  successBg: "rgba(74, 222, 128, 0.14)",
  danger: "#F87171",
  dangerBg: "rgba(248, 113, 113, 0.14)",
};

/* ── Sidebar palette ──
 * The dashboard sidebar is a permanently dark navy rail (like the reference
 * design), independent of the app's light/dark mode. These tokens are applied
 * as CSS variables directly on the sidebar element so nothing inside it depends
 * on the surrounding --color-* theme. To restyle the rail, edit ONLY these.
 */
export const sidebarVars: Record<string, string> = {
  "--sidebar-bg": "linear-gradient(190deg, #0B3472 0%, #092654 100%)",
  "--sidebar-border": "rgba(255, 255, 255, 0.07)",
  "--sidebar-surface": "#0B3472",
  "--sidebar-section": "#5E6C86",
  "--sidebar-item": "#A6B2C6",
  "--sidebar-item-icon": "#7A8AA6",
  "--sidebar-hover-bg": "rgba(255, 255, 255, 0.06)",
  "--sidebar-hover-text": "#FFFFFF",
  "--sidebar-active-bg": "#0875C8",
  "--sidebar-active-text": "#FFFFFF",
  "--sidebar-active-glow": "rgba(8, 117, 200, 0.25)",
  "--sidebar-user-bg": "rgba(255, 255, 255, 0.04)",
};

/* ── Non-color tokens (shared across modes) ── */

export const theme = {
  color: lightColors,
  fontFamily: {
    sans: "'Plus Jakarta Sans', system-ui, sans-serif",
  },
  radius: {
    sm: 6,
    md: 8,
    lg: 12,
    xl: 16,
  },
  spacing: {
    containerPadding: "1rem",
    containerPaddingSm: "1.5rem",
    sectionGap: "2.5rem",
    contentGap: "1.5rem",
    contentY: "1.5rem",
    contentYSm: "2rem",
    emptyStatePadding: "3rem",
    pageHeaderGap: "1rem",
    pageHeaderMargin: "2rem",
    loadingMinHeight: "200px",
  },
  containerMaxWidth: {
    sm: "48rem",
    md: "56rem",
    lg: "64rem",
    xl: "72rem",
    "2xl": "80rem",
  },
} as const;

export type Theme = typeof theme;

/* ── Theme mode ── */

export type ThemeMode = "light" | "dark";

/* ── CSS variable builders ── */

function buildColorVars(colors: ColorPalette): Record<string, string> {
  return {
    "--color-primary": colors.primary,
    "--color-primary-hover": colors.primaryHover,
    "--color-primary-bg": colors.primaryBg,
    "--color-primary-light": colors.primaryLight,
    "--color-accent": colors.accent,
    "--color-accent-hover": colors.accentHover,
    "--color-accent-bg": colors.accentBg,
    "--color-text": colors.text,
    "--color-text-secondary": colors.textSecondary,
    "--color-text-tertiary": colors.textTertiary,
    "--color-border": colors.border,
    "--color-border-light": colors.borderLight,
    "--color-bg": colors.bg,
    "--color-bg-elevated": colors.bgElevated,
    "--color-hero-dark": colors.heroDark,
    "--color-hero-gradient-end": colors.heroGradientEnd,
    "--color-loading-overlay": colors.loadingOverlay,
    "--color-skeleton-from": colors.skeletonFrom,
    "--color-skeleton-via": colors.skeletonVia,
    "--color-hero-light-start": colors.heroLightStart,
    "--color-hero-light-end": colors.heroLightEnd,
    "--color-hero-dot": colors.heroDotColor,
    "--color-hero-light-dot": colors.heroLightDotColor,
    "--color-surface-muted": colors.surfaceMuted,
    "--color-primary-bg-solid": colors.primaryBgSolid,
    "--color-success": colors.success,
    "--color-success-bg": colors.successBg,
    "--color-danger": colors.danger,
    "--color-danger-bg": colors.dangerBg,
  };
}

const sharedVars: Record<string, string> = {
  "--font-sans": theme.fontFamily.sans,
  "--radius-sm": `${theme.radius.sm}px`,
  "--radius-md": `${theme.radius.md}px`,
  "--radius-lg": `${theme.radius.lg}px`,
  "--radius-xl": `${theme.radius.xl}px`,
  "--spacing-container": theme.spacing.containerPadding,
  "--spacing-container-sm": theme.spacing.containerPaddingSm,
  "--spacing-section-gap": theme.spacing.sectionGap,
  "--spacing-content-gap": theme.spacing.contentGap,
  "--spacing-content-y": theme.spacing.contentY,
  "--spacing-content-y-sm": theme.spacing.contentYSm,
  "--spacing-empty-state": theme.spacing.emptyStatePadding,
  "--spacing-page-header-gap": theme.spacing.pageHeaderGap,
  "--spacing-page-header-margin": theme.spacing.pageHeaderMargin,
  "--loading-min-height": theme.spacing.loadingMinHeight,
  "--container-max-w-sm": theme.containerMaxWidth.sm,
  "--container-max-w-md": theme.containerMaxWidth.md,
  "--container-max-w-lg": theme.containerMaxWidth.lg,
  "--container-max-w-xl": theme.containerMaxWidth.xl,
  "--container-max-w-2xl": theme.containerMaxWidth["2xl"],
};

export const cssVars = {
  ...buildColorVars(lightColors),
  ...sharedVars,
} as const;

/**
 * Inject theme CSS variables onto :root.
 * Call with a mode to switch palettes; portaled elements (modals, drawers)
 * inherit from :root so this keeps them in sync.
 */
export function injectThemeVars(mode: ThemeMode = "light"): void {
  const root = document.documentElement;
  const colors = mode === "dark" ? darkColors : lightColors;
  const allVars = { ...sharedVars, ...buildColorVars(colors) };

  Object.entries(allVars).forEach(([key, value]) => {
    root.style.setProperty(key, value);
  });

  // Mirror data-theme onto <html> so Tailwind `dark:` utilities also match
  // inside portaled content (Modals, Drawers, Popovers) that mounts on body.
  root.setAttribute("data-theme", mode);
}

/**
 * Returns dark-mode CSS variable overrides as a React CSSProperties object.
 * Apply as `style` on a wrapper element to scope dark mode to its subtree.
 * Returns empty object for light mode (inherits :root light vars).
 */
export function getThemeVarsStyle(
  mode: ThemeMode,
): React.CSSProperties {
  if (mode === "light") return {};
  return buildColorVars(darkColors) as unknown as React.CSSProperties;
}
