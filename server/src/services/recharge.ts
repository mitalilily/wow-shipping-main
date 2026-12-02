import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import { getRazorpay } from "../config/razorpay.js";
import { db } from "../config/db.js";
import { users, walletTransactions } from "../db/schema.js";
import { createWalletTransaction, getWalletByUserId, TransactionType } from "./wallet.js";
import {
  DEFAULT_MIN_RECHARGE_AMOUNT,
  MAX_RECHARGE_AMOUNT,
  getWalletRechargeSettings,
} from "./platformSettings.js";
import { AppError } from "../utils/AppError.js";
import logger from "../config/logger.js";

export const MIN_RECHARGE_AMOUNT = DEFAULT_MIN_RECHARGE_AMOUNT;
export { MAX_RECHARGE_AMOUNT };

function timingSafeEqualHex(a: string, b: string): boolean {
  if (!/^[a-f0-9]+$/i.test(a) || !/^[a-f0-9]+$/i.test(b)) return false;
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export async function createRechargeOrder(opts: {
  userId: string;
  amount: number;
}): Promise<{
  orderId: string;
  amount: number;
  currency: string;
}> {
  const { userId, amount } = opts;
  const settings = await getWalletRechargeSettings();

  if (amount < settings.minimumAmount || amount > settings.maximumAmount) {
    throw new AppError(
      400,
      `Recharge amount must be between ₹${settings.minimumAmount} and ₹${settings.maximumAmount.toLocaleString("en-IN")}`,
    );
  }

  await getWalletByUserId(userId);

  const rzp = getRazorpay();
  const order = await rzp.orders.create({
    amount: Math.round(amount * 100),
    currency: "INR",
    receipt: `rch_${userId.slice(-8)}_${Date.now().toString(36)}`,
    notes: {
      userId,
      purpose: "wallet_recharge",
    },
  });

  logger.info(`[Recharge] Created Razorpay order=${order.id} userId=${userId} amount=₹${amount}`);

  return {
    orderId: order.id,
    amount,
    currency: "INR",
  };
}

export async function verifyAndCreditWallet(opts: {
  userId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): Promise<{ balance: number; creditedAmount: number }> {
  const { userId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = opts;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keySecret) {
    throw new AppError(500, "Razorpay is not configured");
  }

  const expectedSignature = crypto
    .createHmac("sha256", keySecret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest("hex");

  if (!timingSafeEqualHex(expectedSignature, razorpaySignature)) {
    logger.warn(`[Recharge] Signature mismatch userId=${userId} orderId=${razorpayOrderId}`);
    throw new AppError(400, "Payment verification failed - invalid signature");
  }

  const rzp = getRazorpay();
  const payment = (await rzp.payments.fetch(razorpayPaymentId)) as any;
  const order = (await rzp.orders.fetch(razorpayOrderId)) as any;

  if (payment.order_id !== razorpayOrderId || order.id !== razorpayOrderId) {
    logger.warn(
      `[Recharge] Order mismatch userId=${userId} orderId=${razorpayOrderId} paymentOrderId=${payment.order_id ?? "unknown"}`,
    );
    throw new AppError(400, "Payment verification failed - order mismatch");
  }

  if (order.notes?.userId !== userId || order.notes?.purpose !== "wallet_recharge") {
    logger.warn(`[Recharge] Order ownership mismatch userId=${userId} orderId=${razorpayOrderId}`);
    throw new AppError(400, "Payment verification failed - order ownership mismatch");
  }

  if (
    Number(payment.amount) !== Number(order.amount) ||
    payment.currency !== "INR" ||
    order.currency !== "INR"
  ) {
    logger.warn(`[Recharge] Amount/currency mismatch userId=${userId} orderId=${razorpayOrderId}`);
    throw new AppError(400, "Payment verification failed - amount mismatch");
  }

  if (payment.status === "authorized") {
    await rzp.payments.capture(razorpayPaymentId, Number(payment.amount), "INR");
    logger.info(`[Recharge] Captured Razorpay payment userId=${userId} paymentId=${razorpayPaymentId}`);
  } else if (payment.status !== "captured") {
    logger.warn(
      `[Recharge] Payment not successful userId=${userId} paymentId=${razorpayPaymentId} status=${payment.status}`,
    );
    throw new AppError(400, `Payment not completed (status: ${payment.status})`);
  }

  const amountInRupees = Number(payment.amount) / 100;
  const wallet = await getWalletByUserId(userId);
  const ref = `razorpay_${razorpayPaymentId}`;

  const existingTxn = await db.query.walletTransactions.findFirst({
    where: and(
      eq(walletTransactions.walletId, wallet.id),
      eq(walletTransactions.ref, ref),
      eq(walletTransactions.type, TransactionType.CREDIT),
    ),
  });
  if (existingTxn) {
    const currentWallet = await getWalletByUserId(userId);
    logger.info(`[Recharge] Duplicate verification ignored userId=${userId} paymentId=${razorpayPaymentId}`);
    return {
      balance: Number(currentWallet.balance),
      creditedAmount: Number(existingTxn.amount),
    };
  }

  await createWalletTransaction({
    walletId: wallet.id,
    amount: amountInRupees,
    type: TransactionType.CREDIT,
    reason: "Wallet recharge via Razorpay",
    ref,
    idempotencyKey: ref,
    meta: {
      razorpayOrderId,
      razorpayPaymentId,
      method: "razorpay",
    },
  });

  const updatedWallet = await getWalletByUserId(userId);
  const newBalance = Number(updatedWallet.balance);

  logger.info(
    `[Recharge] Credited ₹${amountInRupees} userId=${userId} paymentId=${razorpayPaymentId} newBalance=₹${newBalance}`,
  );

  const { notifyAsync, notifyAdmins } = await import("./notificationService.js");
  notifyAsync({
    userId,
    event: "wallet.recharged",
    data: { amount: amountInRupees, balance: newBalance },
  });

  (async () => {
    const seller = await db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: { name: true, firstName: true, email: true },
    });
    notifyAdmins("admin.wallet_recharged", {
      amount: amountInRupees,
      sellerName: seller?.name ?? seller?.firstName ?? "A seller",
    });
  })().catch(() => {});

  return {
    balance: newBalance,
    creditedAmount: amountInRupees,
  };
}
