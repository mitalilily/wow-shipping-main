import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { brand } from "@/config";
import { CompanyHero, CtaBand, BtnPrimary, BtnGhostDark, NAVY, SLATE, HEADING_FONT } from "./companyUi";

/* ═══════════════════════════════════════════════════════════ DATA */

const LAST_UPDATED = "25 June 2026";

const sections = [
  {
    id: "info",
    title: "1. Information we collect",
    paras: [
      `When you register on ${brand.name}, we collect information you provide directly — including your name, email address, mobile number, company name, and GST details where applicable.`,
      "We also collect information automatically as you use our platform — such as shipment data, order details, carrier interactions, IP address, device information, and usage patterns within the dashboard.",
    ],
  },
  {
    id: "use",
    title: "2. How we use information",
    paras: [
      `We use your information to provide and improve ${brand.name}'s services — including rate comparison, shipment booking, tracking, AI recommendations, and billing.`,
      "We also use aggregated, anonymised data to improve our AI models and build better product features. We will never sell your personal information to third parties.",
    ],
  },
  {
    id: "cookies",
    title: "3. Cookies & tracking",
    paras: [
      `${brand.name} uses essential cookies to keep you logged in and maintain your session. We also use analytics cookies (such as Google Analytics) to understand how the platform is used.`,
      "You can disable non-essential cookies via your browser settings at any time. Disabling essential cookies may affect your ability to use the platform.",
    ],
  },
  {
    id: "sharing",
    title: "4. Data sharing",
    paras: [
      "We share your shipment and order data with the courier partners you select when booking shipments. This is required to process your deliveries.",
      "We do not share your data with advertisers, data brokers, or unrelated third parties. We may share data with service providers (such as cloud infrastructure and payment processors) who are bound by strict data protection agreements.",
    ],
  },
  {
    id: "rights",
    title: "5. Your rights",
    paras: [
      "You have the right to access, correct, or delete any personal information we hold about you. You can request an export of your data or ask us to erase your account at any time.",
      "To exercise any of these rights, email us at privacy@example.test. We will respond within 7 business days.",
    ],
  },
  {
    id: "retention",
    title: "6. Data retention",
    paras: [
      "We retain your account data for as long as your account is active. Shipment and transaction records are retained for 7 years as required under Indian tax and GST regulations.",
      "After account deletion, personal data is removed within 30 days, except where required by law.",
    ],
  },
  {
    id: "contact",
    title: "7. Contact us",
    paras: ["For any privacy-related queries, please contact our Data Protection Officer at privacy@example.test."],
  },
];

/* ═══════════════════════════════════════════════════════════ PAGE */

export function PrivacyPage() {
  const [active, setActive] = useState(sections[0].id);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setActive(entry.target.id);
        });
      },
      { rootMargin: "-30% 0px -60% 0px" },
    );
    sections.forEach((s) => {
      const el = document.getElementById(s.id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);

  return (
    <div style={{ background: "#fff" }}>
      <CompanyHero
        eyebrow="Legal"
        title="Privacy Policy"
        subtitle={`Last updated: ${LAST_UPDATED} · ${brand.legalName}`}
      />

      <section className="px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
        <div className="max-w-5xl mx-auto grid lg:grid-cols-[220px_1fr] gap-10 lg:gap-14">
          {/* Sticky nav */}
          <aside className="hidden lg:block">
            <div className="sticky top-28">
              <div className="text-[11px] font-bold uppercase tracking-[0.1em] mb-3" style={{ color: "#94A3B8" }}>
                Contents
              </div>
              <nav className="flex flex-col gap-1">
                {sections.map((s) => (
                  <a
                    key={s.id}
                    href={`#${s.id}`}
                    className="text-[13px] px-3 py-2 rounded-lg no-underline transition-colors"
                    style={
                      active === s.id
                        ? { background: "#EEF4FF", color: "#1560BD", fontWeight: 600 }
                        : { color: SLATE }
                    }
                  >
                    {s.title}
                  </a>
                ))}
              </nav>
            </div>
          </aside>

          {/* Body */}
          <div className="flex flex-col gap-10">
            {sections.map((s, i) => (
              <motion.div
                key={s.id}
                id={s.id}
                className="scroll-mt-28"
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-80px" }}
                transition={{ duration: 0.5, delay: Math.min(i, 3) * 0.05, ease: [0.22, 1, 0.36, 1] }}
              >
                <h2 className="text-xl font-extrabold mb-3" style={{ color: NAVY, fontFamily: HEADING_FONT }}>
                  {s.title}
                </h2>
                {s.paras.map((p) => (
                  <p key={p} className="text-sm leading-7 mb-3 last:mb-0" style={{ color: SLATE }}>
                    {p}
                  </p>
                ))}
                {s.id === "contact" && (
                  <div
                    className="mt-4 inline-flex flex-col gap-1 rounded-xl p-5"
                    style={{ background: "#F8FAFC", border: "1px solid #E5E7EB" }}
                  >
                    <span className="text-[13px] font-bold" style={{ color: NAVY }}>
                      {brand.legalName}
                    </span>
                    <span className="text-[13px]" style={{ color: SLATE }}>
                      {brand.contact.address.lines.join(", ")}
                    </span>
                    <a
                      href="mailto:privacy@example.test"
                      className="text-[13px] font-medium underline underline-offset-2"
                      style={{ color: "#1560BD" }}
                    >
                      privacy@example.test
                    </a>
                  </div>
                )}
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      <CtaBand
        title="Questions about"
        highlight="your data?"
        subtitle="Email us at privacy@example.test — we respond within 7 business days."
        buttons={
          <>
            <BtnPrimary href="mailto:privacy@example.test">Contact privacy team</BtnPrimary>
            <BtnGhostDark href="/">Back to home</BtnGhostDark>
          </>
        }
      />
    </div>
  );
}
