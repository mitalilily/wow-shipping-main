import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { platformSettings } from "../db/schema.js";
import { encryptSecret, decryptSecret } from "../utils/secretBox.js";
import { AppError } from "../utils/AppError.js";
import { object, text } from "./operationsValidation.js";

export const WHATSAPP_EVENTS = [
  "order.created",
  "order.booked",
  "order.shipped",
  "order.in_transit",
  "order.out_for_delivery",
  "order.delivered",
  "order.rto_initiated",
] as const;
export const WHATSAPP_DEFAULTS = {
  enabled: false,
  phoneNumberId: "",
  apiVersion: "v27.0",
  templates: [],
};
export function validateWhatsApp(input: unknown) {
  const p = object(input),
    phoneNumberId = text(p.phoneNumberId, "Phone number ID", false, 40),
    apiVersion = text(p.apiVersion ?? "v27.0", "API version", true, 10);
  if (phoneNumberId && !/^\d+$/.test(phoneNumberId))
    throw new AppError(400, "Phone number ID must contain digits");
  if (!/^v\d{2}\.0$/.test(apiVersion))
    throw new AppError(400, "Use a valid Graph API version");
  if (typeof p.enabled !== "boolean")
    throw new AppError(400, "Enable must be true or false");
  if (!Array.isArray(p.templates) || p.templates.length > 30)
    throw new AppError(400, "Add at most 30 templates");
  const templates = p.templates.map((item: unknown) => {
    const r = object(item);
    if (!WHATSAPP_EVENTS.includes(r.event))
      throw new AppError(400, "Invalid shipment event");
    const name = text(r.name, "Approved template name", true, 100),
      language = text(r.language ?? "en_US", "Template language", true, 20);
    if (!/^[a-z0-9_]+$/.test(name) || !/^[a-z]{2}(_[A-Z]{2})?$/.test(language))
      throw new AppError(400, "Invalid template name or language");
    const variables = text(r.variables, "Template variables", false, 400)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (
      variables.length > 20 ||
      variables.some(
        (s) =>
          ![
            "name",
            "brand",
            "orderId",
            "awb",
            "courier",
            "newStatus",
            "eventTimestamp",
            "amount",
            "balance",
          ].includes(s),
      )
    )
      throw new AppError(400, "Use supported template variables");
    return {
      event: r.event as string,
      name,
      language,
      variables: variables.join(","),
      enabled: r.enabled === true,
    };
  });
  if (new Set(templates.map((r) => r.event)).size !== templates.length)
    throw new AppError(400, "Use one template per shipment event");
  return {
    enabled: p.enabled as boolean,
    phoneNumberId,
    apiVersion,
    templates,
  };
}
async function rawSettings(database = db) {
  return (
    (
      await database.query.platformSettings.findFirst({
        where: eq(platformSettings.key, "operations.whatsapp"),
      })
    )?.value ?? WHATSAPP_DEFAULTS
  );
}
export async function whatsAppSettings(database = db) {
  const { encryptedToken, ...safe } = (await rawSettings(database)) as any;
  return { ...safe, hasToken: !!encryptedToken };
}
export async function saveWhatsAppSettings(
  input: unknown,
  actorId: string,
  database = db,
) {
  const value = validateWhatsApp(input),
    p = object(input),
    previous = (await rawSettings(database)) as any;
  let encryptedToken = previous.encryptedToken ?? "";
  if (p.accessToken) {
    if (!process.env.STORE_CREDENTIALS_KEY)
      throw new AppError(
        503,
        "Configure STORE_CREDENTIALS_KEY before saving a messaging credential",
      );
    encryptedToken = encryptSecret(
      text(p.accessToken, "Access token", true, 4000),
    );
  }
  if (p.clearToken === true) encryptedToken = "";
  if (
    value.enabled &&
    (!encryptedToken ||
      !value.phoneNumberId ||
      !value.templates.some((t) => t.enabled))
  )
    throw new AppError(
      400,
      "Configure a phone number ID, access token, and an approved template before enabling",
    );
  await database.transaction(async (tx) => {
    await tx
      .insert(platformSettings)
      .values({
        key: "operations.whatsapp",
        value: { ...value, encryptedToken },
      })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: { ...value, encryptedToken }, updatedAt: new Date() },
      });
    await tx.execute(
      sql`INSERT INTO wowshipping_operations_events(actor_id,resource,resource_id,action) VALUES(${actorId},'settings',${actorId},'whatsapp')`,
    );
  });
  return { ...value, hasToken: !!encryptedToken };
}
/** Meta's official /messages template request. No reference-portal credentials are used. */
export function whatsAppTemplatePayload(
  to: string,
  template: { name: string; language: string; variables: string },
  data: Record<string, unknown>,
) {
  const phone = to.replace(/\D/g, "");
  const recipient = phone.length === 10 ? `91${phone}` : phone;
  if (!/^\d{10,15}$/.test(recipient))
    throw new AppError(400, "Invalid notification phone number");
  const vars = template.variables
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  return {
    messaging_product: "whatsapp",
    to: recipient,
    type: "template",
    template: {
      name: template.name,
      language: { code: template.language },
      ...(vars.length
        ? {
            components: [
              {
                type: "body",
                parameters: vars.map((key) => ({
                  type: "text",
                  text: String(data[key] ?? "").slice(0, 1024),
                })),
              },
            ],
          }
        : {}),
    },
  };
}
export async function sendWhatsAppNotification(
  userId: string,
  event: string,
  to: string,
  data: Record<string, unknown>,
  database = db,
  transport: typeof fetch = fetch,
) {
  const config = (await rawSettings(database)) as any;
  if (!config.enabled || !config.encryptedToken || !config.phoneNumberId)
    return false;
  const template = config.templates.find(
    (t: any) => t.enabled && t.event === event,
  );
  if (!template) return false;
  const reference = String(data.orderObjectId ?? data.orderId ?? "");
  if (!reference) return false;
  const key = createHash("sha256")
    .update(JSON.stringify({ userId, event, reference, to }))
    .digest("hex");
  const claimed = await database.execute(
    sql`INSERT INTO wowshipping_whatsapp_deliveries(dedupe_key,user_id,event,reference,status) VALUES(${key},${userId},${event},${reference},'sending') ON CONFLICT(dedupe_key) DO NOTHING RETURNING dedupe_key`,
  );
  if (!claimed.rows.length) return false;
  try {
    const response = await transport(
      `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${decryptSecret(config.encryptedToken)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(whatsAppTemplatePayload(to, template, data)),
        signal: AbortSignal.timeout(15000),
        redirect: "error",
      },
    );
    const result = (await response.json()) as any;
    if (!response.ok || !result.messages?.[0]?.id)
      throw new Error(
        `Messaging provider rejected the request (${response.status})`,
      );
    await database.execute(
      sql`UPDATE wowshipping_whatsapp_deliveries SET status='accepted',provider_id=${String(result.messages[0].id)},updated_at=now() WHERE dedupe_key=${key}`,
    );
    return true;
  } catch (error) {
    await database.execute(
      sql`UPDATE wowshipping_whatsapp_deliveries SET status='review',error='Delivery outcome requires review',updated_at=now() WHERE dedupe_key=${key}`,
    );
    throw error;
  }
}
