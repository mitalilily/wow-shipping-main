import { motion } from "framer-motion";
import { Truck, TrendingDown, ShieldCheck, Zap, Star } from "lucide-react";
import { animationConfig } from "@/config/animations";
import { AppLogo } from "@/components/common/AppLogo";
import { brand } from "@/config";

const highlights = [
  {
    icon: <Truck className="w-5 h-5" />,
    title: "50+ Courier Partners",
    description: "Every major carrier from one dashboard",
  },
  {
    icon: <TrendingDown className="w-5 h-5" />,
    title: "Save up to 30%",
    description: "Pre-negotiated rates, lower than direct",
  },
  {
    icon: <ShieldCheck className="w-5 h-5" />,
    title: "Secure & Reliable",
    description: "99.98% uptime, enterprise-grade security",
  },
  {
    icon: <Zap className="w-5 h-5" />,
    title: "Go Live in Minutes",
    description: "Quick setup — no technical expertise",
  },
];

export function BrandingPanel() {
  return (
    <div className="hidden lg:flex lg:w-[45%] xl:w-[42%] relative overflow-hidden hero-bg flex-col justify-between p-10 xl:p-14">
      <div className="hero-blob-1" />
      <div className="hero-blob-2" />

      {/* faint grid overlay */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.04]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(120,170,255,1) 1px,transparent 1px),linear-gradient(90deg,rgba(120,170,255,1) 1px,transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />

      <div className="relative z-10">
        <AppLogo size="lg" textClassName="text-white" className="mb-14" />
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: animationConfig.ease.out }}
        >
          <div className="inline-flex items-center gap-2 rounded-full px-3 py-1 mb-5 border border-white/15 bg-white/5">
            <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
            <span className="text-[11px] font-semibold text-sky-300">{brand.tagline}</span>
          </div>
          <h1 className="text-3xl xl:text-4xl font-bold text-white leading-tight mb-4">
            Start shipping
            <br />
            <span className="text-gradient-accent">smarter today</span>
          </h1>
          <p className="text-white/50 text-sm leading-relaxed max-w-sm">
            {brand.shortDescription}
          </p>
        </motion.div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, delay: 0.2, ease: animationConfig.ease.out }}
        className="relative z-10"
      >
        <div className="grid grid-cols-2 gap-3">
          {highlights.map((h) => (
            <div
              key={h.title}
              className="bg-white/[0.06] border border-white/[0.08] rounded-xl p-4 backdrop-blur-sm hover:bg-white/[0.09] transition-colors"
            >
              <div className="w-9 h-9 rounded-lg bg-accent/20 text-accent flex items-center justify-center mb-3">
                {h.icon}
              </div>
              <p className="text-sm font-semibold text-white mb-0.5">{h.title}</p>
              <p className="text-xs text-white/40 leading-relaxed">{h.description}</p>
            </div>
          ))}
        </div>

        {/* stats + trust strip */}
        <div className="mt-6 flex items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-white/[0.04] px-5 py-4 backdrop-blur-sm">
          {brand.stats.slice(0, 3).map((s) => (
            <div key={s.label} className="text-center">
              <div className="font-bold text-white text-lg leading-none">{s.value}</div>
              <div className="text-[10px] text-white/40 mt-1">{s.label}</div>
            </div>
          ))}
        </div>
        <div className="mt-4 flex items-center gap-2">
          <div className="flex gap-0.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Star key={i} className="w-3.5 h-3.5 fill-accent text-accent" />
            ))}
          </div>
          <span className="text-xs text-white/40">Trusted by 500+ Indian sellers</span>
        </div>
      </motion.div>
    </div>
  );
}
