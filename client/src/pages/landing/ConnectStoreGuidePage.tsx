import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Info,
  Package,
  ShoppingBag,
  Store,
} from "lucide-react";
import { Container, PageHero } from "@/components/common";
import { CopyValue, useEnvironmentUrls } from "@/components/common/CopyValue";
import { brand } from "@/config";

/**
 * Public setup guide for connecting a storefront.
 *
 * Public on purpose: a seller doing this has their Shopify or WordPress admin
 * open in another tab, often on another machine, and asking them to log into
 * our panel to read instructions is one hop too many. Support can also paste
 * the link straight into a ticket.
 *
 * Every URL on this page is derived from the environment the reader is on
 * (see `useEnvironmentUrls`) rather than hard-coded, because the values differ
 * only by host between local, staging and production — the exact shape of
 * mistake that fails silently hours later.
 */

const SHOPIFY_SCOPES =
  "read_orders,write_orders,read_fulfillments,write_fulfillments,write_merchant_managed_fulfillment_orders,read_products";

/* ─────────────────────────── Small building blocks ─────────────────────────── */

function Step({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <li className="relative grid grid-cols-[34px_minmax(0,1fr)] gap-4 pb-7 last:pb-0">
      <span
        aria-hidden
        className="absolute bottom-0 left-[16px] top-9 w-px bg-border-light last:hidden"
      />
      <span className="relative z-10 flex h-[33px] w-[33px] items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
        {n}
      </span>
      <div className="min-w-0 pt-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        <div className="mt-1 space-y-2 text-[13px] leading-relaxed text-muted">{children}</div>
      </div>
    </li>
  );
}

function Callout({
  tone = "info",
  title,
  children,
}: {
  tone?: "info" | "warn" | "good";
  title: string;
  children: ReactNode;
}) {
  const styles = {
    info: { box: "border-border-light bg-background", head: "text-foreground", Icon: Info },
    warn: { box: "border-amber-500/30 bg-amber-500/[0.06]", head: "text-amber-600", Icon: AlertTriangle },
    good: { box: "border-success/30 bg-success/[0.06]", head: "text-success", Icon: CheckCircle2 },
  }[tone];

  return (
    <div className={`mt-4 rounded-xl border p-4 ${styles.box}`}>
      <p className={`flex items-center gap-1.5 text-xs font-bold ${styles.head}`}>
        <styles.Icon className="h-3.5 w-3.5" />
        {title}
      </p>
      <div className="mt-1.5 space-y-2 text-[13px] leading-relaxed text-muted">{children}</div>
    </div>
  );
}

function Section({
  id,
  eyebrow,
  title,
  intro,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-border-light pt-10">
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-primary">{eyebrow}</p>
      <h2 className="mt-1.5 text-xl font-bold text-foreground sm:text-2xl">{title}</h2>
      {intro && <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">{intro}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

/* ────────────────────────────────── Page ────────────────────────────────── */

export function ConnectStoreGuidePage() {
  const env = useEnvironmentUrls();
  const [shopHandle, setShopHandle] = useState("");

  const handle = shopHandle.trim().toLowerCase().replace(/^https?:\/\//, "").split(".")[0];
  const devAppsUrl = handle
    ? `https://admin.shopify.com/store/${handle}/settings/apps/development`
    : "https://admin.shopify.com/store/your-store/settings/apps/development";

  return (
    <>
      <PageHero
        badge="Setup guide"
        badgeVariant="accent"
        title={
          <>
            Connect your store to{" "}
            <span className="text-gradient-accent">{brand.name}</span>
          </>
        }
        subtitle="Orders arrive on their own, and tracking goes back to your store when you ship. Shopify takes about five minutes, WooCommerce about two."
      />

      <Container className="py-12 sm:py-16">
        <div className="mx-auto max-w-3xl space-y-12">
          {/* ── What happens ── */}
          <section id="how" className="scroll-mt-24">
            <h2 className="text-xl font-bold text-foreground sm:text-2xl">What connecting does</h2>
            <div className="mt-5 space-y-3">
              {[
                {
                  Icon: Store,
                  t: "We watch your store",
                  d: "Webhooks are registered on your store, plus a catch-up sweep every 30 minutes in case one goes missing.",
                },
                {
                  Icon: Package,
                  t: "Orders arrive as drafts",
                  d: "A new order appears in New Orders within seconds. Nothing is booked and no money leaves your wallet until you ship it yourself.",
                },
                {
                  Icon: ArrowRight,
                  t: "Tracking goes back",
                  d: "When you ship, the AWB is written to your store as a fulfilment with a tracking link, so your buyer sees it where they bought.",
                },
              ].map(({ Icon, t, d }) => (
                <div
                  key={t}
                  className="flex gap-3 rounded-xl border border-border-light bg-background-elevated p-4"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/[0.08] text-primary">
                    <Icon className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-foreground">{t}</p>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{d}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* ── Shopify ── */}
          <Section
            id="shopify"
            eyebrow="Shopify · about 5 minutes"
            title="Create an app for your store"
            intro="Shopify changed this in 2026. Apps are no longer created inside the store admin, and there is no access token to copy any more — you create an app in Shopify's Dev Dashboard and give us its Client ID and secret. We turn those into a token ourselves and keep it fresh."
          >
            <div className="rounded-xl border border-border-light bg-background-elevated p-4">
              <label className="block">
                <span className="text-xs font-semibold text-foreground">
                  Enter your store domain first
                </span>
                <span className="mt-0.5 block text-[11px] text-muted">
                  Every link below then points at your own store instead of a placeholder.
                </span>
                <input
                  value={shopHandle}
                  onChange={(e) => setShopHandle(e.target.value)}
                  placeholder="my-store.myshopify.com"
                  autoComplete="off"
                  spellCheck={false}
                  className="mt-2 w-full rounded-lg border border-border-light bg-background px-3 py-2 text-sm text-foreground outline-none transition-colors focus:border-primary/40"
                />
              </label>
            </div>

            <ol className="mt-6 list-none p-0">
              <Step n={1} title="Open the Develop apps page in your store">
                <p>
                  In your Shopify admin:{" "}
                  <strong className="text-foreground">
                    Settings → Apps and sales channels → Develop apps
                  </strong>
                  , then <strong className="text-foreground">Build apps in Dev Dashboard</strong>.
                </p>
                <CopyValue value={devAppsUrl} />
                {handle && (
                  <a
                    href={devAppsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                  >
                    Open it for {handle} <ArrowRight className="h-3 w-3" />
                  </a>
                )}
              </Step>

              <Step n={2} title="Create the app">
                <p>
                  Click <strong className="text-foreground">Create app</strong> and give it a name
                  you'll recognise later.
                </p>
                <CopyValue value={`${brand.name} Shipping`} />
              </Step>

              <Step n={3} title="Set the permissions">
                <p>
                  Open the app's <strong className="text-foreground">Configuration</strong> and paste
                  this into <strong className="text-foreground">Scopes</strong>:
                </p>
                <CopyValue value={SHOPIFY_SCOPES} wrap />
                <p>
                  Without{" "}
                  <code className="rounded bg-background px-1 py-0.5 text-[11px]">
                    write_merchant_managed_fulfillment_orders
                  </code>{" "}
                  we can read your orders but can't push tracking back to Shopify.
                </p>
              </Step>

              <Step n={4} title="Leave App URL and redirect URLs as they are">
                <p>
                  Shopify pre-fills them and this flow never uses them, so there is nothing to
                  change here. If your app requires them before it will save, the correct values for
                  this environment are in{" "}
                  <a href="#values" className="font-semibold text-primary hover:underline">
                    Values you'll need
                  </a>{" "}
                  below.
                </p>
              </Step>

              <Step n={5} title="Ask for access to customer data">
                <p>
                  Order data carries your buyer's name, phone and address, which Shopify protects
                  separately from scopes. Without this step orders can be read but{" "}
                  <strong className="text-foreground">order webhooks are refused</strong>, so nothing
                  reaches us automatically.
                </p>
                <p>
                  In the app, open{" "}
                  <strong className="text-foreground">
                    API access → Protected customer data → Request access
                  </strong>{" "}
                  and fill it in:
                </p>
                <ul className="ml-4 list-disc space-y-1">
                  <li>
                    <strong className="text-foreground">Reasons:</strong> tick{" "}
                    <em>Store management</em> and <em>Customer service</em>. Nothing else — every
                    extra reason invites questions you don't need to answer.
                  </li>
                  <li>
                    <strong className="text-foreground">Fields:</strong> select all four — Name,
                    Email, Phone, Address. A courier needs every one of them to deliver.
                  </li>
                  <li>
                    <strong className="text-foreground">Data protection details:</strong> 16 yes/no
                    questions about how data is handled.{" "}
                    <a href="#data-questions" className="font-semibold text-primary hover:underline">
                      Answers are below
                    </a>
                    .
                  </li>
                </ul>
                <Callout tone="info" title='It will say "not approved" — that’s expected'>
                  <p>
                    The request stays in <strong className="text-foreground">Draft</strong> and shows
                    a red "not approved" banner. That banner is about Shopify's review for App Store
                    listing, which your own store doesn't need. The selection takes effect as soon as
                    it's saved and the app version is released.
                  </p>
                </Callout>
              </Step>

              <Step n={6} title="Release, then install">
                <p>
                  Click <strong className="text-foreground">Release</strong> — nothing you configured
                  is live until a version is released. Then{" "}
                  <strong className="text-foreground">Install</strong> and pick your store.
                </p>
                <p>
                  Credentials only work once the app is installed on that exact store. Skipping this
                  gives a "the application is not installed on this shop" error later.
                </p>
              </Step>

              <Step n={7} title="Copy the two credentials into the panel">
                <p>
                  Open <strong className="text-foreground">Settings → Credentials</strong> in the app
                  and copy the <strong className="text-foreground">Client ID</strong> (a long hex
                  string) and the <strong className="text-foreground">Secret</strong> (starts with{" "}
                  <code className="rounded bg-background px-1 py-0.5 text-[11px]">shpss_</code>,
                  behind the eye icon). Unlike the old flow, these don't disappear — you can come back
                  for them any time.
                </p>
                <p>Then paste them here, with your store domain:</p>
                <CopyValue label="Where to paste them" value={env.panelIntegrations} />
              </Step>
            </ol>

            <Callout tone="warn" title="The app and the store must be in the same Shopify organization">
              <p>
                Shopify only issues credentials this way for a store you own. Build the app under one
                organization and install it on a store in another, and the connection fails with a
                rejected-credentials error however carefully you copy the values.
              </p>
            </Callout>

            <Callout tone="info" title="Looking for an shpat_ token?">
              <p>
                Older tutorials tell you to copy an "Admin API access token" starting with{" "}
                <code className="rounded bg-background px-1 py-0.5 text-[11px]">shpat_</code> from
                your store admin. Shopify stopped issuing those — the Client ID and secret replace
                it. If a screen is asking you for an App URL and showing no token, you're in the
                right place.
              </p>
            </Callout>
          </Section>

          {/* ── The 16 questions ── */}
          <Section
            id="data-questions"
            eyebrow="Shopify · data protection"
            title="The 16 questions, answered"
            intro="Shopify asks these once, as part of the protected customer data request. They're about how WOW Shipping handles data, so the answers are the same for every seller — copy them across."
          >
            <div className="overflow-x-auto rounded-xl border border-border-light bg-background-elevated">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border-light">
                    <th className="px-4 py-3 text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Question
                    </th>
                    <th className="whitespace-nowrap px-4 py-3 text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Answer
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ["Do you process the minimum personal data required to provide value to merchants?", "Yes"],
                    ["Do you tell merchants the personal data that you process and your purposes for processing it?", "Yes"],
                    ["Do you limit your use of personal data to that purpose?", "Yes"],
                    ["Do you have privacy and data protection agreements with your merchants?", "Yes"],
                    ["Do you limit staff access to customers' personal data?", "Yes"],
                    ["Do you respect and apply customers' consent decisions?", "Not applicable"],
                    ["Do you respect and apply customers' decisions to opt-out of having their data sold?", "Not applicable"],
                    ["If you use personal data for automated decision-making with legal effects, can customers opt out?", "Not applicable"],
                    ["Do you log access to personal data?", "Ask us"],
                    ["Do you encrypt data at rest and in transit?", "Ask us"],
                    ["Do you encrypt your data backups?", "Ask us"],
                    ["Do you have retention periods that make sure personal data isn't kept longer than needed?", "Ask us"],
                    ["Do you separate test and production data?", "Ask us"],
                    ["Do you have a data loss prevention strategy?", "Ask us"],
                    ["Do you have strong password requirements for staff passwords?", "Ask us"],
                    ["Do you have a security incident response policy?", "Ask us"],
                  ].map(([q, a]) => (
                    <tr key={q} className="border-b border-border-light last:border-0">
                      <td className="px-4 py-3 text-foreground">{q}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            a === "Yes"
                              ? "bg-success/10 text-success"
                              : a === "Ask us"
                                ? "bg-amber-500/10 text-amber-600"
                                : "bg-muted/10 text-muted"
                          }`}
                        >
                          {a}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <Callout tone="warn" title='Why some say "Ask us"'>
              <p>
                These eight describe {brand.name}'s own infrastructure — encryption, backups,
                retention, internal policy — not anything you control, and the answer has to be
                current rather than copied from a page. Write to{" "}
                <a href={`mailto:${brand.contact.email}`} className="font-semibold text-primary hover:underline">
                  {brand.contact.email}
                </a>{" "}
                and we'll send you the present answers in writing.
              </p>
              <p>
                This is a declaration Shopify can audit, so it's worth being accurate. It does not
                block you: the access you need for your own store works regardless of how these are
                answered.
              </p>
            </Callout>

            <Callout tone="info" title="Why three are Not applicable">
              <p>
                We never contact your buyers for marketing, we never sell data, and no decision with
                a legal effect on a buyer is automated here. Claiming otherwise would be a worse
                answer than the honest one.
              </p>
            </Callout>
          </Section>

          {/* ── WooCommerce ── */}
          <Section
            id="woocommerce"
            eyebrow="WooCommerce · about 2 minutes"
            title="Create an API key in your store"
            intro="No app, no approval, no review — WooCommerce sellers generate a key inside their own store and paste it."
          >
            <ol className="list-none p-0">
              <Step n={1} title="Open the REST API screen">
                <p>
                  <strong className="text-foreground">
                    WooCommerce → Settings → Advanced → REST API
                  </strong>
                  , or go straight to it (replace the host with your own):
                </p>
                <CopyValue value="https://your-store.com/wp-admin/admin.php?page=wc-settings&tab=advanced&section=keys" />
              </Step>

              <Step n={2} title="Add a key with Read/Write access">
                <p>
                  Description <code className="rounded bg-background px-1 py-0.5 text-[11px]">{brand.name}</code>,
                  user = your admin account, and Permissions must be{" "}
                  <strong className="text-foreground">Read/Write</strong>. Read-only can't register
                  the webhooks that bring orders in, or write tracking back.
                </p>
              </Step>

              <Step n={3} title="Copy both values before leaving the page">
                <p>
                  WooCommerce shows the consumer key and secret <strong className="text-foreground">once</strong>.
                  If you lose them, revoke that key and generate another — they can't be shown again.
                </p>
              </Step>

              <Step n={4} title="Paste them into the panel">
                <p>With your store URL, under Connect WooCommerce:</p>
                <CopyValue value={env.panelIntegrations} />
              </Step>
            </ol>

            <Callout tone="warn" title="Two settings that silently block the connection">
              <p>
                <strong className="text-foreground">Your store must be on HTTPS.</strong> WooCommerce
                refuses API key authentication over plain http, so an http store cannot connect at
                all — this is WooCommerce's rule, not ours.
              </p>
              <p>
                <strong className="text-foreground">Permalinks must not be "Plain".</strong> Under
                Settings → Permalinks pick any other option. With Plain permalinks the REST API
                returns 404 and we report the store as unreachable.
              </p>
            </Callout>
          </Section>

          {/* ── After ── */}
          <Section
            id="after"
            eyebrow="Both platforms"
            title="After you connect"
            intro="The first import reaches back 30 days and brings in orders that still need shipping. Everything after that arrives in real time."
          >
            <div className="overflow-x-auto rounded-xl border border-border-light bg-background-elevated">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border-light">
                    <th className="px-4 py-3 text-[10px] font-semibold uppercase tracking-wider text-muted">
                      At your store
                    </th>
                    <th className="px-4 py-3 text-[10px] font-semibold uppercase tracking-wider text-muted">
                      In {brand.name}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ["New order", "A draft in New Orders within seconds"],
                    ["Order edited before you ship", "The same draft updates — never a second order"],
                    ["Order cancelled before you ship", "The draft is withdrawn"],
                    ["Order you already fulfilled yourself", "Skipped — there's nothing left to ship"],
                    ["Order edited after you ship", "Ignored; a booked shipment is never rewritten"],
                  ].map(([a, b]) => (
                    <tr key={a} className="border-b border-border-light last:border-0">
                      <td className="px-4 py-3 text-foreground">{a}</td>
                      <td className="px-4 py-3 text-muted">{b}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <Callout tone="good" title="Disconnecting is safe">
              <p>
                It removes our webhooks from your store and deletes the stored credentials. Orders
                already imported stay in your account, and your other stores are untouched.
              </p>
            </Callout>
          </Section>

          {/* ── Reference values ── */}
          <Section
            id="values"
            eyebrow="Reference"
            title="Values you'll need"
            intro="Filled in for the environment you're reading this on, so they're correct whether this is production or a staging deployment. Shopify matches URLs character for character — copy, don't retype."
          >
            <div className="rounded-xl border border-border-light bg-background-elevated p-4">
              <p className="text-xs font-bold text-foreground">Shopify app configuration</p>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">
                Only needed if your app insists on these fields, or if you're setting up the
                one-click flow rather than your own app.
              </p>
              <CopyValue label="App URL" value={env.panelIntegrations} />
              <CopyValue label="Allowed redirection URL — store connect" value={env.shopifyCallback} />
              <CopyValue label="Allowed redirection URL — sign in with Shopify" value={env.shopifyLoginCallback} />
              <CopyValue label="Access scopes" value={SHOPIFY_SCOPES} wrap />
            </div>

            <div className="mt-4 rounded-xl border border-border-light bg-background-elevated p-4">
              <p className="text-xs font-bold text-foreground">Where your store sends order events</p>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">
                Registered automatically when you connect — nothing to set up. Quote these to support
                if orders ever stop arriving.
              </p>
              <CopyValue label="Shopify" value={env.shopifyWebhook} />
              <CopyValue label="WooCommerce" value={env.wooWebhook} />
            </div>

            <div className="mt-4 rounded-xl border border-border-light bg-background-elevated p-4">
              <p className="text-xs font-bold text-foreground">Where you paste your credentials</p>
              <CopyValue label="Integrations page" value={env.panelIntegrations} />
            </div>
          </Section>

          {/* ── Troubleshooting ── */}
          <Section
            id="trouble"
            eyebrow="If something goes wrong"
            title="What the errors actually mean"
          >
            <div className="space-y-3">
              {[
                {
                  e: "The application is not installed on this shop",
                  m: "Your credentials are fine — the app was created but never installed on this store. Release a version, then Install and pick the store.",
                },
                {
                  e: "This topic contains protected customer data",
                  m: "Step 5 is missing or wasn't released. Order webhooks need the protected customer data selection; scopes alone aren't enough.",
                },
                {
                  e: "The redirect_uri is not whitelisted",
                  m: "Only affects the one-click flow. The URL in your address bar has to appear character for character in the app's allowed redirection URLs.",
                },
                {
                  e: "Shopify didn't recognise this Client ID and secret",
                  m: "They're from two different apps. Both come from the same app's Settings → Credentials page — the ID is plain hex, the secret starts with shpss_.",
                },
                {
                  e: "We couldn't reach your store (WooCommerce)",
                  m: "Usually Plain permalinks, which make /wp-json return 404. Otherwise the store is offline or blocking outside requests.",
                },
                {
                  e: "Connected, but no orders arrive",
                  m: "Run Sync now — if orders appear that way, the webhooks were registered against the wrong address. Disconnect and reconnect, and contact support if it repeats.",
                },
              ].map(({ e, m }) => (
                <div key={e} className="rounded-xl border border-border-light bg-background-elevated p-4">
                  <p className="text-[13px] font-semibold text-foreground">{e}</p>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted">{m}</p>
                </div>
              ))}
            </div>

            <p className="mt-6 text-[13px] text-muted">
              Still stuck? Write to{" "}
              <a href={`mailto:${brand.contact.email}`} className="font-semibold text-primary hover:underline">
                {brand.contact.email}
              </a>{" "}
              with your store domain and what the screen said — that's usually enough to place it.
            </p>
          </Section>

          {/* ── CTA ── */}
          <div className="rounded-2xl border border-border-light bg-background-elevated p-6 text-center">
            <ShoppingBag className="mx-auto h-6 w-6 text-primary" />
            <p className="mt-3 text-base font-bold text-foreground">Ready to connect?</p>
            <p className="mx-auto mt-1 max-w-md text-[13px] leading-relaxed text-muted">
              Open Integrations in your panel and keep this page in the next tab.
            </p>
            <Link
              to="/channels"
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-primary to-primary-hover px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-primary/20 transition-all hover:shadow-lg"
            >
              Go to Integrations <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </Container>
    </>
  );
}
