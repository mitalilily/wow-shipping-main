import test from "node:test";
import assert from "node:assert/strict";
import { chooseDemoCourier } from "../services/demoCourierPolicy.js";
test("sample courier selection enforces blocklists, activation, preferences and matching rules", () => {
  const order = {
    pincode: "400001",
    paymentMode: "COD",
    courier: "Delhivery",
    amount: 2000,
  };
  assert.equal(chooseDemoCourier({}, order), "Delhivery");
  assert.throws(() =>
    chooseDemoCourier(
      { "pincode-block-list": { enabled: true, pincodes: ["400001"] } },
      order,
    ),
  );
  assert.equal(
    chooseDemoCourier(
      {
        "courier-priority": { mode: "Fastest" },
        "courier-selection": { couriers: { "Blue Dart": false } },
      },
      order,
    ),
    "Delhivery",
  );
  assert.equal(
    chooseDemoCourier(
      {
        "courier-rules": {
          rules: [
            {
              active: true,
              shippingType: "Domestic",
              parameters: {
                "Payment Mode": "Cash on Delivery",
                "Order Value": ">1000",
              },
              mode: "Custom",
              ranking: ["DTDC"],
            },
          ],
        },
      },
      order,
    ),
    "DTDC",
  );
  assert.throws(() =>
    chooseDemoCourier(
      {
        "courier-selection": {
          couriers: { Delhivery: false, DTDC: false, "Blue Dart": false },
        },
      },
      order,
    ),
  );
});
