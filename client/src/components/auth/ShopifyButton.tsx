import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, X, Loader2 } from "lucide-react";

/**
 * "Continue with Shopify" button.
 *
 * Shopify auth is shop-scoped OAuth (not a generic identity provider like
 * Google): there is no store-agnostic "Sign in with Shopify" endpoint, so we
 * must collect the merchant's *.myshopify.com store domain before we can hand
 * off to Shopify. We do this the way professional apps (Shiprocket, etc.) do —
 * a focused modal that asks only for the store URL, then redirects to the
 * backend install/OAuth route, which bounces to Shopify's consent screen and
 * handles the callback.
 *
 * Gated behind VITE_SHOPIFY_LOGIN_ENABLED until the Shopify app credentials
 * (API key/secret) and the backend `/auth/shopify/install` route are live.
 * See IdentifierStep for the flag check.
 */

// Mirror the axios `api` instance base (see src/lib/api.ts): in dev everything
// goes through Vite's "/api" proxy; in prod it hits VITE_API_URL directly. This
// is a full-page redirect (not an XHR), so we can't reuse the axios instance.
const API_BASE = import.meta.env.DEV
  ? "/api"
  : ((import.meta.env.VITE_API_URL as string | undefined) || "/api");

function normalizeShopDomain(input: string): string | null {
  let v = input.trim().toLowerCase();
  if (!v) return null;
  // strip protocol / paths if the user pasted a full URL
  v = v.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  // allow "mystore" → "mystore.myshopify.com"
  if (!v.includes(".")) v = `${v}.myshopify.com`;
  // basic shape check for a myshopify domain
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(v)) return null;
  return v;
}

function ShopifyGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 256 292" xmlns="http://www.w3.org/2000/svg">
      <path
        fill="#95BF47"
        d="M223.774 57.34c-.201-1.46-1.48-2.268-2.537-2.357-1.055-.088-23.383-1.743-23.383-1.743s-15.507-15.395-17.209-17.099c-1.703-1.703-5.029-1.185-6.32-.805-.19.056-3.388 1.043-8.678 2.68-5.18-14.906-14.322-28.604-30.405-28.604-.444 0-.901.018-1.358.044C129.31 3.407 123.644.779 118.75.779c-37.465 0-55.364 46.835-60.976 70.635-14.558 4.511-24.9 7.718-26.221 8.133-8.126 2.549-8.383 2.805-9.45 10.462C21.3 95.806.038 260.235.038 260.235l165.678 31.042 89.77-19.42S223.973 58.8 223.774 57.34zM156.49 40.848l-14.019 4.339c.005-.988.01-1.96.01-3.023 0-9.264-1.286-16.723-3.349-22.636 8.287 1.04 13.806 10.469 17.358 21.32zm-27.638-19.483c2.304 5.773 3.802 14.058 3.802 25.238 0 .572-.005 1.095-.01 1.624-9.117 2.824-19.024 5.89-28.953 8.966 5.575-21.516 16.025-31.908 25.161-35.828zm-11.131-10.537c1.617 0 3.246.549 4.805 1.622-12.007 5.65-24.877 19.88-30.312 48.297l-22.886 7.088C75.694 46.16 90.81 10.828 117.72 10.828z"
      />
      <path
        fill="#5E8E3E"
        d="M221.237 54.983c-1.055-.088-23.383-1.743-23.383-1.743s-15.507-15.395-17.209-17.099c-.637-.634-1.496-.959-2.394-1.099l-12.527 256.233 89.762-19.418S223.972 58.8 223.774 57.34c-.201-1.46-1.48-2.268-2.537-2.357z"
      />
      <path
        fill="#FFF"
        d="M135.242 104.585l-11.069 32.926s-9.698-5.176-21.586-5.176c-17.428 0-18.305 10.937-18.305 13.693 0 15.038 39.2 20.8 39.2 56.024 0 27.713-17.577 45.558-41.277 45.558-28.44 0-42.984-17.7-42.984-17.7l7.615-25.16s14.95 12.835 27.565 12.835c8.243 0 11.596-6.49 11.596-11.232 0-19.616-32.16-20.491-32.16-52.724 0-27.129 19.472-53.382 58.778-53.382 15.145 0 22.622 4.338 22.622 4.338z"
      />
    </svg>
  );
}

export function ShopifyButton({ disabled }: { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [shop, setShop] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [redirecting, setRedirecting] = useState(false);

  // Close on Escape while the modal is open.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  function handleContinue(e: React.FormEvent) {
    e.preventDefault();
    const domain = normalizeShopDomain(shop);
    if (!domain) {
      setError("Enter a valid store URL, e.g. your-store.myshopify.com");
      return;
    }
    setError(null);
    setRedirecting(true);
    // Hand off to the backend OAuth install route (full-page redirect → Shopify).
    window.location.href = `${API_BASE}/auth/shopify/install?shop=${encodeURIComponent(domain)}`;
  }

  return (
    <>
      <motion.button
        type="button"
        disabled={disabled}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        whileHover={{ scale: disabled ? 1 : 1.01 }}
        whileTap={{ scale: disabled ? 1 : 0.99 }}
        className="w-full flex items-center justify-center gap-3 h-12 rounded-xl border border-border-light bg-white hover:bg-surface-muted/50 hover:border-border text-sm font-medium text-foreground transition-all disabled:opacity-60 disabled:cursor-not-allowed"
      >
        <ShopifyGlyph className="w-5 h-5" />
        Continue with Shopify
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <div
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              onClick={() => setOpen(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ type: "spring", damping: 26, stiffness: 320 }}
              className="relative w-full max-w-[420px] bg-background-elevated border border-border-light rounded-2xl shadow-2xl overflow-hidden"
              role="dialog"
              aria-modal="true"
              aria-label="Sign in with Shopify"
            >
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="absolute top-4 right-4 p-1.5 rounded-lg text-muted hover:text-foreground hover:bg-background transition-colors"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="px-6 pt-8 pb-6">
                <div className="flex flex-col items-center text-center mb-6">
                  <div className="flex items-center justify-center w-14 h-14 rounded-2xl bg-[#95BF47]/10 mb-4">
                    <ShopifyGlyph className="w-8 h-8" />
                  </div>
                  <h2 className="text-lg font-bold text-foreground">Sign in with Shopify</h2>
                  <p className="mt-1.5 text-sm text-muted leading-relaxed">
                    Enter your store URL and we&apos;ll take you to Shopify to
                    authorize sign-in.
                  </p>
                </div>

                <form onSubmit={handleContinue}>
                  <label className="block text-xs font-medium text-foreground mb-1.5">
                    Store URL
                  </label>
                  <div className="flex items-center h-12 rounded-xl border border-border-light bg-surface-muted/50 focus-within:border-primary/40 focus-within:ring-[3px] focus-within:ring-primary-bg transition-all">
                    <input
                      type="text"
                      value={shop}
                      onChange={(e) => {
                        setShop(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="your-store.myshopify.com"
                      autoFocus
                      disabled={redirecting}
                      className="flex-1 h-full px-4 text-sm font-medium text-foreground bg-transparent border-none outline-none placeholder:text-tertiary disabled:opacity-60"
                    />
                  </div>
                  {error && <p className="mt-2 text-xs text-error">{error}</p>}

                  <button
                    type="submit"
                    disabled={redirecting}
                    className="mt-4 w-full flex items-center justify-center gap-2 h-12 rounded-xl bg-[#95BF47] hover:bg-[#88b03f] text-white text-sm font-semibold transition-colors disabled:opacity-70 disabled:cursor-not-allowed"
                  >
                    {redirecting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Redirecting to Shopify…
                      </>
                    ) : (
                      <>
                        Continue
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>

                <p className="mt-4 text-center text-[11px] text-tertiary leading-relaxed">
                  You&apos;ll be redirected to Shopify to securely authorize
                  access. We never see your Shopify password.
                </p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
