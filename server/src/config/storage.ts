import { S3Client } from "@aws-sdk/client-s3";
import logger from "./logger.js";

/**
 * S3-compatible client — works with AWS S3, Cloudflare R2, MinIO, etc.
 * Configure via env vars:
 *   S3_ENDPOINT        – e.g. https://<account>.r2.cloudflarestorage.com
 *   S3_REGION           – e.g. auto (R2) or ap-south-1 (AWS)
 *   S3_ACCESS_KEY_ID
 *   S3_SECRET_ACCESS_KEY
 *   S3_BUCKET           – bucket name for documents
 *
 * All env reads are deferred to first access so that dotenv.config() has
 * time to run before any value is captured.
 */

export function getS3Bucket(): string {
  const bucket = process.env.S3_BUCKET?.trim();
  if (!bucket) throw new Error("S3_BUCKET is not configured");
  return bucket;
}

/**
 * Key prefix (folder) for this app's objects inside the bucket. Lets multiple
 * apps share one bucket without colliding.
 * Configure via S3_KEY_PREFIX; leading/trailing slashes are normalized away.
 */
export function getS3KeyPrefix(): string {
  const prefix = (process.env.S3_KEY_PREFIX || "").replace(/^\/+|\/+$/g, "");
  if (!prefix) throw new Error("S3_KEY_PREFIX is not configured");
  if (prefix.split("/").some(part => !/^[A-Za-z0-9_-]+$/.test(part))) throw new Error("S3_KEY_PREFIX must contain only folder names, letters, numbers, underscores and hyphens");
  return prefix;
}

export function isStorageConfigured(): boolean {
  return Boolean(
    process.env.S3_ENDPOINT &&
    process.env.S3_ACCESS_KEY_ID &&
    process.env.S3_SECRET_ACCESS_KEY &&
    process.env.S3_BUCKET &&
    process.env.S3_KEY_PREFIX,
  );
}

let _client: S3Client | null = null;

export function getS3Client(): S3Client {
  if (!_client) {
    if (!isStorageConfigured()) {
      logger.warn("[Storage] S3 not configured — documents will not be persisted to cloud storage");
    }

    _client = new S3Client({
      endpoint: process.env.S3_ENDPOINT,
      region: process.env.S3_REGION || "auto",
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY_ID || "",
        secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || "",
      },
      forcePathStyle: true, // Required for R2 / MinIO
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }
  return _client;
}
