import { motion } from "framer-motion";
import {
  Briefcase,
  BadgeCheck,
  TrendingUp,
  Globe,
  Star,
  Heart,
  ArrowRight,
} from "lucide-react";
import {
  CompanyHero,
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
  type GradientKey,
} from "./companyUi";

/* ═══════════════════════════════════════════════════════════ DATA */

const perks: { icon: typeof Briefcase; grad: GradientKey; title: string; body: string }[] = [
  { icon: Briefcase, grad: "blue", title: "Ownership from day one", body: "No six-month ramp-up. You'll ship real features to real sellers from your very first week." },
  { icon: BadgeCheck, grad: "orange", title: "Work that matters", body: "The features you build directly impact thousands of Indian sellers shipping every single day." },
  { icon: TrendingUp, grad: "green", title: "Grow fast", body: "We're early-stage. The people who join now will lead teams as WOW Shipping scales." },
  { icon: Globe, grad: "purple", title: "Remote-friendly", body: "Based in Surat but open to remote across India for the right roles." },
  { icon: Star, grad: "teal", title: "Competitive pay", body: "Market-rate salaries, performance bonuses, and ESOPs for early joiners." },
  { icon: Heart, grad: "rose", title: "People-first culture", body: "No politics, no micromanagement — just good people doing good work." },
];

const roles = [
  { title: "Full-Stack Engineer (React + Node)", dept: "Engineering", tint: "#EEF4FF", color: "#1560BD", type: "Full-time", location: "Surat / Remote" },
  { title: "Product Manager — Logistics Intelligence", dept: "Product", tint: "#FFF4EA", color: ORANGE, type: "Full-time", location: "Surat" },
  { title: "Growth & Partnerships Manager", dept: "Growth", tint: "#EAF3DE", color: "#16A34A", type: "Full-time", location: "Surat / Remote" },
  { title: "UI/UX Designer", dept: "Design", tint: "#EDE9FE", color: "#7C3AED", type: "Full-time", location: "Remote" },
  { title: "Seller Success Executive", dept: "Customer", tint: "#ECFDF5", color: "#059669", type: "Full-time", location: "Surat" },
];

const hiring = [
  { n: "1", title: "Apply", body: "Send your CV and a short note on why WOW Shipping." },
  { n: "2", title: "Intro call", body: "A 30-minute chat with the hiring manager." },
  { n: "3", title: "Task / Interview", body: "A small practical task or technical discussion." },
  { n: "4", title: "Offer", body: "Decision within 5 working days. No ghosting." },
];

const stepStyle = [
  { background: "linear-gradient(145deg,#2B80E8,#1560BD)", color: "#fff", border: "none" },
  { background: "#fff", color: SLATE, border: "2px solid #E5E7EB" },
  { background: "#fff", color: SLATE, border: "2px solid #E5E7EB" },
  { background: "linear-gradient(145deg,#FF9D3A,#F07400)", color: "#fff", border: "none" },
];

/* ═══════════════════════════════════════════════════════════ PAGE */

export function CareersPage() {
  return (
    <div style={{ background: "#fff" }}>
      <CompanyHero
        eyebrow="Careers"
        title={
          <>
            Help build India's
            <br />
            Ecommerce OS.
          </>
        }
        subtitle="We're a small, focused team solving real problems for Indian sellers. If that excites you, we want to hear from you."
        ctas={
          <>
            <BtnPrimary href="#roles">View open roles</BtnPrimary>
            <BtnGhostDark href="mailto:careers@example.test">Email us</BtnGhostDark>
          </>
        }
      />

      {/* WHY JOIN */}
      <section className="px-4 sm:px-6 lg:px-8 py-16 sm:py-20">
        <motion.div {...reveal} className="max-w-2xl mx-auto text-center mb-12">
          <Kicker>Why work with us</Kicker>
          <Heading className="!leading-[1.2]">
            Small team. Big mission.
            <br />
            Real ownership.
          </Heading>
        </motion.div>

        <div className="max-w-5xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {perks.map((p, i) => (
            <motion.div
              key={p.title}
              {...revealDelay(i)}
              whileHover={{ y: -5 }}
              className="rounded-2xl bg-white p-6 transition-shadow hover:shadow-lg hover:shadow-slate-200/60"
              style={{ border: "1px solid #E5E7EB" }}
            >
              <IconSquare gradient={p.grad} size={42} className="mb-4">
                <p.icon className="w-5 h-5" strokeWidth={2.2} />
              </IconSquare>
              <div className="text-[15px] font-extrabold mb-2" style={{ color: NAVY, fontFamily: HEADING_FONT }}>
                {p.title}
              </div>
              <p className="text-[13px] leading-relaxed" style={{ color: SLATE }}>
                {p.body}
              </p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* OPEN ROLES */}
      <section
        id="roles"
        className="px-4 sm:px-6 lg:px-8 py-16 sm:py-20 scroll-mt-24"
        style={{ background: "#F8FAFC", borderTop: "1px solid #E5E7EB", borderBottom: "1px solid #E5E7EB" }}
      >
        <motion.div {...reveal} className="max-w-2xl mx-auto text-center mb-12">
          <Kicker>Open roles</Kicker>
          <Heading className="!leading-[1.2]">
            We're hiring across
            <br />
            tech, product & growth.
          </Heading>
        </motion.div>

        <div className="max-w-3xl mx-auto flex flex-col gap-3">
          {roles.map((r, i) => (
            <motion.div
              key={r.title}
              {...revealDelay(i, 0.07)}
              whileHover={{ x: 4 }}
              className="group rounded-xl bg-white p-5 sm:px-6 flex flex-col sm:flex-row sm:items-center gap-4 sm:justify-between transition-shadow hover:shadow-lg hover:shadow-slate-200/60"
              style={{ border: "1px solid #E5E7EB" }}
            >
              <div>
                <div className="text-[15px] font-extrabold mb-2" style={{ color: NAVY, fontFamily: HEADING_FONT }}>
                  {r.title}
                </div>
                <div className="flex flex-wrap gap-2">
                  <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full" style={{ background: r.tint, color: r.color }}>
                    {r.dept}
                  </span>
                  <span className="text-[11px] font-medium px-2.5 py-1 rounded-full" style={{ background: "#F8FAFC", color: SLATE }}>
                    {r.type}
                  </span>
                  <span className="text-[11px] font-medium px-2.5 py-1 rounded-full" style={{ background: "#F8FAFC", color: SLATE }}>
                    {r.location}
                  </span>
                </div>
              </div>
              <a
                href="mailto:careers@example.test"
                className="shrink-0 inline-flex items-center gap-1.5 rounded-[10px] px-5 py-2.5 text-[13px] font-bold text-white no-underline transition-transform hover:-translate-y-0.5"
                style={{ background: ORANGE }}
              >
                Apply now
                <ArrowRight className="w-4 h-4" />
              </a>
            </motion.div>
          ))}
        </div>

        <p className="text-center text-[13px] mt-8" style={{ color: "#94A3B8" }}>
          Don't see your role? Email us at{" "}
          <a href="mailto:careers@example.test" className="font-semibold underline underline-offset-2" style={{ color: "#1560BD" }}>
            careers@example.test
          </a>
        </p>
      </section>

      {/* HOW WE HIRE */}
      <section className="px-4 sm:px-6 lg:px-8 py-16 sm:py-20">
        <motion.div {...reveal} className="max-w-2xl mx-auto text-center mb-12">
          <Kicker>How we hire</Kicker>
          <Heading className="!leading-[1.2]">
            No nonsense. No long loops.
            <br />
            Just an honest conversation.
          </Heading>
        </motion.div>

        <div className="relative max-w-3xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          <div
            className="hidden lg:block absolute top-5 left-[12%] right-[12%] h-0.5"
            style={{ background: "linear-gradient(90deg,#1560BD,#F07400)" }}
            aria-hidden
          />
          {hiring.map((step, i) => (
            <motion.div key={step.n} {...revealDelay(i, 0.1)} className="relative text-center">
              <div
                className="w-10 h-10 rounded-full flex items-center justify-center text-[15px] font-extrabold mx-auto mb-3"
                style={{ ...stepStyle[i], fontFamily: HEADING_FONT, boxShadow: "0 0 0 8px #fff" }}
              >
                {step.n}
              </div>
              <div className="text-[13px] font-bold mb-1" style={{ color: NAVY, fontFamily: HEADING_FONT }}>
                {step.title}
              </div>
              <p className="text-[11px] leading-relaxed max-w-[12rem] mx-auto" style={{ color: "#94A3B8" }}>
                {step.body}
              </p>
            </motion.div>
          ))}
        </div>
      </section>

      <CtaBand
        title="Ready to build"
        highlight="something real?"
        subtitle="Join us in Surat — or remotely — and help shape the future of Indian ecommerce."
        buttons={
          <>
            <BtnPrimary href="mailto:careers@example.test">Email your CV</BtnPrimary>
            <BtnGhostDark href="/about">About WOW Shipping</BtnGhostDark>
          </>
        }
      />
    </div>
  );
}
