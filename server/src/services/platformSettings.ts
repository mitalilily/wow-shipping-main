import { eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { platformSettings } from "../db/schema.js";

export const WALLET_RECHARGE_SETTING_KEY = "wallet.recharge";
export const DEFAULT_MIN_RECHARGE_AMOUNT = 1;
export const MAX_RECHARGE_AMOUNT = 500_000;

export interface WalletRechargeSettings {
  minimumAmount: number;
  maximumAmount: number;
}

function normalizeMinimumAmount(value: unknown): number {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return DEFAULT_MIN_RECHARGE_AMOUNT;
  return Math.min(
    MAX_RECHARGE_AMOUNT,
    Math.max(DEFAULT_MIN_RECHARGE_AMOUNT, Math.round(amount * 100) / 100),
  );
}

export async function getWalletRechargeSettings(): Promise<WalletRechargeSettings> {
  const row = await db.query.platformSettings.findFirst({
    where: eq(platformSettings.key, WALLET_RECHARGE_SETTING_KEY),
  });
  const raw = row?.value?.minimumAmount;
  return {
    minimumAmount: normalizeMinimumAmount(raw),
    maximumAmount: MAX_RECHARGE_AMOUNT,
  };
}

export async function updateWalletRechargeSettings(input: {
  minimumAmount: number;
}): Promise<WalletRechargeSettings> {
  const minimumAmount = normalizeMinimumAmount(input.minimumAmount);
  const value = { minimumAmount };

  await db
    .insert(platformSettings)
    .values({
      key: WALLET_RECHARGE_SETTING_KEY,
      value,
    })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: {
        value,
        updatedAt: sql`now()`,
      },
    });

  return {
    minimumAmount,
    maximumAmount: MAX_RECHARGE_AMOUNT,
  };
}
