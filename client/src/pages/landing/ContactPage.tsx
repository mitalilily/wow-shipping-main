import { useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { Phone, HelpCircle, Users, MapPin, ArrowRight } from "lucide-react";
import { brand } from "@/config";
import { api } from "@/lib/api";
import {
  CompanyHero,
  CtaBand,
  BtnPrimary,
  BtnGhostDark,
  reveal,
  revealDelay,
  NAVY,
  ORANGE,
  SLATE,
  HEADING_FONT,
} from "./companyUi";

/* ═══════════════════════════════════════════════════════════ DATA */

const channels = [
  {
    icon: <Phone className="w-5 h-5" style={{ color: "#1560BD" }} strokeWidth={2.2} />,
    tint: "#EEF4FF",
    color: "#1560BD",
    title: "Talk to sales",
    body: `Interested in ${brand.name} for your business? Our team will walk you through plans, pricing, and setup.`,
    contact: "sales@example.test",
    href: "mailto:sales@example.test",
  },
  {
    icon: <HelpCircle className="w-5 h-5" style={{ color: ORANGE }} strokeWidth={2.2} />,
    tint: "#FFF4EA",
    color: ORANGE,
    title: "Seller support",
    body: `Already using ${brand.name}? Raise a ticket or chat with our support team — available Mon–Sat, 9am–7pm IST.`,
    contact: "support@example.test",
    href: "mailto:support@example.test",
  },
  {
    icon: <Users className="w-5 h-5" style={{ color: "#16A34A" }} strokeWidth={2.2} />,
    tint: "#EAF3DE",
    color: "#16A34A",
    title: "Partnerships",
    body: "Courier, technology, or channel partnerships — let's build something together.",
    contact: "partners@example.test",
    href: "mailto:partners@example.test",
  },
];

const subjects = ["Sales enquiry", "Seller support", "Partnership", "Other"];

const inputClass =
  "w-full h-11 px-3.5 rounded-[9px] text-sm outline-none transition-all bg-white border border-[#E5E7EB] focus:border-[#1560BD] focus:ring-2 focus:ring-[#1560BD]/10";

/* ═══════════════════════════════════════════════════════════ PAGE */

export function ContactPage() {
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setSubmitting(true);
    try {
      const fields = new FormData(form);
      await api.post('/public/contact-enquiries',Object.fromEntries(fields.entries()));
      form.reset();
      toast.success("Thanks for reaching out!", {
        description: "We'll get back to you within one business day.",
      });
    } catch {
      toast.error("Your message could not be sent. Please try again.");
    } finally { setSubmitting(false); }
  }

  return (
    <div style={{ background: "#fff" }}>
      <CompanyHero
        eyebrow="Get in touch"
        title="We're here to help."
        subtitle="Sales, support, partnerships — reach out and we'll get back to you within one business day."
      />

      <section className="px-4 sm:px-6 lg:px-8 py-16 sm:py-20">
        <div className="max-w-6xl mx-auto grid lg:grid-cols-[1fr_1.15fr] gap-8 lg:gap-12 items-start">
          {/* LEFT — channels */}
          <div className="flex flex-col gap-4">
            {channels.map((c, i) => (
              <motion.a
                key={c.title}
                href={c.href}
                {...revealDelay(i, 0.08)}
                whileHover={{ y: -4 }}
                className="group rounded-2xl bg-white p-6 flex gap-4 items-start no-underline transition-shadow hover:shadow-lg hover:shadow-slate-200/60"
                style={{ border: "1px solid #E5E7EB" }}
              >
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110"
                  style={{ background: c.tint }}
                >
                  {c.icon}
                </div>
                <div>
                  <div className="text-[15px] font-extrabold mb-1" style={{ color: NAVY, fontFamily: HEADING_FONT }}>
                    {c.title}
                  </div>
                  <div className="text-[13px] leading-relaxed mb-2" style={{ color: SLATE }}>
                    {c.body}
                  </div>
                  <div className="inline-flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: c.color }}>
                    {c.contact}
                    <ArrowRight className="w-3.5 h-3.5 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all" />
                  </div>
                </div>
              </motion.a>
            ))}

            {/* Office */}
            <motion.div
              {...revealDelay(channels.length, 0.08)}
              className="rounded-2xl bg-white p-6 flex gap-4 items-start"
              style={{ border: "1px solid #E5E7EB" }}
            >
              <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: "#F8FAFC" }}>
                <MapPin className="w-5 h-5" style={{ color: SLATE }} strokeWidth={2.2} />
              </div>
              <div>
                <div className="text-[15px] font-extrabold mb-1" style={{ color: NAVY, fontFamily: HEADING_FONT }}>
                  Office
                </div>
                <div className="text-[13px] leading-relaxed" style={{ color: SLATE }}>
                  {brand.legalName}
                  {brand.contact.address.lines.map((line) => (
                    <span key={line}>
                      <br />
                      {line}
                    </span>
                  ))}
                </div>
              </div>
            </motion.div>
          </div>

          {/* RIGHT — form */}
          <motion.div {...reveal} className="rounded-2xl bg-white p-6 sm:p-8" style={{ border: "1px solid #E5E7EB" }}>
            <div className="text-lg font-extrabold mb-1" style={{ color: NAVY, fontFamily: HEADING_FONT }}>
              Send us a message
            </div>
            <p className="text-[13px] mb-6" style={{ color: "#94A3B8" }}>
              We'll reply within one business day.
            </p>

            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <Field label="Full name">
                  <input required name="name" className={inputClass} style={fieldStyle} placeholder="Your name" />
                </Field>
                <Field label="Email">
                  <input required type="email" name="email" className={inputClass} style={fieldStyle} placeholder="you@example.com" />
                </Field>
              </div>
              <Field label="Company">
                <input name="company" className={inputClass} style={fieldStyle} placeholder="Your company name" />
              </Field>
              <Field label="I'm contacting about">
                <select name="subject" className={`${inputClass} cursor-pointer`} style={fieldStyle} defaultValue={subjects[0]}>
                  {subjects.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </Field>
              <Field label="Message">
                <textarea
                  required
                  name="message"
                  rows={5}
                  className={`${inputClass} h-auto py-3 resize-y`}
                  style={fieldStyle}
                  placeholder="Tell us how we can help..."
                />
              </Field>
              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-[10px] py-3.5 text-sm font-bold text-white transition-all hover:-translate-y-0.5 disabled:opacity-60 disabled:cursor-not-allowed disabled:translate-y-0"
                style={{ background: ORANGE }}
              >
                {submitting ? "Sending..." : "Send message"}
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>
          </motion.div>
        </div>
      </section>

      <CtaBand
        title="Need help"
        highlight="right now?"
        subtitle={`Set up your ${brand.name} account in under 5 minutes — no call required — or explore the platform first.`}
        buttons={
          <>
            <BtnPrimary href="/signup">Start shipping free</BtnPrimary>
            <BtnGhostDark href="/platform">Explore the platform</BtnGhostDark>
          </>
        }
      />
    </div>
  );
}

const fieldStyle = { color: NAVY } as const;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-semibold mb-1.5" style={{ color: NAVY }}>
        {label}
      </label>
      {children}
    </div>
  );
}
