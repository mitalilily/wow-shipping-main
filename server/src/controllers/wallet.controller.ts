import type { Request, Response } from "express";
import {
  listWallets,
  getWalletByUserId,
  listTransactions,
  exportTransactions,
  adjustWallet,
  getBalance,
  createWallet,
  TransactionType,
} from "../services/wallet.js";
import {
  getWalletRechargeSettings,
  updateWalletRechargeSettings,
} from "../services/platformSettings.js";
import { parseSortParams } from "../utils/parseQuery.js";
import { formatIstDateTime } from "../utils/istDate.js";

const TX_SORT_FIELDS = ["createdAt", "amount"];

// ── Admin: list all wallets ──

export async function handleListWallets(req: Request, res: Response) {
  const result = await listWallets({
    search: req.query.search as string | undefined,
    dateFrom: req.query.dateFrom as string | undefined,
    dateTo: req.query.dateTo as string | undefined,
    page: req.query.page ? Number(req.query.page) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : undefined,
    sortBy: req.query.sortBy as string | undefined,
    sortOrder: req.query.sortOrder as "asc" | "desc" | undefined,
  });
  res.json(result);
}

export async function handleGetWalletRechargeSettings(_req: Request, res: Response) {
  const settings = await getWalletRechargeSettings();
  res.json(settings);
}

export async function handleUpdateWalletRechargeSettings(req: Request, res: Response) {
  const settings = await updateWalletRechargeSettings({
    minimumAmount: Number(req.body.minimumAmount),
  });
  res.json({
    message: "Wallet recharge settings updated",
    settings,
  });
}

// ── Admin: get wallet for a specific user ──

export async function handleGetUserWallet(req: Request, res: Response) {
  const wallet = await getWalletByUserId(req.params.userId);
  // `balance` is a Postgres `numeric` → comes back as a string. Coerce so the
  // API matches its declared `number` type (a string balance made the admin
  // "Adjust Wallet" preview concatenate: "0.00" + 500 → ₹0.01).
  res.json({ wallet: { ...wallet, balance: Number(wallet.balance) } });
}

// ── Admin: get transaction history for a user ──

export async function handleGetUserTransactions(req: Request, res: Response) {
  const wallet = await getWalletByUserId(req.params.userId);
  const sort = parseSortParams(req, TX_SORT_FIELDS);
  const result = await listTransactions({
    walletId: wallet.id,
    type: req.query.type as TransactionType | undefined,
    serviceProvider: req.query.serviceProvider as string | undefined,
    search: req.query.search as string | undefined,
    dateFrom: req.query.dateFrom as string | undefined,
    dateTo: req.query.dateTo as string | undefined,
    page: req.query.page ? Number(req.query.page) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : undefined,
    sort,
  });
  res.json(result);
}

export async function handleExportUserTransactions(req: Request, res: Response) {
  const wallet = await getWalletByUserId(req.params.userId);
  const transactions = await exportTransactions({
    walletId: wallet.id,
    type: req.query.type as TransactionType | undefined,
    serviceProvider: req.query.serviceProvider as string | undefined,
    search: req.query.search as string | undefined,
    dateFrom: req.query.dateFrom as string | undefined,
    dateTo: req.query.dateTo as string | undefined,
  });

  const csvValue = (value: unknown) => {
    const text = value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows = [
    ["Date", "Type", "Amount", "Currency", "Reason", "Reference", "Metadata"],
    ...transactions.map((transaction) => [
      formatIstDateTime(transaction.createdAt),
      transaction.type,
      transaction.amount,
      transaction.currency,
      transaction.reason,
      transaction.ref ?? "",
      transaction.meta ?? {},
    ]),
  ];

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename=wallet-transactions.csv");
  res.send(rows.map((row) => row.map(csvValue).join(",")).join("\n"));
}

// ── Admin: manual credit/debit ──

export async function handleAdjustWallet(req: Request, res: Response) {
  req.adminScope?.assertCanAccessSeller(req.params.userId);
  const { type, amount, reason, notes } = req.body;
  const result = await adjustWallet({
    userId: req.params.userId,
    type: type as TransactionType,
    amount: Number(amount),
    reason,
    notes,
    adminId: req.userId!,
    idempotencyKey: req.body.idempotencyKey,
  });
  res.json({
    message: `Wallet ${type}ed ₹${amount}`,
    wallet: result.wallet,
    transaction: result.transaction,
  });
}

// ── Customer: get own wallet balance ──

export async function handleGetMyBalance(req: Request, res: Response) {
  // createWallet is idempotent — ensures wallet exists for legacy users
  await createWallet(req.userId!);
  const result = await getBalance(req.userId!);
  res.json(result);
}

// ── Customer: get own transaction history ──

export async function handleGetMyTransactions(req: Request, res: Response) {
  const wallet = await getWalletByUserId(req.userId!);
  const sort = parseSortParams(req, TX_SORT_FIELDS);
  const result = await listTransactions({
    walletId: wallet.id,
    type: req.query.type as TransactionType | undefined,
    serviceProvider: req.query.serviceProvider as string | undefined,
    dateFrom: req.query.dateFrom as string | undefined,
    dateTo: req.query.dateTo as string | undefined,
    page: req.query.page ? Number(req.query.page) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : undefined,
    sort,
  });
  res.json(result);
}
