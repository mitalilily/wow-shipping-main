import "dotenv/config";
import { connectDB, disconnectDB } from "../config/db.js";
import { shipmozoAccount, importShipmozoCouriers } from "../services/shipmozoAccount.js";
import { shipmozoArray } from "../services/shipmozo.js";
import { shipmozoDomesticType } from "../utils/shipmozoDomesticClass.js";

// Read-only provider quotes, followed by an upsert of returned catalogue IDs.
// No order, booking, rate margin or wallet changes are made.
try {
  await connectDB();
  const { client, account } = await shipmozoAccount();
  for (const [origin, destination] of [["110011","400001"],["560001","600001"],["110011","122001"]]) {
    const rates = shipmozoArray(await client.call("rates", {
      pickup_pincode: origin, delivery_pincode: destination, payment_type: "PREPAID",
      shipment_type: "FORWARD", order_amount: 1000, type_of_package: "B2B",
      rov_type: "ROV_OWNER", weight: 10000,
      dimensions: [{ no_of_box: 1, length: 22, width: 10, height: 10 }],
    }));
    const selected = rates.filter(r => typeof r.name === "string" && shipmozoDomesticType(r.name) === "b2b");
    const count = await importShipmozoCouriers(selected, "b2b", account.accountId);
    console.log(JSON.stringify({ route: origin + "-" + destination, imported: count, names: selected.map(r => r.name) }));
  }
} finally {
  await disconnectDB();
}
