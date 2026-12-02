// Disposable schema only. No real shipments, seller money, emails or S3 writes.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import pg from "pg";
import { eq, sql } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { users, plans, couriers, b2cZones, b2cPricing, orders, wallets } from "../db/schema.js";
import pricingRouter from "../routes/b2cPricing.js";
import ratesRouter from "../routes/rates.js";
import { signAccessToken } from "../services/auth.js";
import { UserRole } from "../models/User.js";
import { ensureCommercialVersions } from "../scripts/ensureCommercialVersions.js";
import { capturePricingAuditSnapshot, resolvePricingAuditSnapshot } from "../services/pricingAudit.js";
import { configuredB2cRate } from "../services/configuredB2cRate.js";
import { upsertPricing, batchUpsertPricing } from "../services/b2cPricing.js";
import { createWeightDiscrepancy, takeWeightDiscrepancyAction } from "../services/weightManagement.js";
import { generateInvoiceForUser } from "../services/billingInvoice.js";
import { processWebhookEvent } from "../services/webhookProcessor.js";
import { createWalletTransaction, TransactionType } from "../services/wallet.js";
import logger from "../config/logger.js";

if (process.env.ADDITIONAL_WEIGHT_QA !== "1") throw new Error("Run with ADDITIONAL_WEIGHT_QA=1");
const originalUrl = process.env.DATABASE_URL!;
const client = new pg.Client({connectionString:originalUrl.replace(/([?&])sslmode=[^&]*/g,"$1").replace(/[?&]$/,""),ssl:false});
const schema=`qa_additional_weight_${randomUUID().replaceAll("-","")}`;
assert.match(schema,/^qa_additional_weight_[a-f0-9]{32}$/);
let server: ReturnType<express.Express["listen"]> | undefined;
logger.silent=true;
for(const key of ["S3_ENDPOINT","S3_ACCESS_KEY_ID","S3_SECRET_ACCESS_KEY"]) delete process.env[key];
try {
  await client.connect();await client.query(`CREATE SCHEMA ${schema}`);
  for(const {tablename} of (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows) {
    assert.match(tablename,/^[a-z_0-9]+$/i);await client.query(`CREATE TABLE ${schema}."${tablename}" (LIKE public."${tablename}" INCLUDING ALL)`);
  }
  const url=new URL(originalUrl);url.searchParams.set("options",`-csearch_path=${schema},public`);process.env.DATABASE_URL=url.toString();
  await connectDB();await ensureCommercialVersions();
  const seller=randomUUID(),admin=randomUUID(),courier=randomUUID(),zoneId=randomUUID();
  await db.insert(users).values([{id:seller,role:"user",name:"QA Seller",plan:"basic",isActive:true},{id:admin,role:"superadmin",name:"QA Admin",isActive:true}]);
  await db.insert(plans).values([{slug:"basic",name:"Basic"},{slug:"gold",name:"Gold"}]);
  await db.insert(couriers).values({id:courier,name:"QA Courier",serviceProvider:"shiprocket",businessType:["b2c"],isEnabled:true});
  await db.insert(b2cZones).values({id:zoneId,code:"ROI",name:"Rest of India"});
  await db.insert(wallets).values({userId:seller,balance:"1000"});
  const app=express();app.use(express.json());app.use("/api/b2c-pricing",pricingRouter);app.use("/api/rates",ratesRouter);
  app.use((err:any,_req:any,res:any,_next:any)=>res.status(err.statusCode??err.status??500).json({message:err.message}));
  server=app.listen(0,"127.0.0.1");await new Promise<void>(r=>server!.once("listening",r));
  const origin=`http://127.0.0.1:${(server.address() as any).port}`;
  const adminToken=signAccessToken(admin,UserRole.SUPERADMIN),sellerToken=signAccessToken(seller,UserRole.USER);
  const call=async(path:string,body?:any,token=adminToken)=>{
    const response=await fetch(`${origin}/api/${path}`,{method:body?"POST":"GET",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
    return {status:response.status,body:await response.json() as any};
  };
  const slabs=[{minWeight:0,maxWeight:500},{minWeight:500,maxWeight:2000}];
  const slabRates=[{forward:50,rto:30,codCharges:10,codPercent:2},{forward:100,rto:60,codCharges:15,codPercent:1}];
  const terms={zone:zoneId,slabRates,additionalWeight:500,additionalRate:20,additionalRtoRate:12};
  const payload={courierId:courier,mode:"surface" as const,otherCharges:5,weightSlabs:slabs,planRates:{basic:[terms],gold:[{...terms,additionalRate:10}]}};
  assert.equal((await call("b2c-pricing/batch",payload,sellerToken)).status,403);
  let response=await call("b2c-pricing/batch",payload);assert.equal(response.status,200,JSON.stringify(response.body));
  const read=await call(`b2c-pricing/courier/${courier}?plan=basic`);assert.equal(read.status,200);
  assert.equal(typeof read.body.pricing.otherCharges,"number");assert.equal(read.body.pricing.otherCharges,5);
  assert.equal(read.body.pricing.zoneRates[0].additionalWeight,500);assert.equal(read.body.pricing.zoneRates[0].additionalRate,20);assert.equal(read.body.pricing.zoneRates[0].zone.code,"ROI");
  const sellerCard=await call("rates/rate-card",undefined,sellerToken);assert.equal(sellerCard.status,200,JSON.stringify(sellerCard.body));
  assert.equal(sellerCard.body.pricing[0].zoneRates[0].additionalRate,20);assert.equal(sellerCard.body.pricing[0].zoneRates[0].zone.name,"Rest of India");
  assert.equal(typeof sellerCard.body.pricing[0].otherCharges,"number");
  const singlePayload={courierId:courier,plan:"basic",mode:"surface" as const,otherCharges:5,weightSlabs:slabs,zoneRates:[terms]};
  for(const otherCharges of ["0.00","5.25",0,5.25]) {
    const single=await call("b2c-pricing",{...singlePayload,otherCharges});assert.equal(single.status,200,JSON.stringify(single.body));
    const fetched=await call(`b2c-pricing/courier/${courier}?plan=basic`);
    assert.equal(typeof fetched.body.pricing.otherCharges,"number");assert.equal(fetched.body.pricing.otherCharges,Number(otherCharges));
    const persisted=(await db.select().from(b2cPricing).where(eq(b2cPricing.plan,"basic")))[0];
    assert.equal(typeof persisted.otherCharges,"string","Exercise real PostgreSQL numeric wire values");
    const reload=await call("b2c-pricing/batch",{...payload,otherCharges:persisted.otherCharges});
    assert.equal(reload.status,200,JSON.stringify(reload.body));
    const listed=await call("b2c-pricing");assert.equal(listed.status,200);
    assert.equal(listed.body.pricing.find((p:any)=>p.plan==="basic").otherCharges,Number(otherCharges));
  }
  // Defense in depth: service calls are safe even without HTTP sanitizers.
  const direct=await upsertPricing({...singlePayload,otherCharges:"0.00"});assert.equal(direct.otherCharges,0);
  await batchUpsertPricing({...payload,otherCharges:"5.25"});
  for(const otherCharges of ["", " ", null, false, true, [], [0], {}, -1, "-0.01", "foo", "NaN", "Infinity"] as unknown[]) {
    for(const [path,body] of [["b2c-pricing",singlePayload],["b2c-pricing/batch",payload]] as const) {
      const invalid=await call(path,{...body,otherCharges});assert.equal(invalid.status,400,JSON.stringify({otherCharges,response:invalid.body}));
    }
    await assert.rejects(()=>upsertPricing({...singlePayload,otherCharges} as any),/valid non-negative number/);
    await assert.rejects(()=>batchUpsertPricing({...payload,otherCharges} as any),/valid non-negative number/);
  }
  const preserved=(await db.select().from(b2cPricing).where(eq(b2cPricing.plan,"basic")))[0];
  assert.equal(Number(preserved.otherCharges),5.25);assert.equal(preserved.zoneRates![0].additionalRate,20);
  assert.equal((await call("b2c-pricing/batch",payload)).status,200); // Restore original fixture amounts.
  console.log("PASS: real PostgreSQL numeric strings, zero/decimal single and batch HTTP saves, numeric list/detail/seller responses, direct-service normalization and blank/null/boolean/negative rejection without changing saved prices");
  for(const invalid of [
    {...payload,planRates:{basic:[{...terms,additionalRate:999}],gold:[{...terms,additionalWeight:0}]}},
    {...payload,weightSlabs:[{minWeight:0,maxWeight:null}],planRates:{basic:[{...terms,slabRates:[slabRates[0]]}]}},
    {...payload,planRates:{basic:[{...terms,additionalRtoRate:null}]}},
  ]) {
    response=await call("b2c-pricing/batch",invalid);assert.equal(response.status,400,JSON.stringify(response.body));
    assert.equal((await call(`b2c-pricing/courier/${courier}?plan=basic`)).body.pricing.zoneRates[0].additionalRate,20);
  }
  // Legacy imports must preserve terms instead of silently disabling them.
  assert.equal((await call("b2c-pricing/batch",{...payload,planRates:{basic:[{zone:zoneId,slabRates}]}})).status,200);
  const [card]=await db.select().from(b2cPricing).where(eq(b2cPricing.plan,"basic"));
  assert.equal(card.zoneRates![0].additionalRate,20);
  console.log("PASS: authenticated admin save/reload and seller rate card; zone labels; atomic multi-plan rejection; incomplete/open-ended/zero-step rules rejected; legacy imports preserve tail terms");
  const configured=configuredB2cRate(card,{id:zoneId,code:"ROI"},2600,"cod",899)!;
  const rate={...configured.rate,zone:"ROI"};assert.equal(rate.totalCharge,168.99);assert.equal(rate.rto,84);
  const audit=await capturePricingAuditSnapshot({userId:seller,courier:{id:courier,name:"QA",serviceProvider:"shiprocket"},providerAccount:{id:randomUUID(),slug:"shiprocket",name:"QA"} as any,orderType:"B2C",rate,chargeableWeightGrams:2600});
  const [order]=await db.insert(orders).values({userId:seller,orderId:"QA-TAIL-INVOICE",systemOrderId:"QA-TAIL-SYSTEM",awb:"QA-TAIL-AWB",courierId:courier,serviceProvider:"shiprocket",status:"in_transit",paymentMode:"cod",weight:2600,declaredValue:"899",codAmount:"850",rateSnapshot:rate,
    items:[{name:"QA Product",quantity:1,unitPrice:899}],metadata:{pricingAuditSnapshot:audit,chargeableWeight:2600}}).returning();
  await call("b2c-pricing/batch",{...payload,planRates:{basic:[{...terms,additionalRate:900,additionalRtoRate:500}]}});
  const saved=await resolvePricingAuditSnapshot(order.metadata);assert.equal((saved!.pricingCard as any).selectedZoneRate.additionalRate,20);
  assert.equal((saved!.weightPricing as any).additionalUnits,2);
  const debit=await createWeightDiscrepancy({awb:order.awb!,courierChargedWeight:3.1},admin);
  assert.equal(Number(debit.excessCharge),20);await takeWeightDiscrepancyAction(debit.id,"accept",seller,seller);
  assert.equal((await db.select().from(wallets))[0].balance,"980.00");
  const credit=await createWeightDiscrepancy({awb:order.awb!,courierChargedWeight:2.0},admin);
  assert.equal(Number(credit.excessCharge),-60);await takeWeightDiscrepancyAction(credit.id,"accept",seller,seller);
  assert.equal((await db.select().from(wallets))[0].balance,"1040.00");
  const beforeInvoice=(await db.select().from(wallets))[0].balance;
  const invoice=await generateInvoiceForUser(seller,{startDate:new Date(Date.now()-86400000),endDate:new Date(Date.now()+86400000)});
  assert.equal(Number(invoice.taxableValue),168.99);assert.equal(Number(invoice.totalAmount),168.99);assert.equal(invoice.orderCount,1);
  assert.equal((await db.select().from(wallets))[0].balance,beforeInvoice,"Receipt must not debit freight a second time");
  assert.equal((await db.execute(sql`SELECT count(*) AS n FROM wallet_transactions`)).rows[0].n,"2");
  const rtoEvent={awb:order.awb!,provider:"shiprocket",courierStatus:"RTO INITIATED",courierStatusCode:"9",rawPayload:{},eventTimestamp:new Date().toISOString()};
  await processWebhookEvent(rtoEvent);await processWebhookEvent(rtoEvent);
  assert.equal((await db.select().from(wallets))[0].balance,"956.00","RTO bills original 84, not base 60 or current card rate");
  assert.equal(Number((await db.execute(sql`SELECT count(*) AS n FROM wallet_transactions WHERE reason='RTO Charges'`)).rows[0].n),1);
  const [cancelOrder]=await db.insert(orders).values({userId:seller,orderId:"QA-TAIL-CANCEL",awb:"QA-TAIL-CANCEL",courierId:courier,serviceProvider:"shiprocket",status:"booked",paymentMode:"prepaid",weight:2600,rateSnapshot:rate}).returning();
  await createWalletTransaction({walletId:(await db.select().from(wallets))[0].id,amount:rate.totalCharge,type:TransactionType.DEBIT,reason:"Shipping Charges",ref:cancelOrder.id});
  const cancelEvent={awb:cancelOrder.awb!,provider:"shiprocket",courierStatus:"CANCELLED",courierStatusCode:"5",rawPayload:{},eventTimestamp:new Date().toISOString()};
  await processWebhookEvent(cancelEvent);await processWebhookEvent(cancelEvent);
  assert.equal((await db.select().from(wallets))[0].balance,"927.01","Cancellation refunds actual incremental freight once");
  assert.equal(Number((await db.execute(sql`SELECT count(*) AS n FROM wallet_transactions WHERE ref=${cancelOrder.id} AND type='credit'`)).rows[0].n),1);
  console.log("PASS: real RTO bills original additional-inclusive quote once after card edits; cancellation refunds actual additional-inclusive freight once");
  const cleared=await call("b2c-pricing/batch",{...payload,planRates:{basic:[{...terms,additionalWeight:null,additionalRate:null,additionalRtoRate:null}]}});
  assert.equal(cleared.status,200);const clearedCard=(await db.select().from(b2cPricing).where(eq(b2cPricing.plan,"basic")))[0];
  assert.equal(configuredB2cRate(clearedCard,{id:zoneId,code:"ROI"},2600,"cod",899),null);
  assert.equal((await resolvePricingAuditSnapshot(order.metadata))!.pricingCardVersionId,audit.pricingCardVersionId);
  console.log("PASS: immutable additional-rate history after edits/clear; real discrepancy debit/refund and exact wallet ledger; invoice uses booked freight/COD once without extra wallet debit; explicit disable and finite-tail out-of-range safety");
} finally {
  server?.close();await disconnectDB();await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await client.end();process.env.DATABASE_URL=originalUrl;
}
