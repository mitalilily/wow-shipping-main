import test from "node:test"
import assert from "node:assert/strict"
import {purchaseQuote,validateCard,cleanArea} from "../services/purchaseMath.js"
import {assertAcceptedPrice} from "../services/internationalPricing.js"
import {exchange,inrOffers,parseRates} from "../services/inr.js"

const policy={plan:"p",id:"v",courierId:"a",percent:12}
const box=(weight:number)=>({length:10,breadth:10,height:10,weight})
const data={country:"GB",postalCode:"SW1A 1AA",packages:[box(1)]}
const config={countries:["GB"],exclude:[],lookup:"country",basis:"shipment",round:1,discount:50,divisor:5000,tax:18,terms:"",fx:{GBP:100},columns:["GB"],rows:[{to:null,unit:"kg",rates:[100]}],charges:[]}
const remote=cleanArea({country:"GB",code:"SW1",kind:"remote",mode:"district"})
const fee={name:"Remote",currency:"GBP",amount:2,unit:"box",trigger:"remote",state:"add",include:[],exclude:[]}
test("per-box foreign charges and margin are applied before GST",()=>{
 const c=validateCard({...config,charges:[fee]})
 const {price}=purchaseQuote(c,data,[remote],policy)
 assert.equal(price.providerCostMinor,35400)
 assert.equal(price.markupMinor,3600)
 assert.equal(price.sellingTotalMinor,39648)
 assertAcceptedPrice(price,396.48,policy)
 assert.throws(()=>assertAcceptedPrice(price,396.48,{...policy,id:"changed"}))
 assert.throws(()=>purchaseQuote({...c,fx:{}},data,[remote],policy))
 assert.throws(()=>purchaseQuote({...c,charges:[{...fee,state:"block"}]},data,[remote],policy))
 assert.throws(()=>validateCard({...c,charges:[{...fee,amount:null}]}))
})
test("imported matrix money is stored in cents without changing the quoted minor units",()=>{
 const c=validateCard({...config,currency:"INR",fx:{},rows:[{to:null,unit:"flat",rates:[2920.399999]}]})
 assert.equal(c.rows[0].rates[0],2920.4)
 const q=purchaseQuote(c,data,[],policy)
 assert.equal(q.price.providerCostMinor,344607)
})
test("per-box discount then rounding, and average-weight rate selection",()=>{
 const packages=[{length:50,breadth:40,height:31,weight:10.2},box(15.5),box(17.1)]
 assert.equal(purchaseQuote({...config,basis:"box"},{...data,packages},[],policy).chargeableWeight,46)
 const c={...config,basis:"average",rows:[{to:17,unit:"kg",rates:[100]},{to:30,unit:"kg",rates:[80]}]}
 const q=purchaseQuote(c,{...data,packages:[box(21),box(20),box(10)]},[],policy)
 assert.equal(q.breakdown.tier,17)
 assert.equal(q.price.preTax?.freightMinor,510000)
})
test("zones resolve multiple suburbs, missing prices never become free shipping",()=>{
 const zones=["A","B"].map((zone,i)=>cleanArea({country:"GB",code:"SW1A1AA",kind:"zone",mode:"exact",zone,locality:["North","South"][i]}))
 const c=validateCard({...config,lookup:"zone",round:.5,columns:["A","B"],rows:[{to:.5,unit:"flat",rates:[500,null]},{to:5,unit:"step",step:.5,rates:[50,45]}]})
 assert.throws(()=>purchaseQuote(c,data,zones,policy),/suburb/)
 assert.throws(()=>purchaseQuote(c,{...data,city:"south"},zones,policy))
 assert.equal(purchaseQuote(c,{...data,city:"north"},zones,policy).price.preTax?.freightMinor,55000)
 assert.throws(()=>validateCard({...c,rows:c.rows.slice().reverse()}))
})
test("country zone fallback applies fuel percent to freight before GST",()=>{
 const c=validateCard({...config, lookup:"zone", countryZones:{GB:"A"}, columns:["A","B"],
  fuelPercent:42.5, contents:"goods", wholeKgAbove:5, round:.5,
  rows:[{to:5,unit:"flat",rates:[1000,null]},{to:10,unit:"kg",rates:[100,null],fuelBasis:[80,null]}]})
 assert.equal("fuelBasis" in c.rows[1],false)
 const shipment={...data,shipmentType:"goods",packages:[box(5.2)]}
 const q=purchaseQuote(c,shipment,[],policy)
 assert.equal(q.chargeableWeight,6)
 assert.equal(q.price.preTax?.freightMinor,85500)
 assert.equal(q.breakdown.taxMinor,15390)
 const area=cleanArea({country:"GB",code:"SW1A1AA",kind:"zone",mode:"exact",zone:"B"})
 assert.throws(()=>purchaseQuote(c,shipment,[area],policy))
 assert.throws(()=>purchaseQuote(c,{...shipment,shipmentType:"documents"},[],policy))
})
test("country estimates without a postal code keep area-only services and bookings gated",()=>{
 const shipment={...data,postalCode:""};
 const zone={...config,lookup:"zone",columns:["A"]};
 assert.throws(()=>purchaseQuote(config,shipment,[],policy),/postcode/);
 assert.throws(()=>purchaseQuote(zone,shipment,[],policy,true),/needs a destination postcode/);
 assert.equal(purchaseQuote({...zone,countryZones:{GB:"A"}},shipment,[],policy,true).price.sellingTotalMinor,
   purchaseQuote(config,shipment,[],policy,true).price.sellingTotalMinor);
})
test("postcode exclusions apply only inside the selected country",()=>{
 const c=validateCard({...config,exclude:["GB"],excludedPostcodes:{GB:["sw1a-1aa"]}});
 assert.throws(()=>purchaseQuote(c,data,[],policy),/No rate/);
 assert.ok(purchaseQuote(c,{...data,postalCode:"SW1A 2AA"},[],policy).price.sellingTotalMinor);
 assert.throws(()=>purchaseQuote({...c,excludedPostcodes:{GB:[]}},data,[],policy),/No rate/);
 assert.throws(()=>validateCard({...c,excludedPostcodes:{US:["12345"]}}),/Select the country/);
})
test("foreign totals use inverse INR quotes, missing currencies and stale feeds fail closed",async()=>{
 const response={base_code:"INR",result:"success",time_last_update_unix:Date.now()/1000,rates:{INR:1,GBP:.01}}
 assert.throws(()=>parseRates({...response,base_code:"EUR"}))
 const old=global.fetch
 try{
 global.fetch=async()=>Response.json({...response,time_last_update_unix:1})
 assert.equal((await exchange()).asOf,0)
 assert.equal(parseRates(response).rates.GBP,100)
 await assert.rejects(inrOffers([{currency:"GBP",total:1}],"total"))
 assert.equal((await inrOffers([{currency:"INR",total:1}],"total"))[0].inrTotal,1)
 }finally{global.fetch=old}
})
