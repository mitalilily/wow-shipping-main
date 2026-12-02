import { useState } from "react";
import { Truck } from "lucide-react";

interface CourierBrandLogoProps {
  /** Brand/courier name — alt text and tooltip. */
  name?: string;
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
export default function CourierBrandLogo({ name, logoUrl, size = "md" }: CourierBrandLogoProps) {
  const [failed, setFailed] = useState(false);
  const show = Boolean(logoUrl) && !failed;

  return (
    <div
      title={name}
      className={`${boxes[size]} rounded-lg bg-surface-muted border border-border-light flex items-center justify-center shrink-0 overflow-hidden`}
    >
      {show ? (
        <img
          src={logoUrl as string}
          alt={name ? `${name} logo` : "Courier logo"}
          className="w-full h-full object-contain p-0.5"
          onError={() => setFailed(true)}
        />
      ) : (
        <Truck size={size === "sm" ? 13 : 16} className="text-muted" />
      )}
    </div>
  );
}
