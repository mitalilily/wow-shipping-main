// Read-only release verification: never books, adjusts money or edits cards.
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { b2cPricing } from "../db/schema.js";
import { configuredB2cRate } from "../services/configuredB2cRate.js";
import { signAccessToken } from "../services/auth.js";
import { UserRole } from "../models/User.js";
import logger from "../config/logger.js";

if(process.env.ADDITIONAL_WEIGHT_VERIFY!=="1")throw new Error("Run with ADDITIONAL_WEIGHT_VERIFY=1");
if (!process.env.ADMIN_URL || !process.env.CLIENT_URL) throw new Error("ADMIN_URL and CLIENT_URL are required");
const url=new URL(process.env.DATABASE_URL!);url.searchParams.set("options","-c default_transaction_read_only=on");process.env.DATABASE_URL=url.toString();
logger.silent=true;
await connectDB();
try {
  assert.equal((await db.execute(sql`SHOW default_transaction_read_only`)).rows[0].default_transaction_read_only,"on");
  const cards=await db.select().from(b2cPricing);let checks=0;
  const money=(n:number)=>Math.round((n+Number.EPSILON)*100)/100;
  for(const card of cards) {
    for(const zone of card.zoneRates??[]) {
      const weights=new Set((card.weightSlabs??[]).flatMap(s=>[s.minWeight, s.maxWeight??s.minWeight+10000, s.maxWeight==null?s.minWeight+1:(s.minWeight+s.maxWeight)/2]).filter(w=>w>0&&Number.isFinite(w)));
      for(const grams of weights) for(const payment of ["prepaid","cod"] as const) {
        const index=card.weightSlabs!.findIndex(s=>grams>=s.minWeight&&(s.maxWeight===null||grams<=s.maxWeight));
        const rate=zone.slabRates[index];if(!rate)continue;
        const forward=money(Number(rate.forward)),rto=money(Number(rate.rto)),cod=payment==="cod"?money(Number(rate.codCharges)+Number(rate.codPercent)/100*850.35):0;
        const other=money(Number(card.otherCharges??0)),total=money(forward+cod+other);
        const valid=[forward,rto,cod,other,total].every(n=>Number.isFinite(n)&&n>=0)&&total>0;
        const actual=configuredB2cRate(card,{id:zone.zone,code:zone.zone},grams,payment,850.35);
        assert.deepEqual(actual?.rate??null,valid?{forward,rto,freightCharge:forward,codCharges:cod,otherCharges:other,totalCharge:total}:null,`Existing slab price changed on card ${card.id}`);
        checks++;
      }
    }
  }
  console.log(`PASS: read-only comparison of ${cards.length} current cards, ${checks} existing-slab prepaid/COD quote cases unchanged`);
  const admin=(await db.execute(sql`SELECT id FROM users WHERE role='superadmin' AND is_active=true LIMIT 1`)).rows[0];
  const seller=(await db.execute(sql`SELECT id FROM users WHERE role='user' AND is_active=true ORDER BY created_at LIMIT 1`)).rows[0];
  assert.ok(admin&&seller);
  for(const [origin,path,userId,role] of [
    [process.env.ADMIN_URL!,"/api/admin/b2c-pricing?limit=5",admin.id,UserRole.SUPERADMIN],
    [process.env.CLIENT_URL!,"/api/rates/rate-card",seller.id,UserRole.USER],
  ] as const) {
    const response=await fetch(origin+path,{headers:{Authorization:`Bearer ${signAccessToken(String(userId),role)}`}});
    assert.equal(response.status,200);const body=await response.json() as any;assert.ok(Array.isArray(body.pricing));
    for(const card of body.pricing) {
      assert.equal(typeof card.otherCharges,"number","Rate-card API must return numeric Other Charges");
      assert.ok(Number.isFinite(card.otherCharges)&&card.otherCharges>=0);
    }
    console.log(`PASS: authenticated ${path.split('?')[0]} HTTP 200`);
  }
}finally{await disconnectDB();}
