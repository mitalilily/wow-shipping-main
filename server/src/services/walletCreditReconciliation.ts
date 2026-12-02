import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { creditAccounts, creditTransactions, wallets, walletTransactions, users } from "../db/schema.js";
import { overdraftUsed, synchronizeWalletCredit, walletMoney } from "./walletCredit.js";

/** No wallet mutations. Repair stored usage only after the wallet ledger balances. */
export async function reconcileWalletCredit(input: { apply?: boolean; userId?: string; historicalWalletTransactionId?: string }) {
  if(input.historicalWalletTransactionId) {
    if(!input.userId) throw new Error("Historical audit requires an explicit seller");
    const owned=await db.select({id:walletTransactions.id}).from(walletTransactions).innerJoin(wallets,eq(wallets.id,walletTransactions.walletId)).where(and(eq(walletTransactions.id,input.historicalWalletTransactionId),eq(wallets.userId,input.userId)));
    if(!owned.length) throw new Error("Historical wallet transaction does not belong to this seller");
  }
  const candidates = await db.select({ userId: creditAccounts.userId }).from(creditAccounts).where(and(isNull(creditAccounts.deletedAt),input.userId ? eq(creditAccounts.userId,input.userId) : undefined));
  const reports: Record<string,unknown>[] = [];
  for (const candidate of candidates) {
    reports.push(await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id=${candidate.userId} FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM credit_accounts WHERE user_id=${candidate.userId} AND deleted_at IS NULL FOR UPDATE`);
      const wallet = await tx.query.wallets.findFirst({ where:eq(wallets.userId,candidate.userId) });
      const account = await tx.query.creditAccounts.findFirst({ where:and(eq(creditAccounts.userId,candidate.userId),isNull(creditAccounts.deletedAt)) });
      const seller = await tx.query.users.findFirst({ where:eq(users.id,candidate.userId),columns:{sellerCode:true} });
      if (!wallet || !account) return { sellerCode:seller?.sellerCode, status:"missing_wallet_or_credit" };
      const ledger = (await tx.execute(sql`SELECT coalesce(sum(CASE WHEN type='credit' THEN amount ELSE -amount END),0) AS net FROM wallet_transactions WHERE wallet_id=${wallet.id}`)).rows[0];
      const balance=walletMoney(wallet.balance), stored=walletMoney(account.usedCredit), expected=overdraftUsed(balance);
      const report: Record<string,unknown> = { sellerCode:seller?.sellerCode,walletBalance:balance,creditLimit:Number(account.creditLimit),storedUsed:stored,expectedUsed:expected,availableCredit:Math.max(0,Number(account.creditLimit)-expected),walletCashChanged:0 };
      if (walletMoney(ledger.net)!==balance) return {...report,status:"blocked_wallet_ledger_mismatch",ledgerNet:Number(ledger.net)};
      report.status=stored===expected ? "consistent" : input.apply ? "reconciled" : "would_reconcile";
      if(input.apply && stored!==expected) await synchronizeWalletCredit(tx,{userId:candidate.userId,beforeBalance:balance,afterBalance:balance,metadata:{repairSource:"wallet_credit_backfill_v1"}});
      if(input.historicalWalletTransactionId) {
        const original=await tx.query.walletTransactions.findFirst({where:and(eq(walletTransactions.id,input.historicalWalletTransactionId),eq(walletTransactions.walletId,wallet.id))});
        if(!original) return {...report,historicalAudit:"not_this_seller"};
        if(original.type!=="credit" || !original.ref?.startsWith("admin_adjustment_") || (original.meta as any)?.creditSyncVersion || original.createdAt<account.createdAt) return {...report,historicalAudit:"not_an_eligible_legacy_credit"};
        const linked=await tx.query.creditTransactions.findFirst({where:and(eq(creditTransactions.accountId,account.id),sql`(reference_id=${original.id} OR metadata->>'walletTransactionId'=${original.id} OR metadata->>'originalWalletTransactionId'=${original.id})`)});
        if(linked) return {...report,historicalAudit:"already_linked"};
        // Compare native Postgres timestamps: JavaScript Date truncates microseconds
        // and would otherwise exclude the original credit from its own balance.
        const historic=(await tx.execute(sql`SELECT coalesce(sum(CASE WHEN t.type='credit' THEN t.amount ELSE -t.amount END),0) AS net FROM wallet_transactions t JOIN wallet_transactions original ON original.id=${original.id}::uuid WHERE t.wallet_id=${wallet.id} AND (t.created_at,t.id)<=(original.created_at,original.id)`)).rows[0];
        const after=walletMoney(historic.net),before=walletMoney(after-Number(original.amount)),released=walletMoney(overdraftUsed(before)-overdraftUsed(after));
        if(released<=0) return {...report,historicalAudit:"no_historical_overdraft_repaid"};
        report.historicalAudit=input.apply ? "audit_added" : "would_add_audit";report.historicalCreditReleased=released;report.originalEventAt=original.createdAt.toISOString();
        if(input.apply) await tx.insert(creditTransactions).values({accountId:account.id,userId:candidate.userId,type:"historical_reconciliation",amount:"0",balanceBefore:String(expected),balanceAfter:String(expected),referenceType:"wallet_historical_audit",referenceId:original.id,
          reason:`Historical audit: manual wallet credit repaid Rs. ${released.toFixed(2)} of overdraft on ${original.createdAt.toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST. Recorded now; no new wallet credit, payment, or current credit-usage change.`,
          metadata:{auditOnly:true,historicalOnly:true,repairVersion:1,originalWalletTransactionId:original.id,originalEventAt:original.createdAt.toISOString(),historicalCreditReleased:released,historicalUsedBefore:overdraftUsed(before),historicalUsedAfter:overdraftUsed(after),walletCashChanged:0,currentUsedCreditChanged:0}});
      }
      return report;
    }));
  }
  return {apply:!!input.apply,reports};
}

export async function findWalletCreditMismatches() {
  return (await db.execute(sql`SELECT u.seller_code,c.user_id,w.balance,c.used_credit,greatest(0,-w.balance) AS expected_used FROM credit_accounts c JOIN wallets w ON w.user_id=c.user_id JOIN users u ON u.id=c.user_id WHERE c.deleted_at IS NULL AND c.used_credit<>greatest(0,-w.balance)`)).rows;
}
