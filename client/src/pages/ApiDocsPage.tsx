import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Check, Copy, Moon, Sun } from "lucide-react";
import "./ApiDocsPage.css";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

type NavItem = {
  id: string;
  label: string;
  method?: Method;
  path?: string;
};

type NavGroup = {
  title: string;
  items: NavItem[];
};

type Operation = NavItem & {
  method: Method;
  path: string;
  description: string;
  auth?: boolean;
};

const BASE_URL = new URL(import.meta.env.VITE_API_URL?.trim() || "/api", window.location.origin).href.replace(/\/+$/, "");
const SpecContext = createContext<Record<string, any>>({});

const NAV_GROUPS: NavGroup[] = [
  {
    title: "Getting started",
    items: [
      { id: "overview", label: "Overview" },
      { id: "authentication", label: "Authentication" },
      { id: "errors", label: "Errors" },
    ],
  },
  {
    title: "Authentication",
    items: [
      { id: "login", label: "Log in with password", method: "POST", path: "/auth/login" },
      { id: "send-otp", label: "Send email sign-in code", method: "POST", path: "/auth/send-otp" },
      { id: "verify-otp", label: "Verify email sign-in code", method: "POST", path: "/auth/verify-otp" },
      { id: "refresh-token", label: "Refresh access token", method: "POST", path: "/auth/refresh" },
    ],
  },
  {
    title: "Pickup addresses",
    items: [
      { id: "list-pickup-addresses", label: "List pickup addresses", method: "GET", path: "/pickup-addresses" },
      { id: "create-pickup-address", label: "Create a pickup address", method: "POST", path: "/pickup-addresses" },
      { id: "get-pickup-address", label: "Get a pickup address", method: "GET", path: "/pickup-addresses/{id}" },
      { id: "update-pickup-address", label: "Update a pickup address", method: "PUT", path: "/pickup-addresses/{id}" },
      { id: "delete-pickup-address", label: "Delete a pickup address", method: "DELETE", path: "/pickup-addresses/{id}" },
      { id: "primary-pickup-address", label: "Make an address primary", method: "PATCH", path: "/pickup-addresses/{id}/primary" },
    ],
  },
  {
    title: "Couriers",
    items: [
      { id: "list-couriers", label: "List couriers", method: "GET", path: "/couriers" },
      { id: "available-couriers", label: "Couriers that serve a lane", method: "POST", path: "/rates/available" },
    ],
  },
  {
    title: "Orders",
    items: [
      { id: "list-orders", label: "List orders", method: "GET", path: "/orders" },
      { id: "create-order", label: "Create and book an order", method: "POST", path: "/orders" },
      { id: "get-order", label: "Get an order", method: "GET", path: "/orders/{id}" },
      { id: "manifest-orders", label: "Manifest orders and raise a pickup", method: "POST", path: "/orders/manifest-orders" },
      { id: "cancel-order", label: "Cancel an order", method: "POST", path: "/orders/{id}/cancel" },
      { id: "order-label", label: "Download the shipping label", method: "GET", path: "/orders/{id}/label" },
      { id: "order-invoice", label: "Download the shipment invoice", method: "GET", path: "/orders/{id}/invoice" },
    ],
  },
  {
    title: "International shipping",
    items: [
      { id: "international-workflow", label: "Booking workflow" },
      { id: "international-calculator", label: "Live international quotes", method: "POST", path: "/international/calculator" },
      { id: "international-orders", label: "List international orders", method: "GET", path: "/international/orders" },
      { id: "international-draft", label: "Save an international draft", method: "POST", path: "/international/orders" },
      { id: "international-order", label: "Get an international order", method: "GET", path: "/international/orders/{id}" },
      { id: "international-update", label: "Update an international draft", method: "PUT", path: "/international/orders/{id}" },
      { id: "international-delete", label: "Delete an unbooked draft", method: "DELETE", path: "/international/orders/{id}" },
      { id: "international-tracking", label: "Track an international AWB", method: "GET", path: "/international/tracking" },
      { id: "international-document", label: "Download a shipment document", method: "GET", path: "/international/orders/{id}/documents/{kind}" },
    ],
  },
  {
    title: "Tracking",
    items: [
      { id: "order-tracking", label: "Full scan history", method: "GET", path: "/orders/{id}/tracking" },
      { id: "public-tracking", label: "Public tracking lookup", method: "GET", path: "/public/track/{awb}" },
    ],
  },
  {
    title: "NDR & RTO",
    items: [
      { id: "list-ndr", label: "List NDR orders", method: "GET", path: "/orders/ndr/list" },
      { id: "ndr-action", label: "Act on an NDR", method: "POST", path: "/orders/{id}/ndr-action" },
      { id: "list-rto", label: "List RTO orders", method: "GET", path: "/orders/rto/list" },
    ],
  },
  {
    title: "Webhooks",
    items: [
      { id: "list-webhook-events", label: "List webhook event names", method: "GET", path: "/webhooks/events" },
      { id: "list-webhooks", label: "List webhook endpoints", method: "GET", path: "/webhooks" },
      { id: "create-webhook", label: "Create a webhook endpoint", method: "POST", path: "/webhooks" },
      { id: "get-webhook", label: "Get one webhook endpoint", method: "GET", path: "/webhooks/{id}" },
      { id: "update-webhook", label: "Update, pause or resume", method: "PATCH", path: "/webhooks/{id}" },
      { id: "delete-webhook", label: "Delete a webhook endpoint", method: "DELETE", path: "/webhooks/{id}" },
      { id: "rotate-webhook", label: "Rotate signing secret", method: "POST", path: "/webhooks/{id}/rotate-secret" },
      { id: "test-webhook", label: "Send a test webhook", method: "POST", path: "/webhooks/{id}/test" },
      { id: "webhook-deliveries", label: "List webhook deliveries", method: "GET", path: "/webhooks/deliveries" },
      { id: "replay-webhook", label: "Replay a webhook delivery", method: "POST", path: "/webhooks/deliveries/{deliveryId}/redeliver" },
    ],
  },
  {
    title: "Webhook events",
    items: [
      { id: "receiving-events", label: "Receiving events" },
      { id: "verifying-signature", label: "Verifying a signature" },
      { id: "event-payload", label: "Event payload" },
      { id: "event-reference", label: "Event reference" },
    ],
  },
];

const OPERATIONS: Operation[] = NAV_GROUPS.flatMap((group) =>
  group.items
    .filter((item): item is NavItem & { method: Method; path: string } => Boolean(item.method && item.path))
    .map((item) => ({
      ...item,
      auth: item.id !== "public-tracking" && !item.path.startsWith("/auth/"),
      description: {
        login: "Authenticate a seller account and return the short-lived access token used by protected endpoints.",
        "list-pickup-addresses": "Return the warehouses registered on the authenticated seller account.",
        "create-pickup-address": "Register a warehouse and its courier pickup details.",
        "get-pickup-address": "Return one pickup address owned by the authenticated seller.",
        "update-pickup-address": "Update a warehouse, contact, or pickup address.",
        "delete-pickup-address": "Remove a pickup address that is no longer required.",
        "primary-pickup-address": "Select the default warehouse used while creating shipments.",
        "list-couriers": "Return the courier services currently available in WOW Shipping.",
        "available-couriers": "Quote serviceable couriers and seller-plan charges for a lane and parcel.",
        "list-orders": "Return a paginated list of the authenticated seller's orders.",
        "create-order": "Validate, charge, book, and return the assigned AWB for a shipment.",
        "get-order": "Return one seller-owned order and its current shipment state.",
        "manifest-orders": "Generate documents and raise courier pickup for selected shipments.",
        "cancel-order": "Cancel an eligible shipment and emit the order.cancelled event.",
        "order-label": "Download the generated courier shipping label.",
        "order-invoice": "Download the shipment invoice.",
        "order-tracking": "Return the visible courier scan history, newest event first.",
        "public-tracking": "Look up public tracking details by AWB without seller authentication.",
        "list-ndr": "Return shipments currently awaiting an NDR decision.",
        "ndr-action": "Request reattempt, RTO, or rescheduling for an NDR shipment.",
        "list-rto": "Return the seller's return-to-origin shipments.",
        "list-webhook-events": "Return every lifecycle event emitted by the webhook platform.",
        "list-webhooks": "Return webhook endpoints owned by the authenticated seller.",
        "create-webhook": "Register one of up to five HTTPS endpoints. The signing secret is shown once.",
        "get-webhook": "Return one seller-owned endpoint and its masked configuration.",
        "update-webhook": "Change the URL or description, or pause and resume delivery.",
        "delete-webhook": "Permanently remove a webhook endpoint.",
        "rotate-webhook": "Replace the signing secret and return the new value once.",
        "test-webhook": "Send a signed test event to the configured receiver.",
        "webhook-deliveries": "Inspect attempts, response codes, retry state, and timestamps.",
        "replay-webhook": "Queue a prior delivery for another signed attempt.",
      }[item.id] ?? "WOW Shipping API operation.",
    })),
);

const AUTH_OPERATIONS = OPERATIONS.filter((operation) => operation.path.startsWith("/auth/"));

const OPERATION_SECTIONS = [
  {
    id: "pickup-addresses",
    title: "Pickup addresses",
    operationIds: ["list-pickup-addresses", "create-pickup-address", "get-pickup-address", "update-pickup-address", "delete-pickup-address", "primary-pickup-address"],
  },
  { id: "couriers", title: "Couriers", operationIds: ["list-couriers", "available-couriers"] },
  { id: "orders", title: "Orders", operationIds: ["list-orders", "create-order", "get-order", "manifest-orders", "cancel-order", "order-label", "order-invoice"] },
  { id: "international", title: "International shipping", operationIds: ["international-calculator", "international-orders", "international-draft", "international-order", "international-update", "international-delete", "international-tracking", "international-document"] },
  { id: "tracking", title: "Tracking", operationIds: ["order-tracking", "public-tracking"] },
  { id: "ndr-rto", title: "NDR & RTO", operationIds: ["list-ndr", "ndr-action", "list-rto"] },
  {
    id: "webhooks",
    title: "Webhooks",
    operationIds: ["list-webhook-events", "list-webhooks", "create-webhook", "get-webhook", "update-webhook", "delete-webhook", "rotate-webhook", "test-webhook", "webhook-deliveries", "replay-webhook"],
  },
];

const WEBHOOK_EVENTS = [
  ["order.created", "A new order was accepted."],
  ["order.booked", "The courier accepted the shipment and assigned an AWB."],
  ["order.pickup_initiated", "Pickup was requested from the courier."],
  ["order.shipped", "The parcel entered the courier network."],
  ["order.in_transit", "The parcel is moving through the network."],
  ["order.out_for_delivery", "The parcel is with the delivery agent."],
  ["order.delivered", "Delivery completed successfully."],
  ["order.ndr", "A delivery attempt failed and needs attention."],
  ["order.rto_initiated", "Return-to-origin was initiated."],
  ["order.rto_in_transit", "The return parcel is moving through the network."],
  ["order.rto_delivered", "The return parcel reached the origin."],
  ["order.cancelled", "The shipment was cancelled."],
  ["order.lost", "The courier marked the shipment lost or damaged."],
];

function CodeBlock({ children, label }: { children: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(children);
      setCopied(true);
      setCopyError(false);
      window.setTimeout(() => setCopied(false), 1200);
    } catch { setCopyError(true); }
  };

  return (
    <div className="docs-snippet">
      {label && <div className="docs-snippet-label">{label}</div>}
      <button className="docs-copy" type="button" onClick={copy}>
        {copied ? <Check size={13} /> : <Copy size={13} />}
        {copied ? "Copied" : "Copy"}
      </button>
      <pre className="docs-code"><code>{children}</code></pre>
      {copyError && <p role="status">Copy is unavailable. Select the code and copy it manually.</p>}
    </div>
  );
}

function OperationCard({ operation }: { operation: Operation }) {
  const spec = useContext(SpecContext)[operation.path]?.[operation.method.toLowerCase()];
  const body = spec?.requestBody?.content?.["application/json"]?.example;
  const query = operation.id === "international-tracking" ? "?awb=<awb>" : "";
  const path = operation.path.replace(/\{([^}]+)\}/g, (_, name) => name === "kind" ? "label" : `<${name}>`);
  const parts = [`curl -X ${operation.method} '${BASE_URL}${path}${query}'`];
  if (operation.auth) parts.push("-H 'Authorization: Bearer <accessToken>'");
  if (operation.path.startsWith("/auth/")) parts.push("-b wowshipping-cookies.txt -c wowshipping-cookies.txt");
  if (body) parts.push("-H 'Content-Type: application/json'", `--data-raw '${JSON.stringify(body, null, 2).replace(/'/g, "'\\''")}'`);
  if (operation.id === "order-label" || operation.id === "order-invoice" || operation.id === "international-document") parts.push("--output shipment-document.pdf");
  const curl = parts.join(" \\\n  ");

  return (
    <article className="docs-operation" id={operation.id} data-doc-anchor>
      <div className="docs-operation-head">
        <div className="docs-endpoint">
          <span className={`docs-method ${operation.method.toLowerCase()}`}>{operation.method}</span>
          <code className="docs-path">{operation.path}</code>
          <span className={`docs-badge ${operation.auth ? "auth" : "public"}`}>
            {operation.auth ? "Access token" : operation.id === "refresh-token" ? "Refresh cookie" : "Public"}
          </span>
        </div>
        <h3>{operation.label}</h3>
      </div>
      <p>{spec?.summary || operation.description}</p>
      {spec?.description && <p>{spec.description}</p>}
      <CodeBlock label="Request">{curl}</CodeBlock>
      {body && <details><summary>JSON request body</summary><CodeBlock label="Replace placeholders with your account data">{JSON.stringify(body, null, 2)}</CodeBlock></details>}
      {operation.id === "international-update" && <p>Send the full saved <code>{'{ "data": { ... }, "submit": false }'}</code> object. This is a replacement, not a partial patch.</p>}
      <div className="docs-response">
        <div className="docs-response-head">
          <span className="docs-status ok">2xx</span>
          <span>{spec?.responses?.["200"]?.description || spec?.responses?.["201"]?.description || spec?.responses?.["202"]?.description || "Successful response"}</span>
        </div>
      </div>
    </article>
  );
}

export function ApiDocsPage() {
  const [spec, setSpec] = useState<Record<string, any>>({});
  const [specError, setSpecError] = useState(false);
  const [specAttempt, setSpecAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState("overview");
  const [dark, setDark] = useState(() => {
    const stored = localStorage.getItem("wowshipping-docs-theme");
    return stored ? stored === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  const filteredGroups = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return NAV_GROUPS;
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        [item.label, item.method, item.path, group.title].filter(Boolean).join(" ").toLowerCase().includes(term),
      ),
    })).filter((group) => group.items.length > 0);
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    setSpecError(false);
    fetch(`${BASE_URL}/docs/openapi.json`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Specification unavailable");
      const result = await response.json();
      if (!result.paths) throw new Error("Invalid specification");
      setSpec(result);
    }).catch(error => { if (error.name !== "AbortError") setSpecError(true); });
    return () => controller.abort();
  }, [specAttempt]);

  useEffect(() => {
    localStorage.setItem("wowshipping-docs-theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    const sections = Array.from(document.querySelectorAll<HTMLElement>("[data-doc-anchor]"));
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible?.target.id) setActiveId(visible.target.id);
      },
      { rootMargin: "-8% 0px -78% 0px", threshold: 0 },
    );
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, []);

  return (
    <SpecContext.Provider value={spec.paths || {}}><div className={`api-docs-page ${dark ? "is-dark" : ""}`}>
      <a className="docs-skip" href="#overview">Skip to content</a>
      <div className="docs-layout">
        <aside className="docs-sidebar">
          <div className="docs-brand">
            <div>
              <div className="docs-brand-name">WOW Shipping</div>
              <div className="docs-brand-sub">API v1.0.0</div>
            </div>
            <button
              className="docs-theme-toggle"
              type="button"
              onClick={() => setDark((value) => !value)}
              aria-label={dark ? "Use light theme" : "Use dark theme"}
            >
              {dark ? <Moon /> : <Sun />}
            </button>
          </div>

          <div className="docs-workspace-links"><Link to="/home"><ArrowLeft size={14} /> Seller workspace</Link><Link to="/settings/webhooks">Manage webhooks</Link></div>
          <input
            className="docs-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search endpoints..."
            aria-label="Search API endpoints"
          />

          <nav className="docs-nav" aria-label="API documentation">
            {filteredGroups.map((group) => (
              <div className="docs-nav-group" key={group.title}>
                <div className="docs-nav-title">{group.title}</div>
                {group.items.map((item) => (
                  <a
                    key={item.id}
                    className={`docs-nav-item ${activeId === item.id ? "active" : ""}`}
                    href={`#${item.id}`}
                    title={item.path}
                  >
                    {item.method && <span className={`docs-nav-method ${item.method.toLowerCase()}`}>{item.method}</span>}
                    <span>{item.label}</span>
                  </a>
                ))}
              </div>
            ))}
            {filteredGroups.length === 0 && <p className="docs-empty">No endpoints found.</p>}
          </nav>
        </aside>

        <main className="docs-main">
          <section className="docs-section docs-prose" id="overview" data-doc-anchor>
            <h1>WOW Shipping API</h1>
            <p className="docs-lede">Book, track and manage shipments across every courier WOW Shipping aggregates.</p>

            <div className="docs-server-row">
              <span className="docs-server-label">Base URL</span>
              <code className="docs-server-url">{BASE_URL}</code>
              <a className="docs-spec-link" href={`${BASE_URL}/docs/openapi.json`} target="_blank" rel="noreferrer">OpenAPI spec</a>
            </div>

            <p>The WOW Shipping API lets you quote and book shipments, download documents, track parcels, and receive real-time status webhooks from your storefront, ERP, or WMS.</p>
            <h3>Base URL</h3>
            <pre className="docs-code docs-standalone-code"><code>{BASE_URL}</code></pre>
            <p>Requests and responses use JSON. Timestamps are ISO-8601 UTC, monetary values are Indian rupees, weights are grams unless a field says otherwise, and dimensions are centimetres.</p>
            {specError ? <p role="alert">Request examples could not load. <button type="button" onClick={() => setSpecAttempt(n => n + 1)}>Retry loading examples</button></p> : !spec.paths && <p role="status">Loading request examples…</p>}
            <p>Examples are templates: replace angle-bracket placeholders with your own identifiers, dates and quoted amounts. Shell examples use POSIX syntax; on Windows use Git Bash, WSL or import the OpenAPI spec into your API client. These APIs use your seller login token; no separate courier key is required.</p>

            <h3>Getting started</h3>
            <ol>
              <li><code>POST /auth/login</code> to exchange panel credentials for an access token.</li>
              <li><code>POST /pickup-addresses</code> to register the warehouse you ship from.</li>
              <li><code>POST /rates/available</code> to find couriers and seller-plan charges for a lane.</li>
              <li><code>POST /orders</code> to book a shipment and receive its AWB.</li>
              <li>Enable webhooks under <strong>Settings → Webhooks</strong> to receive every status change.</li>
            </ol>
          </section>

          <section className="docs-section docs-prose" id="authentication" data-doc-anchor>
            <h2>Authentication</h2>
            <p>Every protected endpoint requires an <strong>access token</strong>. Log in once, then send that token on every call.</p>
            <CodeBlock>{`Authorization: Bearer <accessToken>`}</CodeBlock>
            <p>Use your account email or phone in <code>identifier</code> for password login. For email login, send an OTP and then verify it. Both flows return <code>accessToken</code>. Never expose a password or bearer token in browser storefront code.</p>
            <p>Access tokens are short-lived. Keep the login refresh cookie and call <code>POST /auth/refresh</code> to obtain a fresh token. Server integrations should keep the cookie jar private. The docs never display your current token or send a booking request.</p>
            {AUTH_OPERATIONS.map(operation => <OperationCard key={operation.id} operation={operation} />)}
          </section>

          <section className="docs-section docs-prose" id="international-workflow" data-doc-anchor>
            <h2>International booking workflow</h2>
            <ol><li>Complete exporter KYC and register a pickup address.</li><li>Use <code>POST /international/calculator</code> to compare plan prices without creating a shipment. International weights are in kg.</li><li>Save an unassigned draft under <code>POST /international/orders</code>; complete recipient, products and customs details.</li><li>Open the saved draft in International Orders. Choose an available courier at the final quote step, accept the current shipping price and book. Calculator prices are indicative until a fresh, saved-shipment quote is confirmed; saved quotes expire after 15 minutes.</li><li>Track by AWB and download available original shipment documents through the endpoints below.</li></ol>
            <p>The final courier booking payload depends on the selected service, exporter documents and destination. The draft API does not create a paid booking. Do not use the legacy international <code>/ship</code> or <code>/quote</code> endpoints for production; the panel uses the configured courier booking workflow.</p>
          </section>

          <section className="docs-section docs-prose" id="errors" data-doc-anchor>
            <h2>Errors</h2>
            <p>WOW Shipping uses standard HTTP status codes and a JSON error body. Treat the status code as the contract and the message as a human-readable explanation.</p>
            <div className="docs-table-wrap">
              <table>
                <thead><tr><th>Status</th><th>Meaning</th></tr></thead>
                <tbody>
                  <tr><td><code>400</code></td><td>Validation failed</td></tr>
                  <tr><td><code>401</code></td><td>Authentication is missing or expired</td></tr>
                  <tr><td><code>402</code></td><td>Wallet balance is insufficient</td></tr>
                  <tr><td><code>403</code></td><td>Account, role, or KYC restriction</td></tr>
                  <tr><td><code>404</code></td><td>The requested resource does not exist</td></tr>
                  <tr><td><code>409</code></td><td>The operation conflicts with current state</td></tr>
                  <tr><td><code>429</code></td><td>Rate limit exceeded</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          {OPERATION_SECTIONS.map((section) => (
            <section className="docs-section" id={section.id} key={section.id} data-doc-anchor>
              <h2>{section.title}</h2>
              {section.operationIds.map((id) => {
                const operation = OPERATIONS.find((item) => item.id === id);
                return operation ? <OperationCard operation={operation} key={operation.id} /> : null;
              })}
            </section>
          ))}

          <section className="docs-section docs-prose" id="receiving-events" data-doc-anchor>
            <h2>Receiving events</h2>
            <p>Return any 2xx response within 10 seconds. Failed deliveries are retried after 1 minute, 5 minutes, 30 minutes, and 2 hours, and the schedule survives application restarts.</p>
            <p>Delivery is at least once. De-duplicate using the envelope <code>id</code> and use <code>data.event_timestamp</code> rather than arrival order.</p>
          </section>

          <section className="docs-section docs-prose" id="verifying-signature" data-doc-anchor>
            <h2>Verifying a signature</h2>
            <p>Verify the exact raw request body before parsing JSON. Compare signatures in constant time and reject stale timestamps.</p>
            <CodeBlock>{`X-WowShipping-Signature: t=1761800000,v1=<hex>\n\nv1 = HMAC-SHA256(secret, t + "." + rawBody)`}</CodeBlock>
          </section>

          <section className="docs-section docs-prose" id="event-payload" data-doc-anchor>
            <h2>Event payload</h2>
            <CodeBlock>{`{
  "id": "evt_...",
  "event": "order.delivered",
  "api_version": "v1",
  "created_at": "2026-10-30T08:30:00.000Z",
  "data": {
    "order_id": "ORDER-1001",
    "shipment_id": "uuid",
    "awb": "1234567890",
    "status": "delivered",
    "previous_status": "out_for_delivery",
    "event_timestamp": "2026-10-30T08:29:50.000Z"
  }
}`}</CodeBlock>
          </section>

          <section className="docs-section docs-prose" id="event-reference" data-doc-anchor>
            <h2>Event reference</h2>
            <div className="docs-table-wrap">
              <table>
                <thead><tr><th>Event</th><th>Emitted when</th></tr></thead>
                <tbody>
                  {WEBHOOK_EVENTS.map(([event, description]) => (
                    <tr key={event}><td><code>{event}</code></td><td>{description}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <footer className="docs-footer">WOW Shipping API · v1.0.0</footer>
        </main>
      </div>
    </div></SpecContext.Provider>
  );
}
