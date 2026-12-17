import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Segmented } from "antd";
import {
  Calculator,
  ArrowRight,
  IndianRupee,
  Truck,
  Eye,
  Package,
  MapPin,
  Weight,
  Ruler,
  CreditCard,
  HandCoins,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { Container, PageHero, CtaBanner } from "@/components/common";
import { scrollFadeUp, staggeredChild, animationConfig } from "@/config/animations";
import { usePublicRateEstimate, type PublicRateOption } from "@/queries/usePublicTools";
import { formatCurrency } from "@/lib/utils";
import { brand } from "@/config";
import { LiveInternationalCalculator } from "@/pages/international/LiveInternationalCalculator";

const benefits = [
  {
    icon: <IndianRupee className="w-6 h-6" />,
    title: "Our Actual Rates",
    description:
      "The exact pricing you'll be billed on your shipments — no estimates, no hidden surcharges.",
  },
  {
    icon: <Truck className="w-6 h-6" />,
    title: "Every Service Tier",
    description:
      "Compare our surface and air options side-by-side and pick what suits the order.",
  },
  {
    icon: <Eye className="w-6 h-6" />,
    title: "Transparent Pricing",
    description:
      "See freight, COD fee, other charges, and total cost — no surprises.",
  },
];

/* ═══════════════════════════════════════════════════════════
   INPUT FIELD — extracted outside to prevent remount on every keystroke
   ═══════════════════════════════════════════════════════════ */

function InputField({
  name,
  label,
  placeholder,
  icon,
  type = "text",
  suffix,
  maxLength,
  step,
  min,
  value,
  focusedField,
  onChange,
  onFocus,
  onBlur,
}: {
  name: string;
  label: string;
  placeholder: string;
  icon: React.ReactNode;
  type?: string;
  suffix?: string;
  maxLength?: number;
  step?: string;
  min?: string;
  value: string;
  focusedField: string | null;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onFocus: (name: string) => void;
  onBlur: () => void;
}) {
  return (
    <motion.div
      animate={{ scale: focusedField === name ? 1.01 : 1 }}
      transition={{ type: "spring", stiffness: 400, damping: 25 }}
    >
      <label className="block text-xs font-medium text-muted mb-1.5">
        {label}
      </label>
      <div
        className={`relative flex items-center h-12 rounded-xl border-2 transition-all duration-200 ${
          focusedField === name
            ? "border-primary bg-primary/[0.03] shadow-md shadow-primary/10"
            : "border-border-light bg-background hover:border-primary/20"
        }`}
      >
        <span
          className={`flex items-center justify-center w-10 h-full transition-colors ${
            focusedField === name ? "text-primary" : "text-muted"
          }`}
        >
          {icon}
        </span>
        <input
          type={type}
          name={name}
          value={value}
          onChange={onChange}
          onFocus={() => onFocus(name)}
          onBlur={onBlur}
          placeholder={placeholder}
          maxLength={maxLength}
          step={step}
          min={min}
          className="flex-1 h-full pr-3 text-sm font-medium text-foreground bg-transparent border-none outline-none placeholder:text-tertiary"
        />
        {suffix && (
          <span className="pr-3 text-xs text-muted">{suffix}</span>
        )}
      </div>
    </motion.div>
  );
}

/* ═══════════════════════════════════════════════════════════
   RATE OPTION CARD — one anonymous service tier.
   Courier / service-provider identity is intentionally absent;
   the API never sends it to the public site.
   ═══════════════════════════════════════════════════════════ */

function RateOptionCard({
  option,
  index,
}: {
  option: PublicRateOption;
  index: number;
}) {
  const isAir = option.mode === "air";

  return (
    <motion.div
      initial={{ opacity: 0, x: -16 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ delay: index * 0.06, ease: animationConfig.ease.out }}
      className="bg-background border border-border-light rounded-xl p-4 sm:p-5 hover:border-primary/25 transition-colors"
    >
      <div className="flex items-center gap-4">
        <div
          className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
            isAir ? "bg-blue-50 text-blue-600" : "bg-emerald-50 text-emerald-600"
          }`}
        >
          <Truck className="w-5 h-5" />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">
              {option.serviceName}
            </span>
            <span
              className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-full ${
                isAir
                  ? "bg-blue-50 text-blue-600"
                  : "bg-emerald-50 text-emerald-600"
              }`}
            >
              {option.modeLabel}
            </span>
            {option.tag === "cheapest" && (
              <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded-full bg-accent/10 text-accent">
                Cheapest
              </span>
            )}
            {option.tag === "fastest" && (
              <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded-full bg-primary/10 text-primary">
                Fastest
              </span>
            )}
          </div>
          <p className="text-xs text-muted mt-1">
            Freight {formatCurrency(option.freightCharge)}
            {option.codCharges > 0 && ` · COD ${formatCurrency(option.codCharges)}`}
            {option.otherCharges > 0 &&
              ` · Other ${formatCurrency(option.otherCharges)}`}
          </p>
        </div>

        <div className="text-right ml-2 sm:ml-4">
          <div className="text-xl font-bold text-foreground">
            {formatCurrency(option.totalCharge)}
          </div>
          <p className="text-[10px] text-muted uppercase tracking-wide">Total</p>
        </div>
      </div>
    </motion.div>
  );
}

/* ═══════════════════════════════════════════════════════════
   RATE CALCULATOR PAGE
   ═══════════════════════════════════════════════════════════ */

export function RateCalculatorPage() {
  const [routeType, setRouteType] = useState<"domestic" | "international">("domestic");
  const [formData, setFormData] = useState({
    origin: "",
    destination: "",
    weight: "",
    length: "",
    width: "",
    height: "",
    paymentMode: "prepaid",
    orderAmount: "",
  });

  const rateMutation = usePublicRateEstimate();
  const rateData = rateMutation.data ?? null;
  const loading = rateMutation.isPending;
  const error = rateMutation.error?.message ?? null;
  const [focusedField, setFocusedField] = useState<string | null>(null);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => {
    const { name, value } = e.target;
    const clean =
      name === "origin" || name === "destination" ? value.replace(/\D/g, "") : value;
    setFormData((prev) => ({ ...prev, [name]: clean }));
  };

  const handleFocus = (name: string) => setFocusedField(name);
  const handleBlur = () => setFocusedField(null);

  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    rateMutation.reset();

    const weightKg = parseFloat(formData.weight);
    if (formData.origin.length !== 6 || formData.destination.length !== 6 || !weightKg) {
      setValidationError(
        "Please enter a valid 6-digit origin & destination pincode and a package weight.",
      );
      return;
    }

    const isCod = formData.paymentMode === "cod";
    const orderAmount = parseFloat(formData.orderAmount) || 0;
    if (isCod && orderAmount <= 0) {
      setValidationError("Enter the order amount to calculate COD charges.");
      return;
    }

    // Dimensions are optional — the server derives volumetric weight when given.
    const l = parseFloat(formData.length) || undefined;
    const w = parseFloat(formData.width) || undefined;
    const h = parseFloat(formData.height) || undefined;

    rateMutation.mutate({
      origin: formData.origin,
      destination: formData.destination,
      weight: Math.ceil(weightKg * 1000), // kg → grams
      length: l,
      breadth: w,
      height: h,
      paymentType: isCod ? "cod" : "prepaid",
      orderAmount: isCod ? orderAmount : undefined,
    });
  };

  return (
    <>
      {/* ━━━ HERO ━━━ */}
      <PageHero
        badge="Rate Calculator"
        badgeVariant="accent"
        title={
          <>
            Compare{" "}
            <span className="text-gradient-accent">Shipping Rates</span>{" "}
            Instantly
          </>
        }
        subtitle={`Compare domestic and international shipping prices with ${brand.name}.`}
      />

      {/* ━━━ CALCULATOR ━━━ */}
      <section className="relative py-16 sm:py-24 bg-gradient-to-b from-[#F8F7FF] via-background to-white overflow-hidden">
        {/* Decorative orbs */}
        <div className="absolute top-10 -right-40 w-[500px] h-[500px] rounded-full bg-accent/[0.03] blur-3xl pointer-events-none" />
        <div className="absolute bottom-20 -left-32 w-96 h-96 rounded-full bg-primary/[0.03] blur-3xl pointer-events-none" />

        <Container maxWidth="lg" className="relative z-10">
          <div className="mb-4">
            <Segmented<"domestic" | "international">
              aria-label="Shipment type"
              value={routeType}
              onChange={setRouteType}
              options={[
                { label: "Domestic", value: "domestic" },
                { label: "International", value: "international" },
              ]}
            />
          </div>
          {routeType === "international" ? <LiveInternationalCalculator publicEstimate embedded /> : <>
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: animationConfig.ease.out }}
          >
            <form
              onSubmit={handleSubmit}
              className="relative bg-white border border-border-light rounded-2xl shadow-xl shadow-primary/[0.06] overflow-hidden"
            >
              {/* Gradient top accent */}
              <div className="h-1.5 bg-gradient-to-r from-accent via-accent/60 to-primary" />

              <div className="p-6 sm:p-8 lg:p-10">
                {/* Section label */}
                <div className="flex items-center gap-2.5 mb-8">
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-accent/10 to-accent/5 flex items-center justify-center text-accent">
                    <Calculator className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-foreground">
                      Shipment Details
                    </h2>
                    <p className="text-xs text-muted">
                      Fill in your package info to see rates
                    </p>
                  </div>
                </div>

                {/* Route section */}
                <div className="mb-6">
                  <div className="flex items-center gap-2 mb-3">
                    <div className="w-1 h-4 rounded-full bg-primary" />
                    <span className="text-xs font-semibold text-foreground/60 uppercase tracking-wider">
                      Route
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <InputField
                      name="origin"
                      label="Origin Pincode"
                      placeholder="e.g. 110001"
                      icon={<MapPin className="w-4 h-4" />}
                      maxLength={6}
                      value={formData.origin}
                      focusedField={focusedField}
                      onChange={handleChange}
                      onFocus={handleFocus}
                      onBlur={handleBlur}
                    />
                    <InputField
                      name="destination"
                      label="Destination Pincode"
                      placeholder="e.g. 400001"
                      icon={<MapPin className="w-4 h-4" />}
                      maxLength={6}
                      value={formData.destination}
                      focusedField={focusedField}
                      onChange={handleChange}
                      onFocus={handleFocus}
                      onBlur={handleBlur}
                    />
                  </div>
                </div>

                {/* Package section */}
                <div className="mb-6">
                  <div className="flex items-center gap-2 mb-3">
                    <div className="w-1 h-4 rounded-full bg-accent" />
                    <span className="text-xs font-semibold text-foreground/60 uppercase tracking-wider">
                      Package
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
                    <InputField
                      name="weight"
                      label="Package Weight"
                      placeholder="e.g. 0.5"
                      icon={<Weight className="w-4 h-4" />}
                      type="number"
                      suffix="kg"
                      step="0.1"
                      min="0"
                      value={formData.weight}
                      focusedField={focusedField}
                      onChange={handleChange}
                      onFocus={handleFocus}
                      onBlur={handleBlur}
                    />
                    <div>
                      <label className="block text-xs font-medium text-muted mb-1.5">
                        Dimensions{" "}
                        <span className="text-tertiary font-normal">
                          — optional
                        </span>
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {["length", "width", "height"].map((dim) => (
                          <motion.div
                            key={dim}
                            animate={{
                              scale: focusedField === dim ? 1.03 : 1,
                            }}
                            transition={{
                              type: "spring",
                              stiffness: 400,
                              damping: 25,
                            }}
                          >
                            <div
                              className={`flex items-center h-12 rounded-xl border-2 overflow-hidden transition-all duration-200 ${
                                focusedField === dim
                                  ? "border-primary bg-primary/[0.03] shadow-md shadow-primary/10"
                                  : "border-border-light bg-background hover:border-primary/20"
                              }`}
                            >
                              <span
                                className={`flex items-center justify-center w-7 shrink-0 transition-colors ${
                                  focusedField === dim
                                    ? "text-primary"
                                    : "text-muted"
                                }`}
                              >
                                <Ruler className="w-3 h-3" />
                              </span>
                              <input
                                type="number"
                                name={dim}
                                value={
                                  formData[dim as keyof typeof formData]
                                }
                                onChange={handleChange}
                                onFocus={() => setFocusedField(dim)}
                                onBlur={() => setFocusedField(null)}
                                placeholder={dim[0].toUpperCase()}
                                min="0"
                                className="min-w-0 flex-1 h-full pr-2 text-sm font-medium text-foreground bg-transparent border-none outline-none placeholder:text-tertiary"
                              />
                            </div>
                          </motion.div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Payment Mode */}
                <div className="mb-8">
                  <div className="flex items-center gap-2 mb-3">
                    <div className="w-1 h-4 rounded-full bg-emerald-500" />
                    <span className="text-xs font-semibold text-foreground/60 uppercase tracking-wider">
                      Payment
                    </span>
                  </div>
                  <div className="flex gap-3">
                    {[
                      {
                        value: "prepaid",
                        label: "Prepaid",
                        icon: <CreditCard className="w-4 h-4" />,
                      },
                      {
                        value: "cod",
                        label: "Cash on Delivery",
                        icon: <HandCoins className="w-4 h-4" />,
                      },
                    ].map((mode) => (
                      <motion.label
                        key={mode.value}
                        whileTap={{ scale: 0.97 }}
                        className={`flex items-center gap-2.5 px-4 py-3 rounded-xl border-2 text-sm font-medium cursor-pointer transition-all ${
                          formData.paymentMode === mode.value
                            ? "border-primary bg-primary/[0.04] text-primary shadow-sm shadow-primary/10"
                            : "border-border-light bg-background text-foreground/60 hover:border-primary/20"
                        }`}
                      >
                        <input
                          type="radio"
                          name="paymentMode"
                          value={mode.value}
                          checked={formData.paymentMode === mode.value}
                          onChange={handleChange}
                          className="sr-only"
                        />
                        <span
                          className={`transition-colors ${
                            formData.paymentMode === mode.value
                              ? "text-primary"
                              : "text-muted"
                          }`}
                        >
                          {mode.icon}
                        </span>
                        {mode.label}
                      </motion.label>
                    ))}
                  </div>

                  {/* COD needs the order value to price the COD fee */}
                  {formData.paymentMode === "cod" && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      className="mt-4 max-w-xs"
                    >
                      <InputField
                        name="orderAmount"
                        label="Order Amount (for COD fee)"
                        placeholder="e.g. 1500"
                        icon={<IndianRupee className="w-4 h-4" />}
                        type="number"
                        min="0"
                        value={formData.orderAmount}
                        focusedField={focusedField}
                        onChange={handleChange}
                        onFocus={handleFocus}
                        onBlur={handleBlur}
                      />
                    </motion.div>
                  )}
                </div>

                {/* Submit */}
                <motion.button
                  type="submit"
                  disabled={loading}
                  whileHover={{ scale: loading ? 1 : 1.02 }}
                  whileTap={{ scale: loading ? 1 : 0.98 }}
                  className="inline-flex items-center gap-2 px-8 py-3.5 text-sm font-semibold text-white bg-gradient-to-r from-accent to-accent-hover rounded-xl transition-all shadow-lg shadow-orange-500/20 hover:shadow-orange-500/35 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Calculating...
                    </>
                  ) : (
                    <>
                      Calculate Rates
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </motion.button>
              </div>
            </form>
          </motion.div>

          {/* ━━━ RESULTS ━━━ */}
          <AnimatePresence>
            {/* Loading state */}
            {loading && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.4, ease: animationConfig.ease.out }}
                className="mt-8"
              >
                <div className="bg-white border border-border-light rounded-2xl shadow-xl shadow-primary/[0.06] overflow-hidden">
                  <div className="h-1 bg-gradient-to-r from-primary to-accent" />
                  <div className="p-6 sm:p-8 flex items-center justify-center gap-3">
                    <Loader2 className="w-5 h-5 text-primary animate-spin" />
                    <span className="text-sm text-muted font-medium">
                      Calculating your shipping rates...
                    </span>
                  </div>
                </div>
              </motion.div>
            )}

            {/* Error state */}
            {(validationError || error) && !loading && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.4, ease: animationConfig.ease.out }}
                className="mt-8"
              >
                <div className="bg-white border border-red-200 rounded-2xl shadow-xl shadow-red-500/[0.06] overflow-hidden">
                  <div className="h-1 bg-gradient-to-r from-red-400 to-red-500" />
                  <div className="p-6 sm:p-8 flex items-center gap-3">
                    <AlertCircle className="w-5 h-5 text-red-500 shrink-0" />
                    <span className="text-sm text-red-600 font-medium">
                      {validationError || error}
                    </span>
                  </div>
                </div>
              </motion.div>
            )}

            {/* Rate results */}
            {rateData && !loading && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.4, ease: animationConfig.ease.out }}
                className="mt-8"
              >
                <div className="bg-white border border-border-light rounded-2xl shadow-xl shadow-primary/[0.06] overflow-hidden">
                  <div className="h-1 bg-gradient-to-r from-primary to-accent" />

                  <div className="p-6 sm:p-8">
                    <div className="flex items-center gap-2.5 mb-6">
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-primary/10 to-primary/5 flex items-center justify-center text-primary">
                        <Package className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="text-lg font-semibold text-foreground">
                          Your Shipping Rates
                        </h3>
                        <p className="text-xs text-muted">
                          {rateData.zone.name} (Zone {rateData.zone.code}) &middot;
                          Chargeable weight {rateData.chargeableWeight}g
                        </p>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {rateData.options.map((option, i) => (
                        <RateOptionCard key={option.id} option={option} index={i} />
                      ))}
                    </div>

                    <p className="text-[11px] text-muted mt-5 leading-relaxed">
                      Rates are exclusive of GST and are based on the chargeable
                      weight (higher of dead weight and volumetric weight). Final
                      billing is done on the weight captured by the delivery hub.
                    </p>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          </>}
        </Container>
      </section>

      {/* ━━━ BENEFITS ━━━ */}
      {routeType === "domestic" && <section className="py-16 sm:py-24 bg-background">
        <Container maxWidth="xl">
          <motion.div {...scrollFadeUp} className="text-center mb-12 sm:mb-16">
            <h2 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-foreground mb-4">
              Why use our{" "}
              <span className="text-gradient-primary">rate calculator</span>
            </h2>
            <p className="text-muted max-w-xl mx-auto leading-relaxed">
              Stop visiting individual courier websites. Compare all rates in
              one go.
            </p>
          </motion.div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
            {benefits.map((b, i) => (
              <motion.div
                key={b.title}
                {...staggeredChild(i, 0.15)}
                className="text-center"
              >
                <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-primary-bg text-primary mb-5">
                  {b.icon}
                </div>
                <h3 className="text-lg font-semibold text-foreground mb-2">
                  {b.title}
                </h3>
                <p className="text-sm text-muted leading-relaxed max-w-xs mx-auto">
                  {b.description}
                </p>
              </motion.div>
            ))}
          </div>
        </Container>
      </section>}

      {/* ━━━ CTA BANNER ━━━ */}
      <CtaBanner
        title={
          <>
            Get the cheapest rates
            <br />
            on every shipment
          </>
        }
        subtitle="Sign up for free and access pre-negotiated rates that save you up to 50% on shipping costs."
        primaryCta={{ label: "Start Shipping Free", href: "/signup" }}
        secondaryCta={{ label: "Explore Platform", href: "/platform" }}
      />
    </>
  );
}
