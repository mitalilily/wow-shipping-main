import { readFile } from "node:fs/promises";
import logger from "../config/logger.js";

export async function walletPaymentInstructions() {
  const file = process.env.WALLET_MANUAL_PAYMENT_FILE;
  if (!file) return null;
  try {
    const { bank, upi } = JSON.parse(await readFile(file, "utf8"));
    const text = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 100;
    if (!text(bank?.holder) || !text(bank?.branch) || !text(bank?.accountType) ||
      !/^\d{8,18}$/.test(bank?.account) || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bank?.ifsc) ||
      !/^[\w.-]+@[\w.-]+$/.test(upi?.id) || !text(upi?.payee) ||
      typeof upi?.qr !== "string" || upi.qr.length > 1000000 ||
      !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(upi.qr)) {
      throw new Error("Invalid payment settings");
    }
    return {
      bank: { holder: bank.holder, branch: bank.branch, accountType: bank.accountType, account: bank.account, ifsc: bank.ifsc },
      upi: { id: upi.id, payee: upi.payee, qr: upi.qr },
    };
  } catch {
    logger.error("Wallet payment instructions could not be loaded");
    return null;
  }
}
