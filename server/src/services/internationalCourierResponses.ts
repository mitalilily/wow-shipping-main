import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../config/db.js";
import logger from "../config/logger.js";
import { openInternational, rows, sealInternational } from "./international.js";
import type { CourierResponseObserver } from "./courierResponse.js";

export function observeBookingResponses(
  carrier: "shipmozo" | "skynet" | "m5c",
  orderId: string,
  actorId: string,
  steps: readonly string[],
): CourierResponseObserver {
  return async response => {
    if (!steps.includes(response.operation)) return;
    const id = randomUUID();
    try {
      const encrypted = sealInternational(JSON.stringify(response), `courier-response:${orderId}:${id}`);
      await db.execute(sql`INSERT INTO wowshipping_international_courier_responses
        (id,order_id,actor_id,carrier,operation,encrypted_response)
        VALUES (${id}::uuid,${orderId}::uuid,${actorId}::uuid,${carrier},${response.operation},${encrypted})`);
    } catch {
      // A logging failure must not alter the outcome of a completed courier call.
      logger.error(`Could not record courier response for ${orderId} (${carrier}/${response.operation})`);
    }
  };
}

export async function shipmentCourierResponses(orderId: string) {
  const events = await rows(sql`SELECT id,carrier,operation,encrypted_response,created_at
    FROM wowshipping_international_courier_responses WHERE order_id=${orderId}::uuid
    ORDER BY created_at DESC, id DESC LIMIT 30`);
  return events.map(event => {
    const { id, carrier, operation, created_at } = event;
    try {
      const { body, httpStatus, requestId, transportError } =
        JSON.parse(openInternational(event.encrypted_response, `courier-response:${orderId}:${id}`));
      return { id, carrier, operation, createdAt: created_at, body, httpStatus, requestId, transportError };
    } catch {
      return { id, carrier, operation, createdAt: created_at, transportError: "Saved response is unreadable" };
    }
  });
}
