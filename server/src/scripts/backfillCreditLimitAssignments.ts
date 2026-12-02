import "dotenv/config";
import { and, eq, sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { creditAccounts, creditTransactions } from "../db/schema.js";

const TAG = "[BackfillCreditLimitAssignments]";

async function main() {
  const apply = process.argv.includes("--apply");
  await connectDB();
  const accounts = await db.select().from(creditAccounts).where(sql`${creditAccounts.creditLimit} > 0`);
  const candidates = [] as typeof accounts;
  for (const account of accounts) {
    const prior = await db.query.creditTransactions.findFirst({
      where: and(eq(creditTransactions.accountId, account.id), sql`${creditTransactions.type} in ('limit_assigned', 'limit_updated')`),
    });
    if (!prior) candidates.push(account);
  }
  console.log(`${TAG} ${candidates.length} existing account(s) need a historical assignment entry`);
  if (!apply) {
    console.log(`${TAG} Dry run only. Re-run with --apply to insert the entries.`);
    return;
  }
  for (const account of candidates) {
    await db.insert(creditTransactions).values({
      accountId: account.id,
      userId: account.userId,
      type: "limit_assigned",
      amount: account.creditLimit,
      balanceBefore: "0",
      balanceAfter: account.creditLimit,
      referenceType: "credit_account",
      referenceId: account.id,
      reason: "Prepaid credit limit assigned (historical backfill)",
      metadata: { historicalBackfill: true, usedCreditAtBackfill: account.usedCredit },
    });
  }
  console.log(`${TAG} Inserted ${candidates.length} historical assignment entr(ies).`);
}

main().finally(() => disconnectDB().catch(() => {}));
