import "dotenv/config";
import { connectDB, disconnectDB } from "../config/db.js";
import { repairCourierException } from "../services/courierExceptionRepair.js";
const awb = process.argv.find(a=>a.startsWith("--awb="))?.slice(6);
if (!awb || !/^[a-zA-Z0-9-]+$/.test(awb)) throw new Error("Specify one reviewed --awb= value; dry-run by default, --apply to correct");
await connectDB();
try { console.log(JSON.stringify(await repairCourierException(awb, process.argv.includes("--apply")))); }
finally { await disconnectDB(); }
