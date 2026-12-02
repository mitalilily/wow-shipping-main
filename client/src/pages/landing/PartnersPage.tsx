import { motion } from "framer-motion";
import {
  Building2,
  Code2,
  Youtube,
  GraduationCap,
  LayoutDashboard,
  Wallet,
  QrCode,
  Trophy,
  Headphones,
  Rocket,
} from "lucide-react";
import { brand } from "@/config";
import {
  CompanyHero,
  CtaBand,
  Kicker,
  Heading,
  IconSquare,
  BtnPrimary,
  BtnGhostDark,
  BtnLight,
  reveal,
  revealDelay,
  NAVY,
  ORANGE,
  SLATE,
  HEADING_FONT,
  type GradientKey,
} from "./companyUi";

/* ═══════════════════════════════════════════════════════════ DATA */

const audience: { icon: typeof Building2; grad: GradientKey; title: string; body: string }[] = [
  { icon: Building2, grad: "blue", title: "Marketing Agencies", body: "Working with D2C brands and ecommerce businesses." },
  { icon: Code2, grad: "orange", title: "Shopify Developers", body: "Building stores for sellers who need better shipping." },
  { icon: Youtube, grad: "rose", title: "Influencers & YouTubers", body: "With an audience of ecommerce sellers or founders." },
  { icon: GraduationCap, grad: "green", title: "Trainers & Consultants", body: "Teaching ecommerce courses or advising online businesses." },
];

const steps = [
  { n: "1", title: "Share your link", body: "Share your unique referral link with ecommerce sellers." },
  { n: "2", title: "They sign up", body: "Seller registers, verifies KYC, and starts shipping." },
  { n: "3", title: "You earn forever", body: "Commission credited every month on all their shipments." },
];

const rateCard = [
  { plan: "Lite", rate: "₹1.00 / shipment" },
  { plan: "Growth", rate: "₹0.80 / shipment" },
  { plan: "Pro", rate: "₹0.70 / shipment" },
  { plan: "Enterprise", rate: "₹0.50 / shipment" },
];

const benefits: { icon: typeof Building2; grad: GradientKey; title: string; body: string }[] = [
  { icon: LayoutDashboard, grad: "blue", title: "Real-time dashboard", body: "Track every seller, every shipment, and every rupee earned — live." },
  { icon: Wallet, grad: "orange", title: "Monthly payouts", body: "Direct bank transfer every month. Full invoice and GST-ready." },
  { icon: QrCode, grad: "green", title: "UTM + QR links", body: "Shareable referral links with UTM tracking and a QR code for offline sharing." },
  { icon: Trophy, grad: "purple", title: "Partner levels", body: "Starter → Silver → Gold → Platinum → Diamond. Unlock bonuses as you grow." },
  { icon: Headphones, grad: "teal", title: "Dedicated support", body: "Priority partner support via WhatsApp and email." },
  { icon: Rocket, grad: "rose", title: "Early access", body: "Gold+ partners get early access to new features and exclusive campaigns." },
];

const stepStyle = [
  { background: "linear-gradient(145deg,#2B80E8,#1560BD)", color: "#fff", border: "none" },
  { background: "#F8FAFC", color: SLATE, border: "2px solid #E5E7EB" },
  { background: "linear-gradient(145deg,#FF9D3A,#F07400)", color: "#fff", border: "none" },
];

/* ═══════════════════════════════════════════════════════════ PAGE */

export function PartnersPage() {
  return (
    <div style={{ background: "#fff" }}>
      <CompanyHero
        eyebrow="Partnerships"
        title={
          <>
            Grow with {brand.name}.
            <br />
            <span style={{ color: ORANGE }}>Earn every month.</span>
          </>
        }
        subtitle={`Refer Indian ecommerce sellers to ${brand.name} and earn recurring commission on every shipment they make — for as long as they ship.`}
        ctas={
          <>
            <BtnPrimary href="/signup">Become a partner</BtnPrimary>
            <BtnLight href="#rates">View rate card</BtnLight>
          </>
        }
      />

      {/* WHO IS IT FOR */}
      <section className="px-4 sm:px-6 lg:px-8 py-16 sm:py-20">
        <motion.div {...reveal} className="max-w-2xl mx-auto text-center mb-12">
          <Kicker>Who is this for</Kicker>
          <Heading className="!leading-[1.2]">
            If you know ecommerce sellers,
            <br />
            you can earn with {brand.name}.
          </Heading>
        </motion.div>

        <div className="max-w-5xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {audience.map((a, i) => (
            <motion.div
              key={a.title}
              {...revealDelay(i)}
              whileHover={{ y: -5 }}
              className="rounded-2xl bg-white p-6 text-center transition-shadow hover:shadow-lg hover:shadow-slate-200/60"
              style={{ border: "1px solid #E5E7EB" }}
            >
              <IconSquare gradient={a.grad} size={48} className="mx-auto mb-4">
                <a.icon className="w-[22px] h-[22px]" strokeWidth={2.2} />
              </IconSquare>
              <div className="text-sm font-extrabold mb-1.5" style={{ color: NAVY, fontFamily: HEADING_FONT }}>
                {a.title}
              </div>
              <p className="text-[12px] leading-relaxed" style={{ color: "#94A3B8" }}>
                {a.body}
              </p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section
        className="px-4 sm:px-6 lg:px-8 py-16 sm:py-20"
        style={{ background: "#F8FAFC", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}
      >
        <motion.div {...reveal} className="max-w-2xl mx-auto text-center mb-12">
          <Kicker>How it works</Kicker>
          <Heading className="!leading-[1.2]">
            Refer once.
            <br />
            Earn every month.
          </Heading>
        </motion.div>

        <div className="relative max-w-3xl mx-auto grid grid-cols-1 sm:grid-cols-3 gap-8">
          <div
            className="hidden sm:block absolute top-6 left-[16%] right-[16%] h-0.5"
            style={{ background: "linear-gradient(90deg,#1560BD,#F07400)" }}
            aria-hidden
          />
          {steps.map((s, i) => (
            <motion.div key={s.n} {...revealDelay(i, 0.12)} className="relative text-center">
              <div
                className="w-12 h-12 rounded-full flex items-center justify-center text-lg font-extrabold mx-auto mb-4"
                style={{ ...stepStyle[i], fontFamily: HEADING_FONT, boxShadow: "0 0 0 8px #F8FAFC" }}
              >
                {s.n}
              </div>
              <div className="text-sm font-extrabold mb-1.5" style={{ color: NAVY, fontFamily: HEADING_FONT }}>
                {s.title}
              </div>
              <p className="text-[12px] leading-relaxed max-w-[15rem] mx-auto" style={{ color: "#94A3B8" }}>
                {s.body}
              </p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* RATE CARD */}
      <section id="rates" className="px-4 sm:px-6 lg:px-8 py-16 sm:py-20 scroll-mt-24">
        <div className="max-w-6xl mx-auto grid lg:grid-cols-2 gap-12 lg:gap-16 items-start">
          <motion.div {...reveal}>
            <Kicker>Rate card</Kicker>
            <Heading>
              Simple, transparent
              <br />
              commission — per shipment.
            </Heading>
            <p className="mt-5 text-[15px] leading-7 mb-6" style={{ color: SLATE }}>
              You earn a fixed amount for every successful shipment made by your referred sellers. No
              caps, no minimum threshold to start earning.
            </p>
            <div className="rounded-xl px-5 py-4" style={{ background: "#FFF4EA", border: "1px solid #FFE0BD" }}>
              <div className="text-xs font-bold mb-1" style={{ color: "#854F0B" }}>
                Example calculation
              </div>
              <div className="text-[13px] leading-relaxed" style={{ color: NAVY }}>
                A seller ships <strong>1,200 orders</strong> on the Growth plan at{" "}
                <strong>₹0.80/shipment</strong> — you earn{" "}
                <strong style={{ color: ORANGE }}>₹960 this month</strong>, automatically.
              </div>
            </div>
          </motion.div>

          <motion.div
            {...reveal}
            className="rounded-2xl overflow-hidden bg-white"
            style={{ border: "1px solid #E5E7EB" }}
          >
            <div
              className="grid grid-cols-2 px-5 py-3 text-[11px] font-bold"
              style={{ background: "#F8FAFC", borderBottom: "1px solid #E5E7EB", color: SLATE }}
            >
              <span>Seller plan</span>
              <span className="text-right">Your commission</span>
            </div>
            {rateCard.map((r) => (
              <div
                key={r.plan}
                className="grid grid-cols-2 px-5 py-4 text-[13px] last:border-0"
                style={{ borderBottom: "1px solid #F1F5F9" }}
              >
                <span className="font-medium" style={{ color: NAVY }}>
                  {r.plan}
                </span>
                <span className="text-right font-bold" style={{ color: ORANGE }}>
                  {r.rate}
                </span>
              </div>
            ))}
          </motion.div>
        </div>
      </section>

      {/* BENEFITS */}
      <section
        className="px-4 sm:px-6 lg:px-8 py-16 sm:py-20"
        style={{ background: "#F8FAFC", borderTop: "1px solid #E5E7EB" }}
      >
        <motion.div {...reveal} className="max-w-2xl mx-auto text-center mb-12">
          <Kicker>Partner benefits</Kicker>
          <Heading>More than just commission.</Heading>
        </motion.div>

        <div className="max-w-5xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {benefits.map((b, i) => (
            <motion.div
              key={b.title}
              {...revealDelay(i)}
              whileHover={{ y: -4 }}
              className="flex gap-4 items-start rounded-2xl bg-white p-5 transition-shadow hover:shadow-lg hover:shadow-slate-200/60"
              style={{ border: "1px solid #E5E7EB" }}
            >
              <IconSquare gradient={b.grad} size={40}>
                <b.icon className="w-[18px] h-[18px]" strokeWidth={2.2} />
              </IconSquare>
              <div>
                <div className="text-[14px] font-extrabold mb-1" style={{ color: NAVY, fontFamily: HEADING_FONT }}>
                  {b.title}
                </div>
                <p className="text-[12px] leading-relaxed" style={{ color: SLATE }}>
                  {b.body}
                </p>
              </div>
            </motion.div>
          ))}
        </div>
      </section>

      <CtaBand
        title="Start earning"
        highlight="this month."
        subtitle="Register free in 2 minutes. Your first commission could arrive in your account next month."
        buttons={
          <>
            <BtnPrimary href="/signup">Become a partner</BtnPrimary>
            <BtnGhostDark href="/contact">Learn more</BtnGhostDark>
          </>
        }
      />
    </div>
  );
}
