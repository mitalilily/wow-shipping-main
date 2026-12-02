import { useState } from "react";
import { brand } from "@/config";
import logoIcon from "@/assets/logo-icon.png";

type MarkSize = "xs" | "sm" | "md" | "lg";

const sizeMap: Record<MarkSize, { box: string; img: string }> = {
  xs: { box: "w-[18px] h-[18px] rounded", img: "" },
  sm: { box: "w-7 h-7 rounded-lg", img: "p-0.5" },
  md: { box: "w-8 h-8 rounded-lg", img: "p-0.5" },
  lg: { box: "w-10 h-10 rounded-lg", img: "p-1" },
};

interface CourierMarkProps {
  size?: MarkSize;
  /** Courier name — used for the alt text / tooltip. */
  name?: string;
  /**
   * Courier brand logo (`courier_brands.logo_url`, resolved server-side).
   * Falls back to the {brand} mark when the courier has no brand mapped yet.
   */
  logo?: string | null;
  /**
   * Drop the tile chrome (background, border, padding) and show the logo alone.
   *
   * The framed tile is right on a card or a roomy table row. Inside dense
   * inline text — a select option, a compact cell — the frame reads as a
   * second, competing box around a mark that already has its own shape.
   */
  plain?: boolean;
  className?: string;
}

/**
 * Mark shown next to every courier row/card in the seller panel.
 *
 * Renders the courier's own brand logo. The brand comes from the
 * `courier_brands` table an admin maintains, so "Delhivery Surface 5kg" and
 * "Delhivery Air" both show the Delhivery mark even though the aggregator
 * behind them is never named. Couriers with no brand mapped — and logo URLs
 * that fail to load — degrade to the {brand} mark.
 */
export function CourierMark({
  size = "md",
  name,
  logo,
  plain = false,
  className = "",
}: CourierMarkProps) {
  const s = sizeMap[size];
  const [failed, setFailed] = useState(false);
  const showBrandLogo = Boolean(logo) && !failed;
  const chrome = plain ? "" : "bg-surface-muted border border-border-light/60";

  return (
    <div
      title={name}
      className={`${s.box} shrink-0 flex items-center justify-center overflow-hidden ${chrome} ${className}`}
    >
      <img
        src={showBrandLogo ? (logo as string) : logoIcon}
        alt={name ? `${name} logo` : brand.name}
        onError={() => setFailed(true)}
        className={`w-full h-full object-contain ${plain ? "" : s.img}`}
      />
    </div>
  );
}

export default CourierMark;
