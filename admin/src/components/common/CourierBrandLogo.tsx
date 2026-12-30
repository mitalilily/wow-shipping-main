import { useState } from "react";
import { Truck } from "lucide-react";
import dhlLogo from "@/assets/dhl-logo.png";

interface CourierBrandLogoProps {
  /** Brand/courier name — alt text and tooltip. */
  name?: string;
  originalName?: string;
  /** `courier_brands.logo_url` (or a courier's resolved logo). */
  logoUrl?: string | null;
  size?: "sm" | "md";
}

const boxes = {
  sm: "w-7 h-7",
  md: "w-9 h-9",
} as const;

/**
 * Brand mark for a courier or courier brand. Falls back to a truck glyph when
 * the brand has no logo yet or the URL fails to load — the same visual an
 * unmapped courier gets, so a broken logo never looks like a broken row.
 */
export default function CourierBrandLogo({ name, originalName, logoUrl, size = "md" }: CourierBrandLogoProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const fallback = /\bDHL\b/i.test(`${name || ""} ${originalName || ""}`) ? dhlLogo : null;
  const source = logoUrl && logoUrl !== failedUrl ? logoUrl : fallback;
  const show = Boolean(source) && source !== failedUrl;

  return (
    <div
      title={name}
      className={`${boxes[size]} rounded-lg bg-surface-muted border border-border-light flex items-center justify-center shrink-0 overflow-hidden`}
    >
      {show ? (
        <img
          src={source as string}
          alt={name ? `${name} logo` : "Courier logo"}
          className="w-full h-full object-contain p-0.5"
          onError={() => setFailedUrl(source)}
        />
      ) : (
        <Truck size={size === "sm" ? 13 : 16} className="text-muted" />
      )}
    </div>
  );
}
