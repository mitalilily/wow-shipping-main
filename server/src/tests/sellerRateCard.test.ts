import test from "node:test";
import assert from "node:assert/strict";
import { sellerCourierCatalogue } from "../services/sellerRateCard.js";
import type { CourierListItem } from "../services/courier.js";

const courier = (id: string, overrides: Partial<CourierListItem> = {}): CourierListItem => ({
  id, name: `Courier ${id}`, serviceProvider: "shipmozo", serviceProviderDisplayName: "PRIVATE ACCOUNT",
  serviceProviderId: "active", brandId: null, brandName: "Courier", brandLogo: null,
  courierType: "delivery", businessType: ["b2c", "international"], isEnabled: true,
  logo: "/courier.svg", createdAt: new Date(), updatedAt: new Date(), ...overrides,
});
const empty = () => ({ b2c: new Set<string>(), b2b: new Set<string>(), international: new Set<string>() });

test("available couriers remain visible without prices; seller fields exclude provider and account data", () => {
  const rows = sellerCourierCatalogue([courier("one")], new Set(["active"]), ["shipmozo"], empty());
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => r.pricingStatus === "pricing_pending"));
  assert.deepEqual(Object.keys(rows[0]).sort(), ["id", "name", "logo", "serviceCode", "shippingType", "pricingStatus"].sort());
  assert.ok(!JSON.stringify(rows).includes("PRIVATE ACCOUNT"));
  assert.ok(!JSON.stringify(rows).includes("shipmozo"));
});

test("disabled, unconfigured, inactive and unassigned international services stay hidden", () => {
  const rows = sellerCourierCatalogue([
    courier("active"), courier("disabled", { isEnabled: false }),
    courier("inactive", { serviceProviderId: "inactive" }),
    courier("missing", { serviceProviderId: undefined }),
    courier("unassigned", { serviceProvider: "skynet", businessType: ["international"] }),
  ], new Set(["active"]), ["shipmozo"], empty());
  assert.deepEqual(rows.map(r => r.id), ["active", "active"]);
});

test("per-service plan pricing controls status; M5C never claims a live booking quote", () => {
  const priced = empty();
  priced.b2c.add("one");
  priced.international.add("one");
  priced.international.add("m5");
  const services = [courier("one"), courier("other"), courier("m5", { serviceProvider: "m5c", businessType: ["international"] })];
  const rows = sellerCourierCatalogue(services, new Set(["active"]), ["shipmozo", "m5c"], priced);
  assert.equal(rows.find(r => r.id === "one" && r.shippingType === "b2c")?.pricingStatus, "rates_available");
  assert.equal(rows.find(r => r.id === "one" && r.shippingType === "international")?.pricingStatus, "quote_on_booking");
  assert.equal(rows.find(r => r.id === "m5")?.pricingStatus, "quote_on_booking");
  assert.ok(rows.filter(r => r.id === "other").every(r => r.pricingStatus === "pricing_pending"));
  assert.ok(sellerCourierCatalogue(services, new Set(["active"]), ["shipmozo", "m5c"], empty()).every(r => r.pricingStatus === "pricing_pending"));
});

test("live B2C pricing is visible without exposing its margin or provider", () => {
  const priced = empty();
  priced.b2c.add("one");
  const rows = sellerCourierCatalogue([courier("one")], new Set(["active"]), [], priced, new Set(["one"]));
  assert.deepEqual(rows, [{ id: "one", name: "Courier one", logo: "/courier.svg", serviceCode: "ONE", shippingType: "b2c",
    pricingStatus: "rates_available", pricingMethod: "live" }]);
});
