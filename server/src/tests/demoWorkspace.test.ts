import test from "node:test";
import assert from "node:assert/strict";
import {
  freshDemoWorkspace,
  demoHome,
  demoDashboard,
  filteredOrders,
} from "../services/demoWorkspace.js";
test("sample workspaces contain independent data, valid shipment histories and balanced virtual credits", () => {
  const a = freshDemoWorkspace(),
    b = freshDemoWorkspace();
  assert.equal(a.orders.length, 36);
  assert.equal(
    a.transactions.reduce((sum, t) => sum + t.amount, 0),
    a.balance,
  );
  assert.notEqual(a.orders[0].id, b.orders[0].id);
  assert.ok(a.orders.every((o) => o.orderId.startsWith("WOW-DEMO-")));
  assert.ok(
    a.orders
      .filter((o) => ["draft", "ready"].includes(o.status))
      .every((o) => !o.awb),
  );
  assert.ok(
    a.orders
      .filter((o) => o.status === "delivered")
      .every((o) => o.history.at(-1)?.title === "delivered"),
  );
  assert.ok(
    a.orders.every((o) =>
      o.history.every((e) => Date.parse(e.at) <= Date.now()),
    ),
  );
  a.orders[0].name = "Edited demo";
  a.balance = 500;
  assert.equal(b.balance, 25000);
  assert.notEqual(b.orders[0].name, "Edited demo");
});
test("home, analytics and date-filtered reports derive their metrics from saved demo orders", () => {
  const data = freshDemoWorkspace();
  const home = demoHome(data),
    dashboard = demoDashboard(data);
  assert.equal(home.quickStats.ordersInPeriod, data.orders.length);
  assert.equal(dashboard.kpis.totalOrders.current, data.orders.length);
  const transit = data.orders.find((o) => o.status === "in_transit")!;
  transit.status = "delivered";
  assert.equal(
    demoHome(data).quickStats.inTransit,
    home.quickStats.inTransit - 1,
  );
  assert.ok(
    demoDashboard(data).kpis.deliveryRate.current >
      dashboard.kpis.deliveryRate.current,
  );
  const filtered = filteredOrders(data, { days: 3 });
  assert.ok(filtered.length > 0 && filtered.length < data.orders.length);
  assert.equal(
    demoDashboard(data, { days: 3 }).kpis.totalOrders.current,
    filtered.length,
  );
  assert.equal(
    demoHome(data, { from: "2100-01-01" }).quickStats.ordersInPeriod,
    0,
  );
});
