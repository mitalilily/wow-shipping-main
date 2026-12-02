import crypto from "crypto";
import logger from "../config/logger.js";

/**
 * Authenticated encryption for credentials we store in Postgres — currently the
 * storefront tokens in `store_integrations.credentials`.
 *
 * AES-256-GCM via node:crypto (no new dependency). The output is a self-
 * describing string so the key/algorithm can be rotated later without a
 * migration:
 *
 *   v1.<iv base64>.<auth tag base64>.<ciphertext base64>
 *
 * The key comes from STORE_CREDENTIALS_KEY (32 bytes, hex or base64). When it
 * is not set we derive a stable key from JWT_SECRET instead of silently writing
 * plaintext — a dev box keeps working, and a deploy that later provisions the
 * real key only needs the sellers to reconnect their stores.
 */

const PREFIX = "v1";
const ALGO = "aes-256-gcm";
const IV_BYTES = 12;

let cachedKey: Buffer | null = null;
let warnedAboutFallback = false;

function parseKeyMaterial(raw: string): Buffer | null {
  const trimmed = raw.trim();
  if (/^[0-9a-f]{64}$/i.test(trimmed)) return Buffer.from(trimmed, "hex");
  try {
    const buf = Buffer.from(trimmed, "base64");
    if (buf.length === 32) return buf;
  } catch {
    /* fall through */
  }
  return null;
}

function getKey(): Buffer {
  if (cachedKey) return cachedKey;

  const configured = process.env.STORE_CREDENTIALS_KEY;
  if (configured) {
    const parsed = parseKeyMaterial(configured);
    if (parsed) {
      cachedKey = parsed;
      return cachedKey;
    }
    logger.error(
      "[SecretBox] STORE_CREDENTIALS_KEY is set but is not 32 bytes of hex/base64 — falling back to the derived key",
    );
  }

  const seed = process.env.JWT_SECRET;
  if (!seed) {
    // Nothing to derive from: refuse rather than encrypt under a constant.
    throw new Error(
      "Cannot encrypt credentials: set STORE_CREDENTIALS_KEY (32-byte hex) or JWT_SECRET",
    );
  }
  if (!warnedAboutFallback) {
    warnedAboutFallback = true;
    logger.warn(
      "[SecretBox] STORE_CREDENTIALS_KEY not set — deriving the credential key from JWT_SECRET. " +
        "Set a dedicated key in production; rotating JWT_SECRET will invalidate stored store credentials.",
    );
  }
  cachedKey = crypto.scryptSync(seed, "wowshipping:store-credentials:v1", 32);
  return cachedKey;
}

/** True when the value looks like something encryptSecret produced. */
export function isEncrypted(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(`${PREFIX}.`) && value.split(".").length === 4;
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, getKey(), iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString("base64"), tag.toString("base64"), ct.toString("base64")].join(".");
}

export function decryptSecret(token: string): string {
  const [version, ivB64, tagB64, ctB64] = token.split(".");
  if (version !== PREFIX || !ivB64 || !tagB64 || !ctB64) {
    throw new Error("Malformed encrypted value");
  }
  const decipher = crypto.createDecipheriv(ALGO, getKey(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(ctB64, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

/** Encrypt an object as JSON. */
export function encryptJson(value: unknown): string {
  return encryptSecret(JSON.stringify(value));
}

/**
 * Decrypt a JSON envelope. Rows written before encryption existed (or by a
 * deploy without a key) are stored as plain JSON — accept those so a schema
 * change never bricks an existing connection, and re-encrypt on next write.
 */
export function decryptJson<T>(stored: string | null | undefined): T | null {
  if (!stored) return null;
  try {
    const raw = isEncrypted(stored) ? decryptSecret(stored) : stored;
    return JSON.parse(raw) as T;
  } catch (err) {
    logger.error(`[SecretBox] Failed to decrypt stored credentials — ${(err as Error).message}`);
    return null;
  }
}

/**
 * Constant-time compare for hex/base64 signature strings of unknown length.
 * Returns false (never throws) on malformed input.
 */
export function safeCompare(a: string, b: string, encoding: BufferEncoding = "hex"): boolean {
  try {
    const bufA = Buffer.from(a, encoding);
    const bufB = Buffer.from(b, encoding);
    return bufA.length > 0 && bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}
