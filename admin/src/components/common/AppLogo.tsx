import { Link } from "react-router-dom";
import { brand } from "@/config";
import logoLight from "@/assets/logo-light.png";
import logoDark from "@/assets/logo-dark.png";
import logoIcon from "@/assets/logo-icon.png";

type LogoSize = "sm" | "md" | "lg";

interface AppLogoProps {
  size?: LogoSize;
  /** Show the full WOW SHIPPING lockup + panel label. When false, only the compact
   *  icon mark renders (used by the collapsed sidebar). */
  showText?: boolean;
  label?: string;
  /** Forced-dark surfaces pass a white text colour (forces the white wordmark);
   *  otherwise the wordmark follows the active light/dark theme. */
  textClassName?: string;
  to?: string;
  className?: string;
}

/**
 * Brand logo (admin) — the final WOW SHIPPING lockup (transparent background) plus
 * the panel label. `logo-light.png` shows on light surfaces, `logo-dark.png` on
 * dark ones; forced-dark surfaces pass `text-white`, the rest follow the theme.
 */
const sizeMap: Record<LogoSize, { full: string; icon: string; text: string }> = {
  sm: { full: "h-9", icon: "h-8 w-8 rounded-lg", text: "text-sm" },
  md: { full: "h-10", icon: "h-9 w-9 rounded-lg", text: "text-base" },
  lg: { full: "h-14", icon: "h-12 w-12 rounded-xl", text: "text-lg" },
};

export function AppLogo({
  size = "md",
  showText = true,
  label = brand.panelLabel,
  textClassName = "text-foreground",
  to = "/",
  className = "",
}: AppLogoProps) {
  const s = sizeMap[size];
  const forceDark = textClassName.includes("white");

  const mark = !showText ? (
    <img
      src={logoIcon}
      alt={brand.name}
      className={`${s.icon} shrink-0 object-contain`}
    />
  ) : forceDark ? (
    <img
      src={logoDark}
      alt={brand.name}
      className={`${s.full} w-auto shrink-0 object-contain`}
    />
  ) : (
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

  const content = (
    <>
      {mark}
      {showText && label && (
        <span
          className={`${s.text} font-semibold tracking-tight whitespace-nowrap opacity-80 ${textClassName}`}
        >
          {label}
        </span>
      )}
    </>
  );

  if (to) {
    return (
      <Link to={to} className={`flex items-center gap-2.5 no-underline ${className}`}>
        {content}
      </Link>
    );
  }

  return (
    <div className={`flex items-center gap-2.5 ${className}`}>
      {content}
    </div>
  );
}
