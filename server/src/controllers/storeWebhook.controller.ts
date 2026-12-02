import type { Request, Response } from "express";

import logger from "../config/logger.js";
import {
  receiveStoreWebhook,
  StoreIntegrationError,
  type StorePlatform,
} from "../services/stores/index.js";

const TAG = "[StoreWebhookController]";

/**
 * POST /api/store-webhooks/:platform/:integrationId — the receiver both
 * platforms deliver to. Verification and recording happen inline; anything
 * slower runs after the response (see services/stores/webhooks.ts), because a
 * store that doesn't get a fast 2xx retries and eventually disables the hook.
 */
export async function handleStoreWebhook(req: Request, res: Response) {
  const platform = req.params.platform as StorePlatform;
  const integrationId = req.params.integrationId;

  // express.json's verify hook stashes the exact bytes — HMAC must be computed
  // over those, not over a re-serialized object.
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.from("");

  try {
    const ack = await receiveStoreWebhook({
      platform,
      integrationId,
      headers: req.headers as Record<string, string | string[] | undefined>,
      rawBody,
      body: (req.body ?? {}) as Record<string, unknown>,
    });
    res.status(ack.status).json({ received: true, result: ack.result });
  } catch (err) {
    if (err instanceof StoreIntegrationError) {
      // 401 for a bad signature, 404 for an unknown endpoint — both are
      // deliberate: they tell the platform to stop, not to retry forever.
      res.status(err.status).json({ error: err.message });
      return;
    }
    logger.error(`${TAG} Unexpected failure for ${platform}/${integrationId}`, err);
    // Anything else is our fault — 500 so the platform retries.
    res.status(500).json({ error: "Webhook processing failed" });
  }
}
