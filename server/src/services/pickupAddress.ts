import { and, asc, count, desc, eq, ne } from "drizzle-orm";
import { db } from "../config/db.js";
import { pickupAddresses } from "../db/schema.js";
import { EkartProvider } from "./providers/EkartProvider.js";
import { DelhiveryProvider } from "./providers/DelhiveryProvider.js";
import { ShipexProvider } from "./providers/ShipexProvider.js";
import { ShiprocketProvider } from "./providers/ShiprocketProvider.js";
import { loadActiveAccounts } from "./providers/index.js";
import logger from "../config/logger.js";
import { AppError } from "../utils/AppError.js";
import { sanitizeCourierError, GENERIC_COURIER_FAILURE } from "../utils/sellerFacing.js";

// Constants previously defined in models/PickupAddress.ts — inlined here.
export const ADDRESS_ROLES = [
  "warehouse_manager",
  "warehouse_assistant",
  "warehouse_helper",
] as const;

export const ADDRESS_TYPES = ["pickup", "rto"] as const;

export type AddressRole = (typeof ADDRESS_ROLES)[number];
export type AddressType = (typeof ADDRESS_TYPES)[number];

type PickupAddressRow = typeof pickupAddresses.$inferSelect;
type PickupAddressInsert = typeof pickupAddresses.$inferInsert;

// ── Custom Error ──

export class PickupAddressError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "PickupAddressError";
  }
}

// ── DTO helper ──

export interface PickupAddressListItem {
  id: string;
  nickname: string;
  contactName: string;
  phone: string;
  email: string;
  role: string;
  landmark?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  country: string;
  pincode: string;
  gstNumber?: string;
  isPrimary: boolean;
  addressType: string;
  isSameAsRto: boolean;
  rtoAddress?: Record<string, unknown>;
  latitude?: number;
  longitude?: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  /**
   * Per-courier-portal registration outcome, set on create/update.
   *
   * Internal — the controller strips it and sends only the reason, because it
   * names the provider and account and the seller panel is white-labelled. It
   * exists so a pickup location that never made it onto the portal is reported
   * at all: it used to fail silently into a server log while the seller was
   * told the address had been added.
   */
  providerSync?: ProviderSyncResult[];
}

/**
 * Fields that make up the address a courier portal holds. Editing any of them
 * has to be pushed back to the portals; editing anything else (a nickname note,
 * GST number, coordinates) does not.
 */
const ADDRESS_SYNC_FIELDS = [
  "nickname",
  "contactName",
  "phone",
  "email",
  "addressLine1",
  "addressLine2",
  "city",
  "state",
  "country",
  "pincode",
] as const;

/** Outcome of registering one address on one provider account. */
export interface ProviderSyncResult {
  provider: string;
  account: string;
  success: boolean;
  error?: string;
}

/**
 * The seller-facing half of a failed {@link ProviderSyncResult}.
 *
 * Returns the courier's own rejection reason ("Address line 1 should have
 * House no / Flat no / Road no.") because that is what the seller has to act
 * on — but never the provider or account behind it, and never a transport
 * error that carries the aggregator's hostname. The seller panel is
 * white-labelled; the full detail stays in the server logs for support.
 *
 * The scrubbing itself lives in utils/sellerFacing so booking, manifesting,
 * pickup and address registration all hide the same things.
 */
export async function toSellerReason(result: ProviderSyncResult): Promise<string> {
  const reason = await sanitizeCourierError(result.error);
  return reason === GENERIC_COURIER_FAILURE
    ? "The courier rejected this address. Please check the address details and try again."
    : reason;
}

function toListItem(doc: PickupAddressRow): PickupAddressListItem {
  const item: PickupAddressListItem = {
    id: doc.id,
    nickname: doc.nickname ?? "",
    contactName: doc.contactName ?? "",
    phone: doc.phone ?? "",
    email: doc.email ?? "",
    role: doc.role ?? "",
    addressLine1: doc.addressLine1 ?? "",
    city: doc.city ?? "",
    state: doc.state ?? "",
    country: doc.country ?? "India",
    pincode: doc.pincode ?? "",
    isPrimary: doc.isPrimary,
    addressType: doc.addressType ?? "pickup",
    isSameAsRto: doc.isSameAsRto,
    isActive: doc.isActive,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };

  if (doc.landmark) item.landmark = doc.landmark;
  if (doc.addressLine2) item.addressLine2 = doc.addressLine2;
  if (doc.gstNumber) item.gstNumber = doc.gstNumber;
  if (doc.latitude != null) item.latitude = doc.latitude;
  if (doc.longitude != null) item.longitude = doc.longitude;
  if (doc.rtoAddress) item.rtoAddress = doc.rtoAddress as Record<string, unknown>;

  return item;
}

// ── Public API ──

export async function listAddresses(
  userId: string,
): Promise<PickupAddressListItem[]> {
  const docs = await db
    .select()
    .from(pickupAddresses)
    .where(and(eq(pickupAddresses.userId, userId), eq(pickupAddresses.isActive, true)))
    .orderBy(desc(pickupAddresses.isPrimary), asc(pickupAddresses.createdAt));

  return docs.map(toListItem);
}

export async function getAddress(
  userId: string,
  addressId: string,
): Promise<PickupAddressListItem> {
  const doc = await db.query.pickupAddresses.findFirst({
    where: and(
      eq(pickupAddresses.id, addressId),
      eq(pickupAddresses.userId, userId),
      eq(pickupAddresses.isActive, true),
    ),
  });

  if (!doc) throw new PickupAddressError(404, "Address not found");
  return toListItem(doc);
}

type CreatePickupAddressInput = Omit<
  PickupAddressInsert,
  "id" | "userId" | "isPrimary" | "isActive" | "addressType" | "createdAt" | "updatedAt"
>;

export async function createAddress(
  userId: string,
  data: CreatePickupAddressInput,
  opts: { syncProviders?: boolean } = {},
): Promise<PickupAddressListItem & { row: PickupAddressRow }> {
  // Auto-set as primary if this is the user's first address
  const [{ value: existingCount }] = await db
    .select({ value: count() })
    .from(pickupAddresses)
    .where(and(eq(pickupAddresses.userId, userId), eq(pickupAddresses.isActive, true)));

  const isPrimary = existingCount === 0;

  const [doc] = await db
    .insert(pickupAddresses)
    .values({
      ...data,
      userId,
      addressType: "pickup",
      isPrimary,
      isActive: true,
    })
    .returning();

  // Register the pickup address on every active provider account that supports
  // portal-side registration. With multi-account, two Xpressbees franchises
  // (for example) each get the address registered independently.
  //
  // This is awaited rather than fire-and-forget: a rejection from the portal
  // (e.g. Shiprocket refusing an address line with no house number) means the
  // seller cannot actually ship from this location, so they have to be told
  // now instead of discovering it at booking time.
  //
  // The bulk importer opts out and syncs its rows concurrently afterwards —
  // one portal round-trip per row, serially, would blow past the request
  // timeout on a large file.
  const providerSync =
    opts.syncProviders === false ? undefined : await syncAddressSafely(doc);

  return { ...toListItem(doc), providerSync, row: doc };
}

/** Provider sync that resolves to an empty result set instead of throwing. */
async function syncAddressSafely(doc: PickupAddressRow): Promise<ProviderSyncResult[]> {
  try {
    return await syncPickupAddressToAllAccounts(doc);
  } catch (err) {
    logger.warn(
      `[PickupAddress] Multi-account sync error for "${doc.nickname}": ${(err as Error)?.message}`,
    );
    return [];
  }
}

// ── Bulk create ──

/** A raw row as parsed from an uploaded bulk pickup-address file. */
export interface BulkAddressRow {
  nickname?: string;
  contactName?: string;
  phone?: string;
  email?: string;
  role?: string;
  landmark?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  country?: string;
  pincode?: string;
  gstNumber?: string;
}

export interface BulkAddressRowResult {
  rowNumber: number;
  nickname: string;
  success: boolean;
  error?: string;
  /** Row saved, but at least one courier portal refused to register it. */
  warning?: string;
}

export interface BulkAddressResult {
  total: number;
  successCount: number;
  failedCount: number;
  results: BulkAddressRowResult[];
}

/** Max rows accepted in a single bulk pickup-address import. */
export const BULK_ADDRESS_MAX = 500;

const PHONE_RE = /^\d{10}$/;
const PINCODE_RE = /^\d{6}$/;

const isFilled = (v?: string): v is string => typeof v === "string" && v.trim().length > 0;

/** Validate one bulk row; returns an error message, or null if valid. */
function validateBulkRow(row: BulkAddressRow): string | null {
  if (!isFilled(row.nickname)) return "Nickname is required";
  if (!isFilled(row.contactName)) return "Contact name is required";
  if (!isFilled(row.phone) || !PHONE_RE.test(row.phone.trim())) return "Valid 10-digit phone required";
  if (!isFilled(row.email)) return "Email is required";
  if (isFilled(row.role) && !ADDRESS_ROLES.includes(row.role.trim() as AddressRole)) {
    return `Role must be one of: ${ADDRESS_ROLES.join(", ")}`;
  }
  if (!isFilled(row.addressLine1)) return "Address line 1 is required";
  if (!isFilled(row.city)) return "City is required";
  if (!isFilled(row.state)) return "State is required";
  if (!isFilled(row.pincode) || !PINCODE_RE.test(row.pincode.trim())) return "Valid 6-digit pincode required";
  // Courier portals reject a warehouse address whose line 1 carries no
  // premises number, so reject it here rather than importing a row that can
  // never be registered.
  if (!/\d/.test(row.addressLine1)) {
    return "Address line 1 must include a house / flat / building or road number";
  }
  return null;
}

/** How many portal registrations the bulk importer keeps in flight at once. */
const BULK_SYNC_CONCURRENCY = 5;

/**
 * Create many pickup addresses in one request. Each row is validated and
 * created independently (reusing {@link createAddress} so the first-address
 * primary flag still applies), and a per-row success/error result is returned —
 * one bad row never aborts the whole batch. RTO is set same-as-pickup for
 * imported rows.
 *
 * The rows are inserted serially (the primary flag depends on the running
 * count) but registered on the courier portals afterwards, a few at a time, so
 * a 500-row file doesn't spend one serial round-trip per row.
 */
export async function bulkCreateAddresses(
  userId: string,
  rows: BulkAddressRow[],
): Promise<BulkAddressResult> {
  const results: BulkAddressRowResult[] = [];
  const created: Array<{ result: BulkAddressRowResult; row: PickupAddressRow }> = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const label = row.nickname?.trim() || `Row ${i + 1}`;

    const validationError = validateBulkRow(row);
    if (validationError) {
      results.push({ rowNumber: i + 1, nickname: label, success: false, error: validationError });
      continue;
    }

    try {
      const address = await createAddress(
        userId,
        {
          nickname: row.nickname!.trim(),
          contactName: row.contactName!.trim(),
          phone: row.phone!.trim(),
          email: row.email!.trim(),
          role: (isFilled(row.role) ? row.role.trim() : "warehouse_manager") as AddressRole,
          landmark: isFilled(row.landmark) ? row.landmark.trim() : undefined,
          addressLine1: row.addressLine1!.trim(),
          addressLine2: isFilled(row.addressLine2) ? row.addressLine2.trim() : undefined,
          city: row.city!.trim(),
          state: row.state!.trim(),
          country: isFilled(row.country) ? row.country.trim() : "India",
          pincode: row.pincode!.trim(),
          gstNumber: isFilled(row.gstNumber) ? row.gstNumber.trim() : undefined,
          isSameAsRto: true,
        },
        // Portal registration happens in the batched pass below.
        { syncProviders: false },
      );
      const result: BulkAddressRowResult = { rowNumber: i + 1, nickname: label, success: true };
      results.push(result);
      created.push({ result, row: address.row });
    } catch (err) {
      results.push({
        rowNumber: i + 1,
        nickname: label,
        success: false,
        error: err instanceof Error ? err.message : "Failed to create address",
      });
    }
  }

  // Register the inserted rows on the courier portals, a few at a time, and
  // annotate the ones a portal refused so the import summary can show them.
  for (let i = 0; i < created.length; i += BULK_SYNC_CONCURRENCY) {
    const slice = created.slice(i, i + BULK_SYNC_CONCURRENCY);
    await Promise.all(
      slice.map(async ({ result, row }) => {
        const rejected = (await syncAddressSafely(row)).filter((r) => !r.success);
        if (rejected.length) result.warning = await toSellerReason(rejected[0]);
      }),
    );
  }

  const successCount = results.filter((r) => r.success).length;
  return {
    total: rows.length,
    successCount,
    failedCount: rows.length - successCount,
    results,
  };
}

/**
 * For each active service-provider account, register the pickup address on
 * the corresponding portal. Only Ekart / Delhivery / ShipEx / Shiprocket expose
 * a registerPickupAddress method; other slugs are skipped.
 *
 * Accounts are registered in parallel and one portal failing never blocks the
 * others — but every outcome is returned so the caller can report it.
 */
export async function syncPickupAddressToAllAccounts(
  doc: typeof pickupAddresses.$inferSelect,
): Promise<ProviderSyncResult[]> {
  const accounts = await loadActiveAccounts();

  const jobs = accounts.map(async (account): Promise<ProviderSyncResult | null> => {
    const tag = `[PickupAddress] ${account.slug}/${account.name}`;
    const base = { provider: account.slug, account: account.name };

    let call: Promise<{ success: boolean; error?: string }> | null = null;

    if (account.slug === "ekart") {
      call = new EkartProvider(account).registerPickupAddress({
        alias: doc.nickname ?? "",
        phone: doc.phone ?? "",
        addressLine1: doc.addressLine1 ?? "",
        addressLine2: doc.addressLine2 ?? undefined,
        pincode: doc.pincode ?? "",
        city: doc.city ?? "",
        state: doc.state ?? "",
        country: doc.country ?? "India",
        latitude: doc.latitude ?? undefined,
        longitude: doc.longitude ?? undefined,
      });
    } else if (account.slug === "delhivery") {
      call = new DelhiveryProvider(account).registerPickupAddress({
        name: doc.nickname ?? "",
        phone: doc.phone ?? "",
        email: doc.email ?? "",
        address: doc.addressLine1 ?? "",
        pin: doc.pincode ?? "",
        city: doc.city ?? "",
        state: doc.state ?? "",
        country: doc.country ?? "India",
      });
    } else if (account.slug === "shipexindia") {
      call = new ShipexProvider(account).registerPickupAddress({
        contactName: doc.contactName ?? "",
        email: doc.email ?? "",
        phone: doc.phone ?? "",
        address: [doc.addressLine1, doc.addressLine2].filter(Boolean).join(", "),
        pincode: doc.pincode ?? "",
        city: doc.city ?? "",
        state: doc.state ?? "",
      });
    } else if (account.slug === "shiprocket") {
      call = new ShiprocketProvider(account).registerPickupAddress({
        // The nickname is what Shiprocket bills against at booking time.
        pickupLocation: doc.nickname ?? "",
        name: doc.contactName || doc.nickname || "",
        email: doc.email ?? "",
        phone: doc.phone ?? "",
        address: doc.addressLine1 ?? "",
        address2: doc.addressLine2 ?? undefined,
        city: doc.city ?? "",
        state: doc.state ?? "",
        country: doc.country ?? "India",
        pincode: doc.pincode ?? "",
      });
    }

    if (!call) return null;

    try {
      const result = await call;
      if (!result.success) {
        logger.warn(`${tag} sync failed for "${doc.nickname}": ${result.error}`);
      }
      return { ...base, success: result.success, error: result.error };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Registration failed";
      logger.warn(`${tag} sync failed for "${doc.nickname}": ${message}`);
      return { ...base, success: false, error: message };
    }
  });

  return (await Promise.all(jobs)).filter((r): r is ProviderSyncResult => r !== null);
}

export async function updateAddress(
  userId: string,
  addressId: string,
  data: Partial<PickupAddressInsert>,
): Promise<PickupAddressListItem> {
  // Prevent changing ownership or primary via update
  const {
    userId: _u,
    isPrimary: _p,
    isActive: _a,
    id: _id,
    createdAt: _c,
    updatedAt: _ud,
    ...updateData
  } = data as PickupAddressInsert;

  if (Object.keys(updateData).length === 0) {
    const existing = await getAddress(userId, addressId);
    return existing;
  }

  const [doc] = await db
    .update(pickupAddresses)
    .set({ ...updateData, updatedAt: new Date() })
    .where(
      and(
        eq(pickupAddresses.id, addressId),
        eq(pickupAddresses.userId, userId),
        eq(pickupAddresses.isActive, true),
      ),
    )
    .returning();

  if (!doc) throw new PickupAddressError(404, "Address not found");

  // Re-push to the courier portals whenever the posted address itself changed.
  // This is how a seller recovers from a rejected registration: fix the address
  // (e.g. add the missing house number) and saving re-registers it.
  const touchesPostedAddress = ADDRESS_SYNC_FIELDS.some((f) => f in updateData);
  if (!touchesPostedAddress) return toListItem(doc);

  const providerSync = await syncPickupAddressToAllAccounts(doc).catch((err) => {
    logger.warn(`[PickupAddress] Multi-account re-sync error for "${doc.nickname}": ${err?.message}`);
    return [] as ProviderSyncResult[];
  });

  return { ...toListItem(doc), providerSync };
}

export async function deleteAddress(
  userId: string,
  addressId: string,
): Promise<void> {
  const doc = await db.query.pickupAddresses.findFirst({
    where: and(
      eq(pickupAddresses.id, addressId),
      eq(pickupAddresses.userId, userId),
      eq(pickupAddresses.isActive, true),
    ),
  });

  if (!doc) throw new PickupAddressError(404, "Address not found");

  const wasPrimary = doc.isPrimary;

  // Soft delete
  await db
    .update(pickupAddresses)
    .set({ isActive: false, isPrimary: false, updatedAt: new Date() })
    .where(eq(pickupAddresses.id, addressId));

  // If was primary, reassign to oldest remaining
  if (wasPrimary) {
    const oldest = await db.query.pickupAddresses.findFirst({
      where: and(
        eq(pickupAddresses.userId, userId),
        eq(pickupAddresses.isActive, true),
        ne(pickupAddresses.id, addressId),
      ),
      orderBy: asc(pickupAddresses.createdAt),
    });

    if (oldest) {
      await db
        .update(pickupAddresses)
        .set({ isPrimary: true, updatedAt: new Date() })
        .where(eq(pickupAddresses.id, oldest.id));
    }
  }
}

export async function setPrimary(
  userId: string,
  addressId: string,
): Promise<PickupAddressListItem> {
  const doc = await db.query.pickupAddresses.findFirst({
    where: and(
      eq(pickupAddresses.id, addressId),
      eq(pickupAddresses.userId, userId),
      eq(pickupAddresses.isActive, true),
    ),
  });

  if (!doc) throw new PickupAddressError(404, "Address not found");

  // Unset current primary
  await db
    .update(pickupAddresses)
    .set({ isPrimary: false, updatedAt: new Date() })
    .where(and(eq(pickupAddresses.userId, userId), eq(pickupAddresses.isPrimary, true)));

  // Set new primary
  const [updated] = await db
    .update(pickupAddresses)
    .set({ isPrimary: true, updatedAt: new Date() })
    .where(eq(pickupAddresses.id, addressId))
    .returning();

  return toListItem(updated);
}
