import assert from "node:assert/strict";
import test from "node:test";
import { overdraftUsed,walletMoney } from "../services/walletCredit.js";
test("credit usage is only the negative portion of wallet balance",()=>{
  assert.equal(overdraftUsed(-21342),21342);assert.equal(overdraftUsed(0),0);assert.equal(overdraftUsed(500),0);
  assert.equal(overdraftUsed(-0.01),0.01);assert.equal(walletMoney("97891.00"),97891);
  assert.equal(walletMoney(1.005),1.01);assert.equal(walletMoney(-1.005),-1.01);
  assert.throws(()=>walletMoney(Number.NaN),/Invalid/);assert.throws(()=>walletMoney(Infinity),/Invalid/);
});
