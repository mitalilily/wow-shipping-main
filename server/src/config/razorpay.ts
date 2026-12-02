import Razorpay from "razorpay";
import logger from "./logger.js";

let _instance: Razorpay | null = null;

function requireRazorpayKeyId(): string {
  const keyId = process.env.RAZORPAY_KEY_ID;
  if (!keyId) {
    throw new Error("RAZORPAY_KEY_ID must be set in .env");
  }
  if (process.env.NODE_ENV === "production" && !keyId.startsWith("rzp_live_")) {
    throw new Error("Production Razorpay must use a live key_id");
  }
  return keyId;
}

export function getRazorpay(): Razorpay {
  if (!_instance) {
    const keyId = requireRazorpayKeyId();
    if (!process.env.RAZORPAY_KEY_SECRET) {
      throw new Error("RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set in .env");
    }
    _instance = new Razorpay({
      key_id: keyId,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    });
    logger.info(`[Razorpay] Initialized (${keyId.startsWith("rzp_live_") ? "live" : "test"})`);
  }
  return _instance;
}

export function getRazorpayKeyId(): string {
  return requireRazorpayKeyId();
}
