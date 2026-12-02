import { Link } from "react-router-dom";
import { brand } from "@/config";
interface AppLogoProps {
  size?: "sm" | "md" | "lg";
  showText?: boolean;
  textClassName?: string;
  to?: string;
  className?: string;
  label?: string;
}
export function AppLogo({
  size = "md",
  showText = true,
  textClassName = "",
  to = "/",
  className = "",
  label,
}: AppLogoProps) {
  const dim = size === "lg" ? 48 : size === "sm" ? 30 : 38;
  const content = (
    <>
      <img
        src="/brand/emblem.webp"
        width={dim}
        height={dim}
        alt={showText ? "" : brand.name}
        className="shrink-0 object-contain"
      />
      {showText && (
        <span className={`flex flex-col leading-none ${textClassName}`}>
          <span
            style={{
              fontFamily: "Manrope,Arial,sans-serif",
              fontWeight: 800,
              fontSize: size === "sm" ? 15 : 19,
              letterSpacing: "-.8px",
            }}
          >
            WOW<span style={{ fontWeight: 500 }}>SHIPPINGS</span>
          </span>
          {label && (
            <small className="mt-1 text-[9px] tracking-[.18em] uppercase opacity-60">
              {label}
            </small>
          )}
        </span>
      )}
    </>
  );
  return to ? (
    <Link
      to={to}
      aria-label={brand.name}
      className={`inline-flex items-center gap-2 no-underline ${className}`}
    >
      {content}
    </Link>
  ) : (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      {content}
    </span>
  );
}
