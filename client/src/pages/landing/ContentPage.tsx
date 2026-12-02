import { motion } from "framer-motion";
import { Container, PageHero, CtaBanner } from "@/components/common";
import { scrollFadeUp } from "@/config/animations";
import { brand } from "@/config";

/* ═══════════════════════════════════════════════════════════
   Generic marketing content page.

   NOTE: Body copy below is placeholder Lorem Ipsum so the UI/layout
   is clear for review. Final copy for About Us / Contact (and any
   legal text the client wants reviewed by counsel) will be supplied
   by the client and dropped into `pageContent` below.
   ═══════════════════════════════════════════════════════════ */

const LOREM = [
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.",
  "Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.",
  "Sed ut perspiciatis unde omnis iste natus error sit voluptatem accusantium doloremque laudantium, totam rem aperiam, eaque ipsa quae ab illo inventore veritatis et quasi architecto beatae vitae dicta sunt explicabo.",
];

interface Section {
  heading: string;
  paragraphs: string[];
}

interface PageData {
  badge: string;
  badgeVariant?: "primary" | "accent";
  title: string;
  subtitle: string;
  sections: Section[];
}

/** Build a set of lorem sections with the given headings. */
function lorem(headings: string[]): Section[] {
  return headings.map((heading, i) => ({
    heading,
    paragraphs: [LOREM[i % LOREM.length], LOREM[(i + 1) % LOREM.length]],
  }));
}

export const pageContent: Record<string, PageData> = {
  about: {
    badge: "Company",
    title: "About Us",
    subtitle:
      "Placeholder intro — final About Us copy will be provided by the client.",
    sections: lorem(["Our Story", "Our Mission", "What We Believe", "The Team"]),
  },
  careers: {
    badge: "Careers",
    badgeVariant: "accent",
    title: "Careers",
    subtitle:
      "Join the team building India's ecommerce operating system. Open roles and details coming soon.",
    sections: lorem(["Why Work With Us", "Life at the Company", "Open Roles", "How We Hire"]),
  },
  contact: {
    badge: "Get in touch",
    title: "Contact Us",
    subtitle:
      "Placeholder intro — final Contact details and form will be wired with the client's content.",
    sections: lorem(["Talk to Sales", "Support", "Office Hours"]),
  },
  partners: {
    badge: "Partnerships",
    badgeVariant: "accent",
    title: "Partner With Us",
    subtitle:
      "Grow with us as a courier, technology, or channel partner. Placeholder content for layout review.",
    sections: lorem(["Partnership Programs", "Why Partner With Us", "Become a Partner"]),
  },
  terms: {
    badge: "Legal",
    title: "Terms of Service",
    subtitle:
      "Placeholder terms for layout review only — not legally binding. Final terms to be supplied by the client.",
    sections: lorem([
      "1. Acceptance of Terms",
      "2. Use of the Service",
      "3. Accounts & Responsibilities",
      "4. Payments & Fees",
      "5. Limitation of Liability",
      "6. Changes to These Terms",
    ]),
  },
  privacy: {
    badge: "Legal",
    title: "Privacy Policy",
    subtitle:
      "Placeholder policy for layout review only. Final privacy policy to be supplied by the client.",
    sections: lorem([
      "1. Information We Collect",
      "2. How We Use Information",
      "3. Cookies & Tracking",
      "4. Data Sharing",
      "5. Your Rights",
      "6. Contact",
    ]),
  },
  refund: {
    badge: "Legal",
    title: "Refund Policy",
    subtitle:
      "Placeholder policy for layout review only. Final refund policy to be supplied by the client.",
    sections: lorem(["1. Eligibility", "2. Refund Process", "3. Timelines", "4. Exceptions"]),
  },
  cookies: {
    badge: "Legal",
    title: "Cookie Policy",
    subtitle:
      "Placeholder policy for layout review only. Final cookie policy to be supplied by the client.",
    sections: lorem(["1. What Are Cookies", "2. Cookies We Use", "3. Managing Cookies"]),
  },
};

export function ContentPage({ slug }: { slug: keyof typeof pageContent }) {
  const data = pageContent[slug];

  return (
    <div className="bg-background">
      <PageHero
        badge={data.badge}
        badgeVariant={data.badgeVariant}
        title={data.title}
        subtitle={data.subtitle}
        variant="light"
      />

      <Container maxWidth="lg" className="py-16 sm:py-20">
        <div className="max-w-3xl mx-auto space-y-12">
          {data.sections.map((section, i) => (
            <motion.div key={section.heading} {...scrollFadeUp} transition={{ ...scrollFadeUp.transition, delay: i * 0.04 }}>
              <h2 className="text-xl sm:text-2xl font-bold text-foreground mb-4">
                {section.heading}
              </h2>
              {section.paragraphs.map((p, j) => (
                <p key={j} className="text-base text-muted leading-relaxed mb-4">
                  {p}
                </p>
              ))}
            </motion.div>
          ))}

          <p className="text-sm text-tertiary border-t border-border-light pt-8">
            This is placeholder content for design review. Final copy will be
            provided by {brand.name}.
          </p>
        </div>
      </Container>

      <CtaBanner
        title="Ready to ship smarter?"
        subtitle="Start free and connect your store in minutes."
        primaryCta={{ label: "Get Started Free", href: "/signup" }}
        secondaryCta={{ label: "Explore the Platform", href: "/platform" }}
      />
    </div>
  );
}
