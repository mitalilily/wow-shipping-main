import type { Request, Response } from "express";
import { deleteCreditAccount, getCreditSettlementPreview, getCreditSummary, listCreditAccounts, listCreditTransactions, setCreditAccountActive, settleRemittancesAgainstCredit, upsertCreditAccount } from "../services/creditBilling.js";

export async function handleListCreditAccounts(req: Request, res: Response) {
  res.json({ accounts: await listCreditAccounts(typeof req.query.search === "string" ? req.query.search : undefined, req.adminScope?.scopeIds() ?? null) });
}

export async function handleSaveCreditAccount(req: Request, res: Response) {
  req.adminScope?.assertCanAccessSeller(req.body.userId);
  const account = await upsertCreditAccount({
    userId: req.body.userId,
    creditLimit: Number(req.body.creditLimit),
    actorId: req.userId,
    dueDate: req.body.dueDate ?? null,
    statementFrequency: req.body.statementFrequency,
    statementDay: Number(req.body.statementDay ?? 1),
    usageAlertThresholdPercent: Number(req.body.usageAlertThresholdPercent ?? 80),
    settlementModes: Array.isArray(req.body.settlementModes) ? req.body.settlementModes : undefined,
    isActive: typeof req.body.isActive === "boolean" ? req.body.isActive : undefined,
  });
  res.json({ message: "Credit limit saved", account });
}

export async function handleSetCreditAccountActive(req: Request, res: Response) {
  req.adminScope?.assertCanAccessSeller(req.params.userId);
  const account = await setCreditAccountActive({ userId: req.params.userId, isActive: req.body.isActive, actorId: req.userId });
  res.json({ message: `Credit limit ${account.isActive ? "activated" : "deactivated"}`, account });
}

export async function handleDeleteCreditAccount(req: Request, res: Response) {
  req.adminScope?.assertCanAccessSeller(req.params.userId);
  await deleteCreditAccount({ userId: req.params.userId, actorId: req.userId });
  res.json({ message: "Credit limit deleted" });
}

export async function handleGetMyCreditSummary(req: Request, res: Response) {
  res.json(await getCreditSummary(req.userId!));
}

export async function handleListCreditTransactions(req: Request, res: Response) {
  const userId = typeof req.query.userId === "string" ? req.query.userId : undefined;
  if (userId) req.adminScope?.assertCanAccessSeller(userId);
  res.json({ transactions: await listCreditTransactions(userId) });
}

export async function handleCreditSettlementPreview(req: Request, res: Response) {
  const settlements = await getCreditSettlementPreview(req.body.remittanceIds);
  for (const settlement of settlements) req.adminScope?.assertCanAccessSeller(settlement.userId);
  res.json({ settlements });
}

export async function handleCreditSettlement(req: Request, res: Response) {
  const settlements = await getCreditSettlementPreview(req.body.remittanceIds);
  for (const settlement of settlements) req.adminScope?.assertCanAccessSeller(settlement.userId);
  const result = await settleRemittancesAgainstCredit({ remittanceIds: req.body.remittanceIds, utrNumber: req.body.utrNumber, adminId: req.userId! });
  res.json({ message: "COD remittance adjusted against credit", ...result });
}
