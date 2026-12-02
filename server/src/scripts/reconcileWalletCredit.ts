import "dotenv/config";
import { connectDB,disconnectDB } from "../config/db.js";
import { reconcileWalletCredit } from "../services/walletCreditReconciliation.js";
const arg=(name:string)=>process.argv.find((item)=>item.startsWith(`${name}=`))?.slice(name.length+1);
const userId=arg("--user-id"),historicalWalletTransactionId=arg("--historical-wallet-transaction");
for(const value of [userId,historicalWalletTransactionId]) if(value&&!/^[a-f0-9-]{36}$/i.test(value)) throw new Error("Invalid UUID argument");
if(historicalWalletTransactionId&&!userId) throw new Error("Historical audit requires an explicit --user-id");
await connectDB();
try { console.log(JSON.stringify(await reconcileWalletCredit({apply:process.argv.includes("--apply"),userId,historicalWalletTransactionId}))); }
finally { await disconnectDB(); }
