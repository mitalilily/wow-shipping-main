import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Moon, Sun } from "lucide-react";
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
    items: [{ id: "login", label: "Log in with password", method: "POST", path: "/auth/login" }],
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
      auth: item.id !== "public-tracking" && item.id !== "login",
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

const LOGIN_OPERATION = OPERATIONS.find((operation) => operation.id === "login")!;

const OPERATION_SECTIONS = [
  {
    id: "pickup-addresses",
    title: "Pickup addresses",
    operationIds: ["list-pickup-addresses", "create-pickup-address", "get-pickup-address", "update-pickup-address", "delete-pickup-address", "primary-pickup-address"],
  },
  { id: "couriers", title: "Couriers", operationIds: ["list-couriers", "available-couriers"] },
  { id: "orders", title: "Orders", operationIds: ["list-orders", "create-order", "get-order", "manifest-orders", "cancel-order", "order-label", "order-invoice"] },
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

  const copy = async () => {
    await navigator.clipboard.writeText(children);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="docs-snippet">
      {label && <div className="docs-snippet-label">{label}</div>}
      <button className="docs-copy" type="button" onClick={copy}>
        {copied ? <Check size={13} /> : <Copy size={13} />}
        {copied ? "Copied" : "Copy"}
      </button>
      <pre className="docs-code"><code>{children}</code></pre>
    </div>
  );
}

function OperationCard({ operation }: { operation: Operation }) {
  let curl = operation.method === "GET"
    ? `curl '${BASE_URL}${operation.path.replace("{id}", "<id>").replace("{awb}", "<awb>").replace("{deliveryId}", "<deliveryId>")}' \\\n  -H 'Authorization: Bearer <accessToken>'`
    : `curl -X ${operation.method} '${BASE_URL}${operation.path.replace("{id}", "<id>").replace("{deliveryId}", "<deliveryId>")}' \\\n  -H 'Authorization: Bearer <accessToken>' \\\n  -H 'Content-Type: application/json'`;

  if (!operation.auth) {
    curl = `curl '${BASE_URL}${operation.path.replace("{awb}", "<awb>")}'`;
  }

  return (
    <article className="docs-operation" id={operation.id} data-doc-anchor>
      <div className="docs-operation-head">
        <div className="docs-endpoint">
          <span className={`docs-method ${operation.method.toLowerCase()}`}>{operation.method}</span>
          <code className="docs-path">{operation.path}</code>
          <span className={`docs-badge ${operation.auth ? "auth" : "public"}`}>
            {operation.auth ? "Access token" : "Public"}
          </span>
        </div>
        <h3>{operation.label}</h3>
      </div>
      <p>{operation.description}</p>
      <CodeBlock label="Request">{curl}</CodeBlock>
      <div className="docs-response">
        <div className="docs-response-head">
          <span className="docs-status ok">2xx</span>
          <span>Successful JSON response</span>
        </div>
      </div>
    </article>
  );
}

export function ApiDocsPage() {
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
    <div className={`api-docs-page ${dark ? "is-dark" : ""}`}>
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
              <a className="docs-spec-link" href="/api/docs/openapi.json" target="_blank" rel="noreferrer">OpenAPI spec</a>
            </div>

            <p>The WOW Shipping API lets you quote and book shipments, download documents, track parcels, and receive real-time status webhooks from your storefront, ERP, or WMS.</p>
            <h3>Base URL</h3>
            <pre className="docs-code docs-standalone-code"><code>{BASE_URL}</code></pre>
            <p>Requests and responses use JSON. Timestamps are ISO-8601 UTC, monetary values are Indian rupees, weights are grams unless a field says otherwise, and dimensions are centimetres.</p>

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
            <p>Access tokens are short-lived. When one expires, log in again and retry the request after receiving a fresh token.</p>
            <OperationCard operation={LOGIN_OPERATION} />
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
    </div>
  );
}
