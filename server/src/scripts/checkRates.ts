/**
 * Smoke-test the B2C rate calculator without booting the API.
 *
 * Runs a pincode pair (or a few defaults) through the same
 * fetchAvailableCouriers() the /rates endpoint uses, so you can tell apart
 * "our pricing is missing" from "the aggregator says this route isn't
 * serviceable" — the availability service logs a breakdown of both.
 *
 * Usage:
 *   npm run check:rates                                  # default routes, 1kg prepaid
 *   npm run check:rates -- 110059 395009                 # one route
 *   npm run check:rates -- 110059 395009 2500 cod 1499   # weight(g), payment, order amount
 */

import dotenv from "dotenv";
import { connectDB, disconnectDB } from "../config/db.js";
import { fetchAvailableCouriers } from "../services/courierAvailability.js";

dotenv.config();

const [origin, destination, weightArg, paymentArg, amountArg] = process.argv.slice(2);

const ROUTES: Array<[string, string]> =
  origin && destination
    ? [[origin, destination]]
    : [
        ["110059", "395009"],
        ["110001", "400001"],
        ["560001", "560034"],
      ];

const weight = Number(weightArg) || 1000; // grams
const paymentType = paymentArg === "cod" ? "cod" : "prepaid";
const orderAmount = Number(amountArg) || 999;
const plan = process.env.RATE_PLAN || "basic";

async function main() {
  await connectDB();

  for (const [from, to] of ROUTES) {
    const list = await fetchAvailableCouriers({
      origin: from,
      destination: to,
      weight,
      paymentType,
      orderAmount,
      plan,
      orderType: "B2C",
    });

    console.log(
      `\n=== ${from} → ${to} · ${weight}g · ${paymentType} · plan=${plan} — ${list.length} courier(s)`,
    );
    for (const c of list) {
      console.log(
        `   ${c.name} [${c.mode}] zone=${c.zone.code} fwd=₹${c.rate.forward} cod=₹${c.rate.codCharges} total=₹${c.rate.totalCharge}${c.tag ? `  (${c.tag})` : ""}`,
      );
    }
  }

  await disconnectDB();
}

main().catch((err) => {
  console.error("Rate check failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
