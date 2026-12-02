import test from "node:test";
import assert from "node:assert/strict";
import { resolveB2cWeightRate, additionalTermsError } from "../utils/b2cWeightRate.js";
import { configuredB2cRate } from "../services/configuredB2cRate.js";
import { calculateWeightAdjustment } from "../services/weightPricing.js";

const slabs = [{ minWeight: 0, maxWeight: 500 }, { minWeight: 500, maxWeight: 2000 }];
const rates = [{ forward: 50, rto: 30, codCharges: 10, codPercent: 2 }, { forward: 100, rto: 60, codCharges: 15, codPercent: 1 }];
const zone = { zone: "ROI", slabRates: rates, additionalWeight: 500, additionalRate: 20, additionalRtoRate: 12 };
const card = { weightSlabs: slabs, zoneRates: [zone], otherCharges: "5" } as any;

test("additional rates start strictly after last slab and round each started increment upward", () => {
  for (const [g, fwd, rto, units] of [[500,50,30,0],[501,100,60,0],[2000,100,60,0],[2001,120,72,1],[2500,120,72,1],[2501,140,84,2],[3000,140,84,2],[7500,320,192,11]]) {
    const result = resolveB2cWeightRate(slabs, zone, g)!;
    assert.equal(result.rate.forward, fwd); assert.equal(result.rate.rto, rto); assert.equal(result.additionalUnits, units);
  }
});
test("different plans/zones can have independent increments and decimal rates", () => {
  const alternate = { ...zone, additionalWeight: 250, additionalRate: 7.25, additionalRtoRate: 3.15 };
  assert.equal(resolveB2cWeightRate(slabs, alternate, 2501)!.rate.forward, 121.75);
  assert.equal(resolveB2cWeightRate(slabs, alternate, 2501)!.rate.rto, 69.45);
  assert.equal(resolveB2cWeightRate(slabs, zone, 2501)!.rate.forward, 140);
});
test("legacy finite and open-ended cards keep their existing prices; no invented tail", () => {
  const legacy = { slabRates: rates };
  assert.equal(resolveB2cWeightRate(slabs, legacy, 2000)!.rate.forward, 100);
  assert.equal(resolveB2cWeightRate(slabs, legacy, 2001), null);
  assert.equal(resolveB2cWeightRate([{minWeight:0,maxWeight:null}], {slabRates:[rates[0]]}, 100000)!.rate.forward, 50);
  assert.equal(additionalTermsError(slabs, {}), null);
  assert.equal(additionalTermsError(slabs, {additionalWeight:null,additionalRate:null,additionalRtoRate:null}), null);
});
test("incomplete, negative, non-finite or ambiguous open-ended tail rules are rejected", () => {
  for (const terms of [{additionalWeight:500}, {...zone,additionalWeight:0}, {...zone,additionalWeight:Infinity}, {...zone,additionalRate:-1}, {...zone,additionalRtoRate:null}, {...zone,additionalRate:"20"}]) {
    assert.ok(additionalTermsError(slabs, terms as any));
    assert.equal(resolveB2cWeightRate(slabs, {slabRates:rates,...terms} as any, 2500), null);
  }
  assert.ok(additionalTermsError([{minWeight:0,maxWeight:null}], zone));
  for (const grams of [0,-1,NaN,Infinity]) assert.equal(resolveB2cWeightRate(slabs,zone,grams),null);
  assert.equal(resolveB2cWeightRate(slabs,undefined,2500),null);
});
test("zero additional rates are intentional; decimal kg conversion does not add a spurious increment", () => {
  const free = {...zone, additionalRate:0, additionalRtoRate:0};
  assert.equal(resolveB2cWeightRate(slabs,free,3500)!.rate.forward,100);
  const smallSlabs=[{minWeight:0,maxWeight:100}];
  const decimal = {...zone,slabRates:[rates[0]],additionalWeight:100};
  assert.equal(resolveB2cWeightRate(smallSlabs,decimal,0.30000000000000004*1000)!.additionalUnits,2);
});
test("prepaid/full/partial COD quotes add incremental freight once and retain last slab COD rules", () => {
  const prepaid=configuredB2cRate(card,{id:"ROI",code:"ROI"},2600,"prepaid",899)!;
  assert.equal(prepaid.rate.totalCharge,145); assert.equal(prepaid.rate.rto,84);
  const cod=configuredB2cRate(card,{id:"ROI",code:"ROI"},2600,"cod",899)!;
  assert.equal(cod.rate.codCharges,23.99); assert.equal(cod.rate.totalCharge,168.99);
  const partial=configuredB2cRate(card,{id:"ROI",code:"ROI"},2600,"cod",850)!;
  assert.equal(partial.rate.codCharges,23.5); assert.equal(partial.rate.totalCharge,168.5);
  assert.equal(configuredB2cRate(card,{id:"missing",code:"missing"},2600,"cod",899),null);
});
test("immutable weight adjustment uses exactly the same tail for debit, refund and saved RTO quote", () => {
  const audit = {version:2,captureStatus:"complete",pricingModel:"b2c",chargeableWeightGrams:2000,
    pricingCard:{weightSlabs:slabs,selectedZoneRate:zone},bookedRate:{freightCharge:100,codCharges:0,otherCharges:5,totalCharge:105,rto:60}};
  const order = {weight:2000,paymentMode:"prepaid",declaredValue:"899",rateSnapshot:audit.bookedRate};
  const adjustment=calculateWeightAdjustment(order,audit,2.6);
  assert.equal(adjustment.charge,40); assert.equal(adjustment.pricingBasis.revised.rtoQuote,84);
  assert.equal((adjustment.pricingBasis as any).revisedWeightPricing.additionalUnits,2);
  const heavier = {...order,rateSnapshot:{...audit.bookedRate,freightCharge:140,totalCharge:145,rto:84}};
  assert.equal(calculateWeightAdjustment(heavier,{...audit,chargeableWeightGrams:2600,bookedRate:heavier.rateSnapshot},2).charge,-40);
  assert.equal(calculateWeightAdjustment(heavier,{...audit,chargeableWeightGrams:2600,bookedRate:heavier.rateSnapshot},2.9).charge,0);
});
