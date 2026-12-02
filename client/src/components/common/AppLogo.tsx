import { Link } from "react-router-dom";
import { brand } from "@/config";
import logoLight from "@/assets/logo-light.png";
import logoDark from "@/assets/logo-dark.png";
import logoIcon from "@/assets/logo-icon.png";

type LogoSize = "sm" | "md" | "lg";

interface AppLogoProps {
  size?: LogoSize;
  /** Show the full WOW SHIPPING lockup. When false, only the compact icon mark
   *  renders (used by the collapsed sidebar). */
  showText?: boolean;
  /** Signals a permanently dark surface (e.g. login, footer). When it includes
   *  a white text colour the white wordmark is forced; otherwise the wordmark
   *  follows the active light/dark theme. */
  textClassName?: string;
  to?: string;
  className?: string;
}

/**
 * Brand logo — the final WOW SHIPPING lockup (artwork from the supplied logo files),
 * shipped with a transparent background so the surface shows through.
 *
 *  - `logo-light.png` (navy/orange wordmark) on light surfaces
 *  - `logo-dark.png`  (white/orange wordmark) on dark surfaces
 *
 * Forced-dark surfaces pass `text-white`; everything else swaps automatically
 * with the theme via the `dark:` utilities. `showText={false}` renders only the
 * compact icon mark.
 */
const sizeMap: Record<LogoSize, { full: string; icon: string }> = {
  sm: { full: "h-9", icon: "h-8 w-8 rounded-lg" },
  md: { full: "h-10", icon: "h-9 w-9 rounded-lg" },
  lg: { full: "h-14", icon: "h-12 w-12 rounded-xl" },
};

export function AppLogo({
  size = "md",
  showText = true,
  textClassName = "",
  to = "/",
  className = "",
}: AppLogoProps) {
  const s = sizeMap[size];
  const forceDark = textClassName.includes("white");

  let content;
  if (!showText) {
    content = (
      <img
        src={logoIcon}
        alt={brand.name}
        className={`${s.icon} shrink-0 object-contain`}
      />
    );
  } else if (forceDark) {
    content = (
      <img
        src={logoDark}
        alt={brand.name}
        className={`${s.full} w-auto shrink-0 object-contain`}
      />
    );
  } else {
    content = (
      <>
        <img
          src={logoLight}
          alt={brand.name}
          className={`${s.full} w-auto shrink-0 object-contain dark:hidden`}
        />
        <img
          src={logoDark}
          alt={brand.name}
          aria-hidden="true"
          className={`${s.full} w-auto shrink-0 object-contain hidden dark:block`}
        />
      </>
    );
  }

  if (to) {
    return (
      <Link
        to={to}
        aria-label={brand.name}
        className={`flex items-center gap-2.5 no-underline ${className}`}
      >
        {content}
      </Link>
    );
  }

  return (
    <div
      aria-label={brand.name}
      className={`flex items-center gap-2.5 ${className}`}
    >
      {content}
    </div>
  );
}
