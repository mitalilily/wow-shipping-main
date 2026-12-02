import test from "node:test";
import assert from "node:assert/strict";
import { nonNegativeDecimal } from "../utils/nonNegativeDecimal.js";

test("explicit zero and saved PostgreSQL decimal strings normalize to numbers", () => {
  for (const [input, expected] of [[0,0],["0.00",0],["0",0],[5.25,5.25],["5.25",5.25],[" 5.25 ",5.25],[".50",0.5],["+5",5]] as const) {
    assert.equal(nonNegativeDecimal(input),expected);
  }
});
test("missing, blank, non-numeric, non-finite and negative charges never become free charges", () => {
  for (const value of [null,undefined,""," ",false,true,[],[0],{},"foo","NaN","Infinity",NaN,Infinity,-Infinity,-1,"-0.01","0x10","1,000","1e309"]) {
    assert.equal(nonNegativeDecimal(value),null,`Must reject ${String(value)}`);
  }
});
