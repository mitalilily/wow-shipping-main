import { useState } from "react";
import dhlLogo from "@/assets/dhl-logo.png";

/** DHL artwork rendered from the scalable Wikimedia Commons DHL logo.
 * Source: https://commons.wikimedia.org/wiki/File:DHL_Logo.svg
 */
export function RateCourierLogo({ name, logo }: { name?: string; logo?: string | null }) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const dhl = /\bDHL\b/i.test(name || "");
  const source = logo && logo !== failedSource ? logo : dhl ? dhlLogo : null;
  if (!source || source === failedSource) return null;
  return <img src={source} alt={`${name || "Courier"} logo`}
    onError={() => setFailedSource(source)}
    className="mx-auto mb-3 h-12 max-w-44 object-contain" />;
}
