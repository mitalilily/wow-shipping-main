// Local browser QA only. Uses an ephemeral Postgres engine and no provider accounts.
import express from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../db/schema.js";
import { ensureOperationsSchema } from "../services/operationsSchema.js";
import * as ops from "../services/operations.js";
import {
  readOperationalSetting,
  saveOperationalSetting,
} from "../services/operationalSettings.js";
import {
  whatsAppSettings,
  saveWhatsAppSettings,
  WHATSAPP_EVENTS,
} from "../services/whatsapp.js";
import { courierStatusMap } from "../config/courierStatusMap.js";
import { INTERNAL_STATUSES } from "../services/operationalSettings.js";
import { businessReportDefinitions } from "../services/businessReports.js";
import { orderSummaryReportDefinition } from "../services/reports.service.js";
import { portalDashboard } from '../services/portalDashboard.js';
import { businessReportRows } from '../services/businessReports.js';
import { serializeOrder } from '../utils/orderSerializer.js';
import { sql, eq } from 'drizzle-orm';
import { warehouseInput } from '../services/operationsValidation.js';
if (process.env.OPERATIONS_UI_QA !== "1")
  throw new Error("Run with OPERATIONS_UI_QA=1");
process.env.STORE_CREDENTIALS_KEY ??= "1".repeat(64);
const receipt = {
  buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV2sAAAAASUVORK5CYII=", "base64"),
  mimetype: "image/png",
} as Express.Multer.File;
const pg = new PGlite(),
  database = drizzle(pg, { schema }) as any;
const { generateDrizzleJson, generateMigration } = createRequire(
  import.meta.url,
)("drizzle-kit/api") as typeof import("drizzle-kit/api");
for (const statement of await generateMigration(
  generateDrizzleJson({}),
  generateDrizzleJson(schema),
))
  await pg.exec(statement);
await ensureOperationsSchema(database);
const admin = randomUUID(),
  seller = randomUUID();
const owner = {
  id: seller,
  name: "QA Sample Seller",
  businessName: "WOW Sample Store",
  email: "seller@example.invalid",
  role: "user",
  sellerCode: "WOW-QA-001",
  isActive: true,
  onboardingComplete: true,
  isVerified: true,
};
const user = {
  id: admin,
  name: "QA Admin",
  email: "admin@example.invalid",
  role: "superadmin",
  permissions: [],
  assignedSellerIds: [],
  isVerified: true,
  onboardingComplete: true,
};
await database.insert(schema.users).values([user, owner]);
await database
  .insert(schema.wallets)
  .values({ userId: seller, balance: "100" });
const scope = { actorId: admin, sellerIds: null };
await ops.saveRecipient(
  scope,
  seller,
  {
    firstName: "Sample",
    lastName: "Recipient",
    phone: "9999999999",
    email: "recipient@example.invalid",
    addresses: [
      {
        addressLine1: "24 Sample Road",
        city: "New Delhi",
        state: "Delhi",
        pincode: "110001",
        country: "India",
      },
    ],
  },
  undefined,
  database,
);
await ops.submitEnquiry(
  {
    name: "Sample Enquiry",
    email: "qa@example.invalid",
    subject: "Account setup",
    message: "This sample enquiry is for local UI verification.",
  },
  database,
);
await ops.submitRecharge(
  scope,
  seller,
  { amount: 250, reference: "QA-ONLY-NO-BANK-TRANSFER", paymentMethod: "bank" },
  receipt,
  database,
  1,
);
const courierId=randomUUID(),warehouseId=randomUUID();
await database.insert(schema.couriers).values({id:courierId,name:'QA Courier',serviceProvider:'manual'});
await database.insert(schema.pickupAddresses).values({id:warehouseId,userId:seller,nickname:'Sample Warehouse',contactName:'QA Contact',phone:'9999999999',email:'qa@example.invalid',addressLine1:'24 Sample Road',city:'New Delhi',state:'Delhi',pincode:'110001',country:'India',isActive:true});
await database.execute(sql`INSERT INTO wowshipping_warehouse_profiles(warehouse_id,company_name) VALUES(${warehouseId},'WOW Sample Store')`);
for(const [i,status] of ['ready_to_ship','ready_to_ship','booked','booked','in_transit','out_for_delivery','delivered','ndr','rto_delivered'].entries()){
  await database.insert(schema.orders).values({userId:seller,courierId:status==='ready_to_ship'?null:courierId,pickupAddressId:warehouseId,orderId:`QA-ORDER-${i+1}`,status,awb:status==='ready_to_ship'?null:`QA-ONLY-AWB-${i+1}`,orderType:'b2c',paymentMode:i%2?'cod':'prepaid',weight:500,declaredValue:'1250',codAmount:i%2?'1250':'0',deliveryAddress:{contactName:'Sample Customer',phone:'9999999998',addressLine1:'18 Sample Street',city:'Mumbai',state:'Maharashtra',pincode:'400001',country:'India'},items:[{name:'Sample Product',quantity:1,unitPrice:1250}],dimensions:{length:25,breadth:5,height:19},rateSnapshot:status==='ready_to_ship'?null:{totalCharge:65},metadata:{}});
}
const app = express();
app.use(express.json());
app.get('/api/admin/portal/dashboard',async(req,res)=>res.json({...await portalDashboard(scope,req.query,database),financialsVisible:true}));
app.get('/api/admin/portal/booking-options',(_req,res)=>res.json({staff:[],dimensions:[{weight:500,length:25,breadth:5,height:19,isActive:true}]}));
app.get('/api/admin/couriers',async(_req,res)=>res.json({couriers:await database.select().from(schema.couriers)}));
app.get('/api/admin/orders',async(req,res)=>{
  const rows=await database.select().from(schema.orders);
  const stage=(o:any)=>['draft','ready_to_ship'].includes(o.status)?'new':['created','processing','booked','pickup_initiated'].includes(o.status)?'pickup':['shipped','in_transit'].includes(o.status)?'transit':o.status==='out_for_delivery'?'out':o.status.startsWith('rto_')?'rto':o.status;
  const stageCounts:Record<string,number>={};for(const o of rows)stageCounts[stage(o)]=(stageCounts[stage(o)]??0)+1;
  const filtered=rows.filter((o:any)=>(!req.query.stage||req.query.stage==='all'||req.query.stage===stage(o))&&(!req.query.orderType||o.orderType===String(req.query.orderType).toLowerCase())&&(!req.query.search||o.orderId.includes(String(req.query.search))));
  const pickupAddress=await database.query.pickupAddresses.findFirst({where:eq(schema.pickupAddresses.id,warehouseId)});
  res.json({orders:filtered.slice((Number(req.query.page??1)-1)*Number(req.query.limit??25),Number(req.query.page??1)*Number(req.query.limit??25)).map((o:any)=>({...serializeOrder(o,'QA Courier',null,'admin'),user:owner,pickupAddress})),stageCounts,pagination:{page:Number(req.query.page??1),limit:Number(req.query.limit??25),total:filtered.length},stats:{total:filtered.length}});
});
app.get('/api/admin/orders/:id',async(req,res)=>{const o=await database.query.orders.findFirst({where:eq(schema.orders.id,req.params.id)});if(!o){res.status(404).json({error:'Order not found'});return;}res.json({order:{...serializeOrder(o,'QA Courier',null,'admin'),user:owner}});});
app.post('/api/admin/orders/drafts',async(req,res)=>{
  const results:Array<{success:boolean;id:string;orderId:string}>=[];for(const input of req.body.orders){const [o]=await database.insert(schema.orders).values({userId:input.userId,pickupAddressId:input.pickupAddressId,orderId:input.orderId,status:'ready_to_ship',orderType:input.orderType.toLowerCase(),paymentMode:input.paymentType,weight:input.weight,declaredValue:String(input.orderAmount??0),codAmount:String(input.codAmount??0),deliveryAddress:{contactName:input.buyerName,phone:input.buyerPhone,email:input.buyerEmail,addressLine1:input.address,city:input.city,state:input.state,pincode:input.pincode},items:input.products,dimensions:{length:input.length,breadth:input.breadth,height:input.height}}).returning();results.push({success:true,id:o.id,orderId:o.orderId});}res.json({results,successCount:results.length,failedCount:0});
});
app.get('/api/admin/operations/pickups/options',async(_req,res)=>{const warehouse=await database.select().from(schema.pickupAddresses);const orders=await database.select().from(schema.orders);res.json({warehouses:warehouse,orders:orders.filter((o:any)=>o.awb&&['booked','pickup_initiated'].includes(o.status)).map((o:any)=>({id:o.id,order_id:o.orderId,awb:o.awb,pickup_address_id:o.pickupAddressId,courier_id:o.courierId,courier_name:'QA Courier'}))});});
app.get('/api/admin/operations/:resource/:id',async(req,res)=>{const result=await ops.listOperations(ops.resourceName(req.params.resource),scope,{id:req.params.id},database);res.json({row:result.rows[0]});});
app.post(["/api/admin/auth/refresh", "/api/auth/refresh"], (_req, res) =>
  res.json({ accessToken: "local-qa-only" }),
);
app.get("/api/admin/auth/me", (_req, res) => res.json({ user }));
app.get("/api/auth/me", (_req, res) =>
  res.json({ user: { ...owner, teamRole: "owner", isDemo: false } }),
);
app.get("/api/admin/users", (_req, res) =>
  res.json({ users: [owner], pagination: { page: 1, limit: 500, total: 1 } }),
);
app.get("/api/admin/notifications/unread-count", (_req, res) =>
  res.json({ count: 0 }),
);
app.get("/api/admin/notifications", (_req, res) => res.json({ items: [] }));
app.get("/api/admin/operational-settings/:kind", async (req, res) =>
  res.json({
    value:
      req.params.kind === "whatsapp"
        ? await whatsAppSettings(database)
        : await readOperationalSetting(req.params.kind, database),
    effective: courierStatusMap,
    statuses: INTERNAL_STATUSES,
    events: WHATSAPP_EVENTS,
  }),
);
app.put("/api/admin/operational-settings/:kind", async (req, res) => {
  try {
    res.json({
      value:
        req.params.kind === "whatsapp"
          ? await saveWhatsAppSettings(req.body, admin, database)
          : await saveOperationalSetting(
              req.params.kind,
              req.body,
              admin,
              database,
            ),
    });
  } catch (e: any) {
    res.status(e.status ?? 500).json({ error: e.message });
  }
});
app.get("/api/admin/reports/fields", (_req, res) =>
  res.json({
    reports: [orderSummaryReportDefinition(), ...businessReportDefinitions()],
    fields: [],
  }),
);
app.get("/api/admin/reports/preview", async(req, res) => {const type=String(req.query.reportType);if(type==='orders'){res.json({count:0,rows:[]});return;}const rows=await businessReportRows(type,{from:req.query.from as string,to:req.query.to as string,search:req.query.search as string},database);res.json({count:rows.length,rows});});
app.get(
  ["/api/admin/operations/:resource", "/api/operations/:resource"],
  async (req, res) => {
    try {
      res.json(
        await ops.listOperations(
          ops.resourceName(req.params.resource),
          req.path.startsWith("/api/admin")
            ? scope
            : { actorId: seller, sellerIds: [seller] },
          req.query,
          database,
        ),
      );
    } catch (e: any) {
      res.status(e.status ?? 500).json({ error: e.message });
    }
  },
);
app.post("/api/admin/operations/:resource", multer({ limits: { fileSize: 5 * 1024 * 1024 } }).single("receipt"), async (req, res) => {
  try {
    const resource = req.params.resource;
    const row =
      resource === "recipients"
        ? await ops.saveRecipient(
            scope,
            req.body.userId,
            req.body,
            undefined,
            database,
          )
        : resource === "recharges"
          ? await ops.submitRecharge(
              scope,
              req.body.userId,
              req.body,
              req.file,
              database,
              1,
            )
          : resource==='warehouses' ? await (async()=>{const {companyName,isActive,...data}=warehouseInput(req.body);const [row]=await database.insert(schema.pickupAddresses).values({...data,userId:req.body.userId,isActive}).returning();await database.execute(sql`INSERT INTO wowshipping_warehouse_profiles(warehouse_id,company_name) VALUES(${row.id},${companyName})`);return row;})() : resource==='pickups' ? await ops.createPickup(scope,req.body.userId,req.body,database) : null;
    res.status(201).json({ row });
  } catch (e: any) {
    res.status(e.status ?? 500).json({ error: e.message });
  }
});
app.put("/api/admin/operations/:resource/:id", async (req, res) => {
  try {
    const resource = req.params.resource;
    const row =
      resource === "recipients"
        ? await ops.saveRecipient(
            scope,
            req.body.userId,
            req.body,
            req.params.id,
            database,
          )
        : resource === "recharges"
          ? await ops.reviewRecharge(scope, req.params.id, req.body, database)
          : await ops.reviewEnquiry(scope, req.params.id, req.body, database);
    res.json({ row });
  } catch (e: any) {
    res.status(e.status ?? 500).json({ error: e.message });
  }
});
app.get("/api/admin/users/:id/pickup-addresses", async(req, res) =>res.json({addresses:await database.select().from(schema.pickupAddresses).where(eq(schema.pickupAddresses.userId,req.params.id))}));
app.get("/api/package-defaults", async (_req, res) =>
  res.json(await readOperationalSetting("dimensions", database)),
);
app.listen(4312, "127.0.0.1", () =>
  process.stdout.write(
    "Isolated operations QA API listening on 127.0.0.1:4312\n",
  ),
);
