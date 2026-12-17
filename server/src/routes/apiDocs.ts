import { Router } from "express";
import { brand } from "../config/brand.js";
import { WEBHOOK_EVENTS } from "../services/webhook.js";
import { sellerApiExamples } from "../data/sellerApiExamples.js";

const router = Router();

// /api/* is proxied to Express on the seller domain; keep old docs links usable.
router.get("/", (_req, res) => res.redirect(302, `${brand.appUrl}/developers/api`));

router.get("/openapi.json", (_req, res) => {
  const uuidPathParameter = [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }];
  const deliveryPathParameter = [{ name: "deliveryId", in: "path", required: true, schema: { type: "string", format: "uuid" } }];
  const endpoint = {
    type: "object",
    properties: {
      id: { type: "string", format: "uuid" },
      url: { type: "string", format: "uri" },
      isActive: { type: "boolean" },
      description: { type: ["string", "null"] },
      secret: { type: "string", description: "Returned in full only when created or rotated." },
      createdAt: { type: "string", format: "date-time" },
      updatedAt: { type: "string", format: "date-time" },
    },
  };
  const spec = {
    openapi: "3.1.0",
    info: {
      title: `${brand.name} Shipping API`,
      version: "1.0.0",
      summary: `Book, track and manage shipments through ${brand.name}.`,
      contact: { name: `${brand.name} Integrations`, email: brand.supportEmail },
    },
    servers: [{ url: `${(brand.apiUrl || brand.appUrl).replace(/\/+$/, "").replace(/\/api$/, "")}/api`, description: "Production" }],
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" }, refreshCookie: { type: "apiKey", in: "cookie", name: "rt" } },
      schemas: {
        WebhookEndpoint: endpoint,
        WebhookEnvelope: {
          type: "object",
          required: ["id", "event", "api_version", "created_at", "data"],
          properties: {
            id: { type: "string", description: "Stable event id for de-duplication across retries and endpoints." },
            event: { type: "string", enum: WEBHOOK_EVENTS },
            api_version: { type: "string", const: "v1" },
            created_at: { type: "string", format: "date-time" },
            data: { type: "object" },
          },
        },
      },
    },
    security: [{ bearerAuth: [] }],
    paths: {
      "/auth/login": { post: { security: [], summary: "Log in with password", responses: { "200": { description: "Authenticated" }, "401": { description: "Invalid credentials" } } } },
      "/auth/send-otp": { post: { security: [], summary: "Send an email sign-in code", responses: { "200": { description: "Code sent" }, "429": { description: "Too many requests" } } } },
      "/auth/verify-otp": { post: { security: [], summary: "Verify the email sign-in code", responses: { "200": { description: "Authenticated; accessToken returned and refresh cookie set" }, "400": { description: "Invalid or expired code" } } } },
      "/auth/refresh": { post: { security: [{ refreshCookie: [] }], summary: "Refresh access using the login refresh cookie", description: "Keep the cookie jar from login (-c/-b with curl). A refresh cookie is required; a bearer token alone is insufficient.", responses: { "200": { description: "Fresh accessToken" }, "401": { description: "Missing or expired refresh cookie" } } } },
      "/pickup-addresses": { get: { summary: "List pickup addresses", responses: { "200": { description: "Pickup addresses" } } }, post: { summary: "Create pickup address", responses: { "201": { description: "Created" } } } },
      "/pickup-addresses/{id}": {
        parameters: uuidPathParameter,
        get: { summary: "Get a pickup address", responses: { "200": { description: "Pickup address" }, "404": { description: "Not found" } } },
        put: { summary: "Update a pickup address", responses: { "200": { description: "Updated" }, "404": { description: "Not found" } } },
        delete: { summary: "Delete a pickup address", responses: { "200": { description: "Deleted" }, "404": { description: "Not found" } } },
      },
      "/pickup-addresses/{id}/primary": { parameters: uuidPathParameter, patch: { summary: "Make a pickup address primary", responses: { "200": { description: "Primary address updated" } } } },
      "/couriers": { get: { summary: "List enabled seller-facing couriers", responses: { "200": { description: "Paginated courier catalogue" } } } },
      "/rates/available": { post: { summary: "Find available couriers", responses: { "200": { description: "Available courier services and charges" } } } },
      "/orders": { get: { summary: "List orders", responses: { "200": { description: "Orders" } } }, post: { summary: "Create and book an order", responses: { "201": { description: "Order booked and AWB assigned" } } } },
      "/orders/{id}": { parameters: uuidPathParameter, get: { summary: "Get one seller-owned order", responses: { "200": { description: "Order" }, "404": { description: "Not found" } } } },
      "/orders/manifest-orders": { post: { summary: "Manifest orders and request pickup", responses: { "200": { description: "Manifest result" } } } },
      "/orders/{id}/cancel": { parameters: uuidPathParameter, post: { summary: "Cancel an eligible shipment", responses: { "200": { description: "Cancelled" }, "409": { description: "Current state cannot be cancelled" } } } },
      "/orders/{id}/label": { parameters: uuidPathParameter, get: { summary: "Download a shipping label", responses: { "200": { description: "PDF label" }, "404": { description: "Not found" } } } },
      "/orders/{id}/invoice": { parameters: uuidPathParameter, get: { summary: "Download a shipment invoice", responses: { "200": { description: "PDF invoice" }, "404": { description: "Not found" } } } },
      "/orders/{id}/tracking": { parameters: uuidPathParameter, get: { summary: "Full scan history", responses: { "200": { description: "Tracking events, newest first" } } } },
      "/public/track/{awb}": { parameters: [{ name: "awb", in: "path", required: true, schema: { type: "string" } }], get: { security: [], summary: "Public tracking lookup by AWB", responses: { "200": { description: "Public tracking result" }, "404": { description: "Not found" } } } },
      "/orders/ndr/list": { get: { summary: "List seller-owned NDR shipments", responses: { "200": { description: "NDR orders" } } } },
      "/orders/{id}/ndr-action": { parameters: uuidPathParameter, post: { summary: "Submit an NDR action", responses: { "200": { description: "Action submitted" }, "404": { description: "Not found" } } } },
      "/orders/rto/list": { get: { summary: "List seller-owned RTO shipments", responses: { "200": { description: "RTO orders" } } } },
      "/international/calculator": { post: { summary: "Compare international selling quotes", description: "The destination postalCode is optional. Without it, only services that can estimate by country are included.", responses: { "200": { description: "quotes, warnings and message; an empty quotes array means no priced service is available" }, "400": { description: "Invalid destination or package details" } } } },
      "/international/orders": { get: { summary: "List international shipments and drafts", responses: { "200": { description: "Seller-owned international orders" } } }, post: { summary: "Save an international draft", responses: { "201": { description: "Draft saved; no booking or wallet charge" }, "400": { description: "Invalid shipment data" } } } },
      "/international/orders/{id}": { parameters: uuidPathParameter, get: { summary: "Get an international shipment", responses: { "200": { description: "Shipment and its saved data" }, "404": { description: "Shipment not found" } } }, put: { summary: "Update an unbooked international draft", description: "Send the complete data object from the saved shipment, plus submit:false or submit:true. A partial replacement can remove previously saved fields.", responses: { "200": { description: "Updated draft" } } }, delete: { summary: "Delete an unbooked draft", responses: { "200": { description: "Deleted" }, "409": { description: "Booked history cannot be deleted" } } } },
      "/international/tracking": { get: { summary: "Track a seller-owned international AWB", parameters: [{ name: "awb", in: "query", required: true, schema: { type: "string" } }], responses: { "200": { description: "Tracking history" }, "404": { description: "Shipment not found" } } } },
      "/international/orders/{id}/documents/{kind}": { parameters: [...uuidPathParameter, { name: "kind", in: "path", required: true, schema: { type: "string", enum: ["label", "invoice", "packing-list"] } }], get: { summary: "Download an available international shipment document", description: "The original carrier label is available after booking. Invoice and packing-list availability depends on uploaded export documents and courier support; unsupported documents return 409.", responses: { "200": { description: "Document download" }, "409": { description: "Document unavailable or booking not confirmed" } } } },
      "/webhooks/events": { get: { summary: "List webhook event names", responses: { "200": { description: "Event catalogue" } } } },
      "/webhooks": {
        get: { summary: "List webhook endpoints", responses: { "200": { description: "Registered endpoints" } } },
        post: { summary: "Create a webhook endpoint", description: "Registers an HTTPS URL. The signing secret is returned once in full. Every active endpoint receives all lifecycle events.", requestBody: { required: true, content: { "application/json": { example: { url: "https://yourbrand.in/hooks/wowshipping", description: "Production order feed" } } } }, responses: { "201": { description: "Endpoint created" }, "409": { description: "Duplicate URL or five-endpoint limit" } } },
      },
      "/webhooks/{id}": {
        parameters: uuidPathParameter,
        get: { summary: "Get one endpoint", responses: { "200": { description: "Webhook endpoint" }, "404": { description: "Not found" } } },
        patch: { summary: "Update, pause or resume an endpoint", responses: { "200": { description: "Updated endpoint" }, "404": { description: "Not found" } } },
        delete: { summary: "Delete an endpoint", responses: { "200": { description: "Deleted" }, "404": { description: "Not found" } } },
      },
      "/webhooks/{id}/rotate-secret": { parameters: uuidPathParameter, post: { summary: "Rotate signing secret", responses: { "200": { description: "New secret returned once" } } } },
      "/webhooks/{id}/test": { parameters: uuidPathParameter, post: { summary: "Send a test webhook", responses: { "200": { description: "Test attempted" } } } },
      "/webhooks/deliveries": { get: { summary: "List webhook delivery attempts", responses: { "200": { description: "Delivery log" } } } },
      "/webhooks/{id}/deliveries": { parameters: uuidPathParameter, get: { summary: "List deliveries for one endpoint", responses: { "200": { description: "Endpoint delivery log" } } } },
      "/webhooks/deliveries/{deliveryId}/redeliver": { parameters: deliveryPathParameter, post: { summary: "Replay a webhook delivery", responses: { "202": { description: "Redelivery queued" } } } },
    },
  };
  for (const [key, template] of Object.entries(sellerApiExamples)) {
    const [method, path] = key.split(" ");
    const operation = (spec.paths as any)[path]?.[method];
    if (!operation) continue;
    operation.requestBody = { required: true, content: { "application/json": { schema: { type: "object" }, example: template.body } } };
    if (template.note) operation.description = template.note;
  }
  for (const path of ["/auth/login", "/auth/verify-otp", "/auth/refresh"]) {
    (spec.paths as any)[path].post.responses["200"].content = { "application/json": { schema: { type: "object", properties: { accessToken: { type: "string" }, user: { type: "object" } } } } };
  }
  for (const path of ["/orders/{id}/label", "/orders/{id}/invoice", "/international/orders/{id}/documents/{kind}"]) {
    (spec.paths as any)[path].get.responses["200"].content = { "application/pdf": { schema: { type: "string", format: "binary" } } };
  }
  res.json(spec);
});

export default router;
