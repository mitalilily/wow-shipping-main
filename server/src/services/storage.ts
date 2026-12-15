import { PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import {
  getS3Client,
  getS3Bucket,
  getS3KeyPrefix,
  isStorageConfigured,
} from "../config/storage.js";
import logger from "../config/logger.js";

const TAG = "[Storage]";

type StorageClient = {
  send(command: PutObjectCommand): Promise<unknown>;
  send(command: GetObjectCommand): Promise<{ Body?: unknown; ContentType?: string }>;
  send(command: DeleteObjectCommand): Promise<unknown>;
};

function storageClient(): StorageClient {
  return getS3Client() as unknown as StorageClient;
}

/**
 * Map a logical key (as stored in the DB) to its physical key in the bucket by
 * applying the app's S3_KEY_PREFIX. Idempotent — won't double-prefix.
 */
export function physicalKey(key: string): string {
  const prefix = getS3KeyPrefix();
  if (typeof key !== "string" || !key || key.length > 900 || /[\\\x00-\x1f\x7f:]/.test(key) || key.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Invalid document storage key");
  return key.startsWith(`${prefix}/`) ? key : `${prefix}/${key}`;
}

/**
 * Upload a buffer to storage. Returns the storage key.
 */
export async function uploadDocument(
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<string> {
  if (!isStorageConfigured()) {
    throw new Error("S3 storage is not configured. Set S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_BUCKET, and S3_KEY_PREFIX.");
  }

  const client = storageClient();
  await client.send(
    new PutObjectCommand({
      Bucket: getS3Bucket(),
      Key: physicalKey(key),
      Body: buffer,
      ContentType: contentType,
    }),
  );
  logger.info(`${TAG} Uploaded to S3 — ${physicalKey(key)} (${buffer.length} bytes)`);
  // Return the logical key (no prefix) — that's what callers persist in the DB.
  return key;
}

/**
 * Download a document from storage. Returns the buffer and content type.
 */
export async function downloadDocument(
  key: string,
): Promise<{ buffer: Buffer; contentType: string }> {
  if (!isStorageConfigured()) {
    throw new Error("S3 storage is not configured. Set S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_BUCKET, and S3_KEY_PREFIX.");
  }

  const client = storageClient();
  const response = await client.send(
    new GetObjectCommand({ Bucket: getS3Bucket(), Key: physicalKey(key) }),
  ) as { Body?: unknown; ContentType?: string };
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > 64 * 1024 * 1024) throw new Error("Stored document exceeds the download limit");
    chunks.push(chunk);
  }
  return {
    buffer: Buffer.concat(chunks),
    contentType: response.ContentType || "application/octet-stream",
  };
}

/**
 * Remove an object from storage. Best-effort: the DB row that points at the
 * object is the source of truth, so a bucket that refuses the delete must not
 * fail the caller's request — it only leaves an orphan behind.
 */
export async function deleteDocument(key: string): Promise<boolean> {
  if (!isStorageConfigured()) return false;

  try {
    const client = storageClient();
    await client.send(
      new DeleteObjectCommand({ Bucket: getS3Bucket(), Key: physicalKey(key) }),
    );
    logger.info(`${TAG} Deleted from S3 — ${physicalKey(key)}`);
    return true;
  } catch (err) {
    logger.warn(`${TAG} Delete failed for ${physicalKey(key)}: ${(err as Error).message}`);
    return false;
  }
}

/**
 * Build the storage key for a document.
 */
export function buildDocumentKey(
  userId: string,
  orderId: string,
  docType: "label" | "invoice" | "manifest",
  ext = "pdf",
): string {
  return `documents/${userId}/${docType}/${orderId}.${ext}`;
}

/**
 * Labels are immutable snapshots of the AWB printed into their barcode. Keep
 * the AWB in the object key so an older background job cannot overwrite the
 * current shipment's label while an order is being rebooked.
 */
export function buildLabelDocumentKey(userId: string, orderId: string, awb: string): string {
  const safeAwb = awb.replace(/[^a-zA-Z0-9._-]/g, "_") || "unknown";
  return `documents/${userId}/label/${orderId}-${safeAwb}.pdf`;
}
