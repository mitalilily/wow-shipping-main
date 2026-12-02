import type { Request, Response } from "express";
import { desc, eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { pickupAddresses } from "../db/schema.js";
import {
  listUsers,
  getUserById,
  toggleUserActive,
  updateUserPlan,
  updateUserCompanyProfile,
  updateUserCodRemittanceCycle,
  updateAllSellerCodRemittanceCycles,
  getUserSummary,
} from "../services/user.js";
import { recordAudit } from "../utils/auditLog.js";
import { parseQuery, QType } from "../utils/parseQuery.js";

export async function handleListUsers(req: Request, res: Response) {
  const { search, page, limit, onboardingComplete, isVerified, isActive, plan, kycStatus, dateFrom, dateTo, sortField, sortOrder } = parseQuery(req, {
    search: QType.STRING,
    page: QType.NUMBER,
    limit: QType.NUMBER,
    onboardingComplete: QType.BOOLEAN,
    isVerified: QType.BOOLEAN,
    isActive: QType.BOOLEAN,
    plan: QType.STRING,
    kycStatus: QType.STRING,
    dateFrom: QType.STRING,
    dateTo: QType.STRING,
    sortField: QType.STRING,
    sortOrder: QType.STRING,
  });

  const result = await listUsers({
    search,
    onboardingComplete,
    isVerified,
    isActive,
    plan,
    kycStatus,
    dateFrom,
    dateTo,
    page,
    limit,
    sortField,
    sortOrder: sortOrder as "asc" | "desc" | undefined,
    // Staff admins only list the sellers assigned to them.
    sellerIds: req.adminScope?.scopeIds() ?? null,
  });
  res.json(result);
}

export async function handleGetUser(req: Request, res: Response) {
  req.adminScope?.assertCanAccessSeller(req.params.id);
  const user = await getUserById(req.params.id);
  res.json({ user });
}

export async function handleToggleUserActive(req: Request, res: Response) {
  const doc = await toggleUserActive(req.params.id);
  res.json({ message: `User ${doc.isActive ? "activated" : "deactivated"}` });
}

export async function handleUpdateUserPlan(req: Request, res: Response) {
  const previous = await getUserById(req.params.id);
  const doc = await updateUserPlan(req.params.id, req.body.plan);
  recordAudit(req, {
    action: "seller.update_plan",
    targetType: "User",
    targetId: doc.id,
    sellerId: doc.id,
    metadata: {
      previousPlan: previous.plan ?? null,
      assignedPlan: doc.plan,
      assignmentRecordedAt: new Date().toISOString(),
    },
  });
  res.json({ message: `User plan updated to ${doc.plan}` });
}

export async function handleUpdateUserCompanyProfile(req: Request, res: Response) {
  req.adminScope?.assertCanAccessSeller(req.params.id);
  const user = await updateUserCompanyProfile(req.params.id, req.body ?? {});
  recordAudit(req, {
    action: "seller.update_profile",
    targetType: "User",
    targetId: req.params.id,
    sellerId: req.params.id,
    metadata: {
      changedFields: Object.keys(req.body ?? {}).filter((field) => field !== "sellerCode"),
      companyIdImmutable: true,
    },
  });
  res.json({ message: "Seller company profile updated", user });
}

export async function handleUpdateUserCodRemittanceCycle(req: Request, res: Response) {
  req.adminScope?.assertCanAccessSeller(req.params.id);
  const user = await updateUserCodRemittanceCycle(req.params.id, req.body);
  const cycleLabel = user.codRemittanceCycleType === "weekly"
    ? `weekly on day ${user.codRemittanceCycleWeekday} with a ${user.codRemittanceCycleHoldDays}-day hold`
    : `D+${user.codRemittanceCycleDays}`;
  res.json({
    message: `COD remittance cycle updated to ${cycleLabel}`,
    user,
  });
}

export async function handleUpdateAllSellerCodRemittanceCycles(req: Request, res: Response) {
  const result = await updateAllSellerCodRemittanceCycles(req.body);
  const cycleLabel = result.cycleType === "weekly"
    ? `weekly with a ${result.holdDays}-day hold`
    : `D+${result.cycleDays}`;
  res.json({
    message: `COD remittance cycle updated to ${cycleLabel} for ${result.updated} seller${result.updated === 1 ? "" : "s"}`,
    ...result,
  });
}

export async function handleGetUserSummary(req: Request, res: Response) {
  const summary = await getUserSummary(req.params.id);
  res.json(summary);
}

export async function handleGetUserPickupAddresses(req: Request, res: Response) {
  const addresses = await db
    .select()
    .from(pickupAddresses)
    .where(eq(pickupAddresses.userId, req.params.id))
    .orderBy(desc(pickupAddresses.isPrimary), desc(pickupAddresses.createdAt));
  res.json({ addresses });
}
