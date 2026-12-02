import type { Request, Response } from "express";
import {
  listAddresses,
  getAddress,
  createAddress,
  updateAddress,
  deleteAddress,
  setPrimary,
  bulkCreateAddresses,
  BULK_ADDRESS_MAX,
  toSellerReason,
  type BulkAddressRow,
  type PickupAddressListItem,
} from "../services/pickupAddress.js";
import { AppError } from "../utils/AppError.js";

// ── List Addresses ──

export async function handleListAddresses(req: Request, res: Response) {
  const addresses = await listAddresses(req.userId!);
  res.json({ addresses });
}

// ── Get Address ──

export async function handleGetAddress(req: Request, res: Response) {
  const address = await getAddress(req.userId!, req.params.id);
  res.json({ address });
}

// ── Create Address ──

/**
 * The address row is saved whatever the courier portals say, but an address
 * they refused to register can't be shipped from — so it has to be reported
 * rather than left in a server log, which is how it used to fail.
 *
 * Only the rejection reason is returned, never the account or provider that
 * produced it: the seller panel is white-labelled and must not name the
 * aggregator. The provider is already in the server logs for support.
 */
async function describeSyncFailures(
  address: PickupAddressListItem,
): Promise<string | undefined> {
  const failures = (address.providerSync ?? []).filter((r) => !r.success);
  if (!failures.length) return undefined;
  const reasons = await Promise.all(failures.map(toSellerReason));
  return [...new Set(reasons)].join(" ");
}

/**
 * Split an address into the client-facing shape and its rejection warning.
 *
 * `row` (the raw DB record createAddress hands back for the bulk importer) and
 * `providerSync` (which names the provider and account) are both stripped —
 * the seller only ever gets the reason.
 */
async function toCreateResponse(address: PickupAddressListItem & { row?: unknown }) {
  const { row: _row, providerSync: _sync, ...rest } = address;
  return { address: rest, warning: await describeSyncFailures(address) };
}

export async function handleCreateAddress(req: Request, res: Response) {
  const address = await createAddress(req.userId!, req.body);
  res.status(201).json({ message: "Address created", ...(await toCreateResponse(address)) });
}

// ── Bulk Create Addresses ──

export async function handleBulkCreateAddresses(req: Request, res: Response) {
  const rows = req.body?.addresses as BulkAddressRow[] | undefined;
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new AppError(400, "addresses must be a non-empty array");
  }
  if (rows.length > BULK_ADDRESS_MAX) {
    throw new AppError(400, `You can import at most ${BULK_ADDRESS_MAX} addresses at once`);
  }
  const result = await bulkCreateAddresses(req.userId!, rows);
  res.status(201).json({ message: "Bulk import processed", ...result });
}

// ── Update Address ──

export async function handleUpdateAddress(req: Request, res: Response) {
  const address = await updateAddress(req.userId!, req.params.id, req.body);
  res.json({ message: "Address updated", ...(await toCreateResponse(address)) });
}

// ── Delete Address ──

export async function handleDeleteAddress(req: Request, res: Response) {
  await deleteAddress(req.userId!, req.params.id);
  res.json({ message: "Address deleted" });
}

// ── Set Primary ──

export async function handleSetPrimary(req: Request, res: Response) {
  const address = await setPrimary(req.userId!, req.params.id);
  res.json({ message: "Primary address updated", address });
}
