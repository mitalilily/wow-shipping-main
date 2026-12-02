import { registerCron } from "./index.js";
import { findWalletCreditMismatches } from "../services/walletCreditReconciliation.js";
import { notifyAdmins } from "../services/notificationService.js";
import logger from "../config/logger.js";
const alerted = new Map<string,string>();
registerCron({ name:"wallet-credit-consistency",schedule:"*/15 * * * *",runOnStartup:false,handler:async()=>{
  const rows=await findWalletCreditMismatches(),seen=new Set<string>();
  for(const row of rows) {
    const key=String(row.user_id),fingerprint=`${row.balance}:${row.used_credit}`;seen.add(key);
    if(alerted.get(key)===fingerprint) continue;
    alerted.set(key,fingerprint);
    logger.warn(`[WalletCreditAudit] mismatch seller=${row.seller_code} wallet=${row.balance} used=${row.used_credit} expected=${row.expected_used}; no automatic money movement`);
    notifyAdmins("admin.wallet_credit_mismatch",{sellerCode:row.seller_code,walletBalance:row.balance,storedUsed:row.used_credit,expectedUsed:row.expected_used});
  }
  for(const key of alerted.keys()) if(!seen.has(key)) alerted.delete(key);
}});
