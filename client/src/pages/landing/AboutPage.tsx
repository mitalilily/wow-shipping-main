import { motion } from "framer-motion";
import { Clock, Zap, Users, Sparkles, Heart, ShieldCheck, Check } from "lucide-react";
import { brand } from "@/config";
import {
  CompanyHero,
  StatBand,
  CtaBand,
  Kicker,
  Heading,
  IconSquare,
  BtnPrimary,
  BtnGhostDark,
  reveal,
  revealDelay,
  NAVY,
  ORANGE,
  SLATE,
  HEADING_FONT,
  GRADIENTS,
  type GradientKey,
} from "./companyUi";

/* ═══════════════════════════════════════════════════════════ DATA */

const stats = [
  { value: "2024", suffix: ".", label: "Year founded" },
  { value: "500", suffix: "+", label: "Active sellers" },
  { value: "50", suffix: "+", label: "Courier partners" },
  { value: "1.5M", suffix: "+", label: "Orders shipped" },
];

const timeline: { icon: typeof Clock; grad: GradientKey; year: string; body: string }[] = [
  {
    icon: Clock,
    grad: "blue",
    year: "2024 — Founded in Surat",
    body: "Started as a courier rate aggregator for Indian D2C brands.",
  },
  {
    icon: Zap,
    grad: "orange",
    year: "2025 — AI engine launched",
    body: "Rolled out AI courier selection, e-Heart business health, and the RTO Center.",
  },
  {
    icon: Users,
    grad: "green",
    year: "2026 — 500+ sellers, 50+ couriers",
    body: "1.5M+ orders shipped. India's Ecommerce Operating System.",
  },
];

const values: { icon: typeof Clock; grad: GradientKey; title: string; body: string }[] = [
  {
    icon: Sparkles,
    grad: "blue",
    title: "Intelligence first",
    body: "Every decision on the platform is backed by AI, not gut feel — carrier selection, delay prediction, cost optimisation, and RTO prevention.",
  },
  {
    icon: Heart,
    grad: "orange",
    title: "Seller obsessed",
    body: "We build for the seller, not the courier. Every feature exists to save time, cut costs, and grow profit — nothing else.",
  },
  {
    icon: ShieldCheck,
    grad: "green",
    title: "Transparent always",
    body: "No hidden charges, no opaque courier commissions, no confusing billing. One invoice, full clarity.",
  },
];

const beliefs = [
  "AI-powered courier selection on every single order",
  "Real profit visibility — not just the shipping cost",
  "RTO prediction before it becomes a loss",
  "One dashboard — every marketplace, every courier",
];

const team: { initials: string; name: string; role: string; note: string; grad: GradientKey }[] = [
  { initials: "PS", name: "Parth Shah", role: "Founder & CEO", note: "Vision, product strategy & partnerships", grad: "blue" },
  { initials: "RG", name: "Rahul Garg", role: "CTO", note: "Platform architecture & AI engine", grad: "orange" },
  { initials: "AM", name: "Anjali Mehta", role: "Head of Product", note: "UX, roadmap & seller experience", grad: "green" },
  { initials: "KP", name: "Karan Patel", role: "Head of Growth", note: "Onboarding, marketing & partnerships", grad: "purple" },
];

/* ═══════════════════════════════════════════════════════════ PAGE */

export function AboutPage() {
  return (
    <div style={{ background: "#fff" }}>
      <CompanyHero
        eyebrow="Company"
        title={
          <>
            Built in Surat.
            <br />
            Built for India.
          </>
        }
        subtitle={`${brand.name} was founded on one belief — Indian ecommerce businesses deserve smarter tools, not just cheaper courier rates.`}
      />

      <StatBand stats={stats} />

      {/* OUR STORY */}
      <section className="px-4 sm:px-6 lg:px-8 py-16 sm:py-20">
        <div className="max-w-6xl mx-auto grid lg:grid-cols-2 gap-12 lg:gap-16 items-center">
          <motion.div {...reveal}>
            <Kicker>Our story</Kicker>
            <Heading>
              We were sellers too.
              <br />
              We felt the same pain.
            </Heading>
            <p className="mt-5 text-[15px] leading-7" style={{ color: SLATE }}>
              In 2024, our founders were running an ecommerce business out of Surat. Every day
              started with the same questions — which courier is cheapest today? Which delivers best
              in this zone? Why did our RTO jump this month?
            </p>
            <p className="mt-4 text-[15px] leading-7" style={{ color: SLATE }}>
              There was no single platform that answered all of it. So we built one. {brand.name}{" "}
              started as a rate comparison tool and grew into India's Ecommerce Operating System —
              shipping, AI, profit tracking, and business intelligence in one place.
            </p>
          </motion.div>

          <motion.div
            {...reveal}
            className="rounded-2xl p-6 sm:p-8 flex flex-col gap-5"
            style={{ background: "#F8FAFC", border: "1px solid #E5E7EB" }}
          >
            {timeline.map((t) => (
              <div key={t.year} className="flex gap-4 items-start">
                <IconSquare gradient={t.grad} size={40}>
                  <t.icon className="w-[18px] h-[18px]" strokeWidth={2.4} />
                </IconSquare>
                <div>
                  <div className="text-[13px] font-bold mb-0.5" style={{ color: NAVY }}>
                    {t.year}
                  </div>
                  <div className="text-[13px] leading-relaxed" style={{ color: SLATE }}>
                    {t.body}
                  </div>
                </div>
              </div>
            ))}
          </motion.div>
        </div>
      </section>

      {/* MISSION */}
      <section
        className="px-4 sm:px-6 lg:px-8 py-16 sm:py-20"
        style={{ background: "#F8FAFC", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}
      >
        <motion.div {...reveal} className="max-w-2xl mx-auto text-center mb-12">
          <Kicker>Our mission</Kicker>
          <Heading className="!leading-[1.2]">
            Make Indian ecommerce
            <br />
            businesses unstoppable.
          </Heading>
          <p className="mt-4 text-[15px] leading-7" style={{ color: SLATE }}>
            Every Indian seller — from a first-time D2C founder to a large enterprise — deserves the
            same intelligence, automation, and cost savings that only the biggest players used to
            have.
          </p>
        </motion.div>

        <div className="max-w-5xl mx-auto grid md:grid-cols-3 gap-4">
          {values.map((v, i) => (
            <motion.div
              key={v.title}
              {...revealDelay(i)}
              whileHover={{ y: -5 }}
              className="rounded-2xl bg-white p-6 transition-shadow hover:shadow-lg hover:shadow-slate-200/60"
              style={{ border: "1px solid #E5E7EB" }}
            >
              <IconSquare gradient={v.grad} size={42} className="mb-4">
                <v.icon className="w-5 h-5" strokeWidth={2.2} />
              </IconSquare>
              <div className="text-[15px] font-extrabold mb-2" style={{ color: NAVY, fontFamily: HEADING_FONT }}>
                {v.title}
              </div>
              <p className="text-[13px] leading-relaxed" style={{ color: SLATE }}>
                {v.body}
              </p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* WHAT WE BELIEVE */}
      <section className="px-4 sm:px-6 lg:px-8 py-16 sm:py-20">
        <div className="max-w-6xl mx-auto grid lg:grid-cols-2 gap-12 lg:gap-16 items-center">
          <motion.div {...reveal}>
            <Kicker>What we believe</Kicker>
            <Heading>
              Logistics shouldn't be
              <br />a competitive disadvantage.
            </Heading>
            <p className="mt-5 text-[15px] leading-7" style={{ color: SLATE }}>
              A small brand shouldn't pay more per shipment than a large enterprise. A D2C founder in
              Surat should have the same shipping intelligence as a company shipping ten lakh orders
              a month. Better data leads to better decisions — at the right moment, on every order.
            </p>
          </motion.div>

          <div className="flex flex-col gap-3">
            {beliefs.map((b, i) => (
              <motion.div
                key={b}
                {...revealDelay(i, 0.08)}
                className="flex items-center gap-3 rounded-xl px-5 py-4"
                style={{ background: "#F8FAFC", border: "1px solid #E5E7EB" }}
              >
                <span
                  className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                  style={{ background: "#FFF4EA" }}
                >
                  <Check className="w-4 h-4" style={{ color: ORANGE }} strokeWidth={3} />
                </span>
                <span className="text-sm font-medium" style={{ color: NAVY }}>
                  {b}
                </span>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* TEAM */}
      <section
        className="px-4 sm:px-6 lg:px-8 py-16 sm:py-20"
        style={{ background: "#F8FAFC", borderTop: "1px solid #E5E7EB" }}
      >
        <motion.div {...reveal} className="max-w-2xl mx-auto text-center mb-12">
          <Kicker>The team</Kicker>
          <Heading className="!leading-[1.2]">
            People who actually care
            <br />
            about your shipments.
          </Heading>
          <p className="mt-4 text-[15px] leading-7" style={{ color: SLATE }}>
            A small, focused team from Surat — engineers, product thinkers, and logistics veterans
            who have seen the problem from both sides.
          </p>
        </motion.div>

        <div className="max-w-5xl mx-auto grid grid-cols-2 lg:grid-cols-4 gap-4">
          {team.map((m, i) => (
            <motion.div
              key={m.name}
              {...revealDelay(i)}
              whileHover={{ y: -5 }}
              className="rounded-2xl bg-white p-6 text-center transition-shadow hover:shadow-lg hover:shadow-slate-200/60"
              style={{ border: "1px solid #E5E7EB" }}
            >
              <div
                className="w-16 h-16 rounded-full flex items-center justify-center text-white text-lg font-extrabold mx-auto mb-4"
                style={{ background: GRADIENTS[m.grad], fontFamily: HEADING_FONT }}
              >
                {m.initials}
              </div>
              <div className="text-sm font-extrabold" style={{ color: NAVY, fontFamily: HEADING_FONT }}>
                {m.name}
              </div>
              <div className="text-[11px] font-semibold mt-1 mb-1.5" style={{ color: ORANGE }}>
                {m.role}
              </div>
              <div className="text-[11px] leading-relaxed" style={{ color: "#94A3B8" }}>
                {m.note}
              </div>
            </motion.div>
          ))}
        </div>
      </section>

      <CtaBand
        title="Built in Surat."
        highlight="Made for India."
        subtitle="Proud to be building world-class logistics software from India, for Indian ecommerce businesses."
        buttons={
          <>
            <BtnPrimary href="/careers">Join our team</BtnPrimary>
            <BtnGhostDark href="/contact">Get in touch</BtnGhostDark>
          </>
        }
      />
    </div>
  );
}
