import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  Search,
  Package,
  Truck,
  CheckCircle2,
  Clock,
  MapPin,
  ArrowRight,
  AlertCircle,
  Loader2,
  HelpCircle,
  ChevronDown,
} from "lucide-react";
import { Container, PageHero, CtaBanner } from "@/components/common";
import { scrollFadeUp, staggeredChild, animationConfig } from "@/config/animations";
import { brand } from "@/config";
import { apiAssetUrl } from "@/lib/api";
import { useDebounce } from "@/hooks/useDebounce";
import {
  usePublicTracking,
  type PublicTrackingEvent,
  type PublicTrackingResult,
} from "@/queries/usePublicTools";

/* ── Status presentation ───────────────────────────────────
   Kept local to the marketing site so it never leaks courier
   or service-provider naming into the public timeline. */

const STATUS_META: Record<string, { label: string; pill: string; dot: string }> = {
  draft: { label: "Draft", pill: "bg-gray-50 border-gray-200 text-gray-700", dot: "bg-gray-400" },
  created: { label: "Order Placed", pill: "bg-blue-50 border-blue-200 text-blue-700", dot: "bg-blue-500" },
  processing: { label: "Processing", pill: "bg-amber-50 border-amber-200 text-amber-700", dot: "bg-amber-500" },
  booked: { label: "Booked", pill: "bg-sky-50 border-sky-200 text-sky-700", dot: "bg-sky-500" },
  pickup_initiated: { label: "Pickup Initiated", pill: "bg-indigo-50 border-indigo-200 text-indigo-700", dot: "bg-indigo-500" },
  shipped: { label: "Shipped", pill: "bg-indigo-50 border-indigo-200 text-indigo-700", dot: "bg-indigo-500" },
  in_transit: { label: "In Transit", pill: "bg-purple-50 border-purple-200 text-purple-700", dot: "bg-purple-500" },
  out_for_delivery: { label: "Out for Delivery", pill: "bg-teal-50 border-teal-200 text-teal-700", dot: "bg-teal-500" },
  delivered: { label: "Delivered", pill: "bg-emerald-50 border-emerald-200 text-emerald-700", dot: "bg-emerald-500" },
  ndr: { label: "Delivery Attempted", pill: "bg-rose-50 border-rose-200 text-rose-700", dot: "bg-rose-500" },
  rto_initiated: { label: "Return Initiated", pill: "bg-orange-50 border-orange-200 text-orange-700", dot: "bg-orange-500" },
  rto_in_transit: { label: "Return In Transit", pill: "bg-fuchsia-50 border-fuchsia-200 text-fuchsia-700", dot: "bg-fuchsia-500" },
  rto_delivered: { label: "Returned", pill: "bg-red-50 border-red-200 text-red-700", dot: "bg-red-500" },
  cancelled: { label: "Cancelled", pill: "bg-gray-50 border-gray-200 text-gray-700", dot: "bg-gray-400" },
  lost: { label: "Lost", pill: "bg-red-50 border-red-200 text-red-700", dot: "bg-red-500" },
};

const FALLBACK_STATUS = {
  label: "In Progress",
  pill: "bg-blue-50 border-blue-200 text-blue-700",
  dot: "bg-blue-500",
};

function statusMeta(status: string | null) {
  if (!status) return FALLBACK_STATUS;
  return STATUS_META[status] ?? FALLBACK_STATUS;
}

function statusIcon(status: string | null) {
  switch (status) {
    case "delivered":
    case "rto_delivered":
      return <CheckCircle2 className="w-4.5 h-4.5" />;
    case "out_for_delivery":
    case "in_transit":
    case "shipped":
    case "rto_in_transit":
      return <Truck className="w-4.5 h-4.5" />;
    case "pickup_initiated":
    case "booked":
      return <Package className="w-4.5 h-4.5" />;
    default:
      return <Clock className="w-4.5 h-4.5" />;
  }
}

function formatWhen(iso: string | null): string {
  if (!iso) return "—";
  const localScan = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?$/.exec(iso);
  if (localScan) {
    const [, year, month, day, hour, minute] = localScan;
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${day} ${months[Number(month) - 1] || month} ${year}, ${hour}:${minute}`;
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    // The scan happened in India; a consignee reading this from anywhere else
    // should see the same clock the courier's own portal shows.
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatPlace(place: { city: string | null; state: string | null }): string {
  return [place.city, place.state].filter(Boolean).join(", ") || "—";
}

const faqs = [
  {
    question: "Where do I find my AWB / tracking number?",
    answer:
      "Your AWB (Air Waybill) number is printed on the shipping label and is shared via SMS or email once your order is shipped. You can also find it in your order details on the seller's website or app.",
  },
  {
    question: "How often is tracking information updated?",
    answer:
      "Tracking is updated in real-time as your package is scanned at each transit point. Updates typically appear within minutes of a scan event.",
  },
  {
    question: "What if my tracking shows no updates?",
    answer:
      "If there are no updates for 24-48 hours, the package is most likely moving between hubs. If it persists, contact our support team and we'll chase it up for you.",
  },
  {
    question: "Can I track multiple shipments at once?",
    answer: `Yes! On the ${brand.name} dashboard, you can track all your shipments in one view with real-time status, filters, and bulk actions. Sign up for free to access.`,
  },
];


/* ═══════════════════════════════════════════════════════════
   SHIPMENT SUMMARY — route, status and key timestamps.
   ═══════════════════════════════════════════════════════════ */

function ShipmentSummary({ shipment }: { shipment: PublicTrackingResult }) {
  const meta = shipment.courierException
    ? { label: shipment.courierException.label, pill: "bg-amber-50 border-amber-300 text-amber-900", dot: "bg-amber-500" }
    : statusMeta(shipment.status);
  const courierLogo = apiAssetUrl(shipment.courier.logoUrl);
  const courierName = shipment.courier.name ?? "Courier";

  const facts = [
    { label: "From", value: formatPlace(shipment.origin) },
    { label: "To", value: formatPlace(shipment.destination) },
    { label: "Booked On", value: formatWhen(shipment.bookedAt) },
    {
      label: shipment.deliveredAt ? "Delivered On" : "Picked Up On",
      value: formatWhen(shipment.deliveredAt ?? shipment.pickedUpAt),
    },
  ].filter((fact) => fact.value !== "—");

  return (
    <div className="bg-background border border-border-light rounded-2xl p-6 sm:p-8 mb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-border-light bg-white overflow-hidden shrink-0">
              {courierLogo ? (
                <img
                  src={courierLogo}
                  alt={`${courierName} logo`}
                  className="max-h-9 max-w-9 object-contain"
                  loading="lazy"
                />
              ) : (
                <Truck className="w-5 h-5 text-primary" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs text-muted uppercase tracking-wide mb-1">
                Courier Partner
              </p>
              <p className="text-sm font-semibold text-foreground truncate">
                {courierName}
              </p>
            </div>
          </div>
          <div className="mt-4">
            <p className="text-xs text-muted uppercase tracking-wide mb-1">
              Tracking Number
            </p>
            <p className="text-lg font-bold text-foreground font-mono break-all">
              {shipment.awb}
            </p>
          </div>
        </div>
        <div
          className={`flex items-center gap-2 px-3.5 py-1.5 border rounded-full ${meta.pill}`}
        >
          <span className={`w-2 h-2 rounded-full ${meta.dot}`} />
          <span className="text-xs font-semibold">{meta.label}</span>
        </div>
      </div>

      {shipment.currentStatusText && (
        <p className="text-sm text-foreground/80 mb-6">
          {shipment.currentStatusText}
        </p>
      )}

      {facts.length > 0 && <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {facts.map((f) => (
          <div key={f.label}>
            <p className="text-xs text-muted mb-1.5">{f.label}</p>
            <p className="text-sm font-medium text-foreground">{f.value}</p>
          </div>
        ))}
      </div>}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   SHIPMENT TIMELINE — scan history, newest first.
   ═══════════════════════════════════════════════════════════ */

function ShipmentTimeline({ shipment }: { shipment: PublicTrackingResult }) {
  const events: PublicTrackingEvent[] = shipment.events;

  return (
    <div className="bg-background border border-border-light rounded-2xl p-6 sm:p-8">
      <h3 className="text-lg font-semibold text-foreground mb-6">
        Shipment Timeline
      </h3>

      {events.length === 0 ? (
        <p className="text-sm text-muted leading-relaxed">
          No scan updates yet. Tracking events appear here as soon as the
          shipment is picked up and scanned.
        </p>
      ) : (
        <div className="space-y-0">
          {events.map((event, i) => {
            const meta = statusMeta(event.status);
            return (
              <div key={`${event.status}-${event.timestamp}-${i}`} className="relative flex gap-4">
                {i < events.length - 1 && (
                  <div className="absolute left-[15px] top-[36px] bottom-0 w-[2px] bg-gradient-to-b from-primary/20 to-primary/5" />
                )}

                <div
                  className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                    i === 0 ? `${meta.dot} text-white` : "bg-primary-bg text-primary"
                  }`}
                >
                  {statusIcon(event.status)}
                </div>

                <div className="flex-1 pb-6">
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <h4 className="text-sm font-semibold text-foreground">
                      {event.statusText || meta.label}
                    </h4>
                    <span className="text-xs text-muted shrink-0">
                      {formatWhen(event.timestamp)}
                    </span>
                  </div>
                  {event.location && (
                    <div className="flex items-center gap-1.5 mt-1">
                      <MapPin className="w-3 h-3 text-muted" />
                      <span className="text-xs text-muted">{event.location}</span>
                    </div>
                  )}
                  {event.remarks && event.remarks !== event.statusText && (
                    <p className="text-xs text-muted mt-1">{event.remarks}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TrackShipmentPage() {
  const [searchParams] = useSearchParams();
  const [awbNumber, setAwbNumber] = useState(searchParams.get("awb")?.trim() ?? "");
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const debouncedAwb = useDebounce(awbNumber.trim(), 700);
  const autoTracked = useRef("");

  const trackMutation = usePublicTracking();
  const currentLookup = trackMutation.variables === awbNumber.trim();
  const shipment = currentLookup ? trackMutation.data ?? null : null;
  const loading = currentLookup && trackMutation.isPending;
  const error = currentLookup ? trackMutation.error?.message ?? null : null;

  const handleTrack = (e: React.FormEvent) => {
    e.preventDefault();
    const awb = awbNumber.trim();
    if (!awb) return;
    autoTracked.current = awb;
    trackMutation.mutate(awb);
  };

  /**
   * `/track?awb=...` is the tracking URL we hand connected storefronts (and
   * therefore the link a buyer clicks from a Shopify/WooCommerce notification),
   * so arriving with an AWB must show the status, not an empty search box.
   */
  const autoAwb = searchParams.get("awb")?.trim() ?? "";
  useEffect(() => {
    if (autoAwb) setAwbNumber(autoAwb);
  }, [autoAwb]);
  useEffect(() => {
    if (!debouncedAwb) autoTracked.current = "";
    if (/^[A-Za-z0-9_/-]{6,64}$/.test(debouncedAwb) && autoTracked.current !== debouncedAwb) {
      autoTracked.current = debouncedAwb;
      trackMutation.mutate(debouncedAwb);
    }
  }, [debouncedAwb]);

  return (
    <>
      {/* ━━━ HERO WITH SEARCH ━━━ */}
      <PageHero
        badge="Track Shipment"
        badgeVariant="accent"
        title={
          <>
            Track Your Shipment in{" "}
            <span className="text-gradient-accent">Real-Time</span>
          </>
        }
        subtitle="Enter your AWB / tracking number to get the latest status of your shipment."
      >
        {/* Search Bar */}
        <motion.form
          onSubmit={handleTrack}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{
            delay: 0.3,
            duration: 0.5,
            ease: animationConfig.ease.out,
          }}
          className="max-w-xl mx-auto"
        >
          <div className="flex gap-2 bg-white rounded-xl border border-border shadow-lg shadow-primary/5 p-2">
            <div className="relative flex-1">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-muted pointer-events-none" />
              <input
                type="text"
                aria-label="AWB / tracking number"
                value={awbNumber}
                onChange={(e) => setAwbNumber(e.target.value)}
                placeholder="Enter AWB / tracking number"
                maxLength={64}
                className="w-full h-12 pl-10 pr-4 text-sm text-foreground bg-transparent border-none outline-none placeholder:text-tertiary"
              />
            </div>
            <button
              type="submit"
              disabled={loading || !awbNumber.trim()}
              className="inline-flex items-center gap-2 px-6 h-12 text-sm font-semibold text-white bg-accent hover:bg-accent-hover rounded-lg transition-all shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Tracking
                </>
              ) : (
                <>
                  Track
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
          <p className="text-xs text-muted text-center mt-3">
            Your AWB number is on the shipping label and in the dispatch
            SMS/email you received.
          </p>
        </motion.form>
      </PageHero>

      {/* ━━━ TRACKING RESULTS ━━━ */}
      <section className="py-16 sm:py-24 bg-white">
        <Container maxWidth="lg">
          <AnimatePresence mode="wait">
            {loading ? (
              <motion.div
                key="loading"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex items-center justify-center gap-3 py-16"
              >
                <Loader2 className="w-5 h-5 text-primary animate-spin" />
                <span className="text-sm text-muted font-medium">
                  Fetching the latest scans for {awbNumber.trim()}...
                </span>
              </motion.div>
            ) : error ? (
              <motion.div
                key="error"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.4, ease: animationConfig.ease.out }}
                className="max-w-xl mx-auto"
              >
                <div className="bg-white border border-red-200 rounded-2xl shadow-lg shadow-red-500/[0.05] overflow-hidden">
                  <div className="h-1 bg-gradient-to-r from-red-400 to-red-500" />
                  <div className="p-6 sm:p-8 flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-semibold text-red-600 mb-1">
                        {error}
                      </p>
                      <p className="text-xs text-muted leading-relaxed">
                        Tracking can take a few hours to appear after your order
                        is booked. If the number is correct and still not found,
                        reach out to our support team.
                      </p>
                    </div>
                  </div>
                </div>
              </motion.div>
            ) : shipment ? (
              <motion.div
                key="results"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.4, ease: animationConfig.ease.out }}
              >
                <ShipmentSummary shipment={shipment} />
                <ShipmentTimeline shipment={shipment} />
              </motion.div>
            ) : (
              /* Empty state */
              <motion.div
                key="empty"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="text-center py-12 sm:py-16"
              >
                <div className="inline-flex items-center justify-center w-20 h-20 rounded-3xl bg-primary-bg/50 text-primary/30 mb-6">
                  <Package className="w-10 h-10" />
                </div>
                <h3 className="text-xl font-semibold text-foreground mb-2">
                  Enter a tracking number
                </h3>
                <p className="text-sm text-muted max-w-md mx-auto leading-relaxed">
                  Type your AWB / tracking number in the search box above to see
                  live status and the full scan history of your shipment.
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </Container>
      </section>

      {/* ━━━ FAQ ━━━ */}
      <section className="py-16 sm:py-24 bg-background">
        <Container maxWidth="lg">
          <motion.div {...scrollFadeUp} className="text-center mb-12 sm:mb-16">
            <span className="inline-block px-3 py-1 text-xs font-semibold text-primary bg-primary-bg rounded-full mb-4">
              FAQs
            </span>
            <h2 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-foreground mb-4">
              Common{" "}
              <span className="text-gradient-primary">tracking questions</span>
            </h2>
          </motion.div>

          <div className="space-y-3 max-w-2xl mx-auto">
            {faqs.map((faq, i) => (
              <motion.div key={faq.question} {...staggeredChild(i)}>
                <div className="bg-white border border-border-light rounded-xl overflow-hidden">
                  <button
                    className="flex items-center justify-between w-full px-5 sm:px-6 py-4 text-left"
                    onClick={() =>
                      setOpenFaq(openFaq === i ? null : i)
                    }
                  >
                    <div className="flex items-center gap-3">
                      <HelpCircle className="w-4.5 h-4.5 text-primary shrink-0" />
                      <span className="text-sm font-semibold text-foreground">
                        {faq.question}
                      </span>
                    </div>
                    <ChevronDown
                      className={`w-4 h-4 text-muted shrink-0 ml-4 transition-transform ${
                        openFaq === i ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  <AnimatePresence>
                    {openFaq === i && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.2 }}
                        className="overflow-hidden"
                      >
                        <div className="px-5 sm:px-6 pb-4 pl-12 sm:pl-[3.25rem]">
                          <p className="text-sm text-muted leading-relaxed">
                            {faq.answer}
                          </p>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </motion.div>
            ))}
          </div>
        </Container>
      </section>

      {/* ━━━ CTA BANNER ━━━ */}
      <CtaBanner
        title={
          <>
            Want to track all
            <br />
            shipments in one place?
          </>
        }
        subtitle={`Sign up for the ${brand.name} dashboard and get a unified tracking view for every order, every courier.`}
        primaryCta={{ label: "Start Free Trial", href: "/signup" }}
        secondaryCta={{ label: "Explore Platform", href: "/platform" }}
      />
    </>
  );
}
