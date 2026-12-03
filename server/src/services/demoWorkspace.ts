import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import { rows, sealInternational } from "./international.js";
import type { pickupAddresses } from "../db/schema.js";

export type DemoWorkspace = ReturnType<typeof freshDemoWorkspace>;
const cities = [
  "Mumbai",
  "Bengaluru",
  "New Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
];
export function freshDemoWorkspace() {
  const now = Date.now();
  const orders = Array.from({ length: 36 }, (_, i) => ({
    id: randomUUID(),
    orderId: `WOW-DEMO-${1048 - i}`,
    name: ["Alex Demo", "Sam Sample", "Taylor Demo", "Jordan Sample"][i % 4],
    email: "customer@example.invalid",
    phone: "9999999999",
    address: "24 Sample Avenue",
    landmark: "",
    billingSame: true,
    billingName: "Alex Demo",
    billingAddress: "24 Sample Avenue",
    reference: "",
    pickupId: "",
    pickup: undefined as typeof pickupAddresses.$inferSelect | undefined,
    city: cities[i % 6],
    pincode: ["400001", "560001", "110001", "500001", "411001", "600001"][
      i % 6
    ],
    product: [
      "Cotton T-shirt",
      "Travel backpack",
      "Desk organiser",
      "Ceramic mug",
    ][i % 4],
    sku: `WOW-SKU-${101 + (i % 4)}`,
    quantity: 1 + (i % 3),
    amount: 699 + i * 75,
    weight: 0.5 + (i % 4) * 0.25,
    length: 20,
    breadth: 15,
    height: 10,
    paymentMode: i % 3 === 0 ? "COD" : "Prepaid",
    courier: ["Delhivery", "DTDC", "Blue Dart"][i % 3],
    status: [
      "delivered",
      "in_transit",
      "delivered",
      "out_for_delivery",
      "ndr",
      "ready",
      "draft",
      "picked_up",
      "delivered",
    ][i % 9],
    awb: `DEMO-DOM-${String(830100 + i)}`,
    createdAt: new Date(
      now - (i % 14) * 86400000 - i * 60000 - 21600000,
    ).toISOString(),
    history: [
      {
        title: "Order created",
        at: new Date(
          now - (i % 14) * 86400000 - i * 60000 - 21600000,
        ).toISOString(),
      },
    ],
  }));
  for (const order of orders) {
    if (["draft", "ready"].includes(order.status)) {
      order.awb = "";
      continue;
    }
    const stages = ["picked_up", "in_transit", "out_for_delivery", "delivered"];
    const end = order.status === "ndr" ? 2 : stages.indexOf(order.status);
    for (let i = 0; i <= end; i++)
      order.history.push({
        title: stages[i].replace(/_/g, " "),
        at: new Date(
          Date.parse(order.createdAt) + (i + 1) * 60000,
        ).toISOString(),
      });
    if (order.status === "ndr")
      order.history.push({
        title: "Delivery attempt unsuccessful — customer unavailable",
        at: new Date(Date.parse(order.createdAt) + 300000).toISOString(),
      });
  }
  return {
    version: 1,
    orders,
    balance: 25000,
    transactions: [
      {
        id: randomUUID(),
        description: "Opening sample credits",
        amount: 25000,
        type: "credit",
        createdAt: new Date(now - 86400000 * 12).toISOString(),
      },
    ],
    profile: {
      businessName: "WOW Demo Studio",
      brandName: "WOW Demo Studio",
      name: "Client Demo",
      firstName: "Client",
      lastName: "Demo",
      email: "demo@wowshipping.example",
      phone: "9999999999",
      contactNumber: "9999999999",
      supportEmail: "hello@example.invalid",
      address: "Sample Business Park, Sector 18",
      city: "New Delhi",
      state: "Delhi",
      pincode: "110001",
      website: "https://example.invalid",
      gstin: "DEMO-REGISTRATION",
      businessType: "Company",
    },
    bank: {
      id: randomUUID(),
      bankName: "Sample Bank",
      accountHolderName: "WOW Demo Studio",
      beneficiary: "WOW Demo Studio",
      accountNumber: "000000000000",
      ifsc: "DEMO0000000",
      isPrimary: true,
      status: "approved",
      accountType: "Current",
    },
    settings: {} as Record<string, any>,
    preferences: {
      format: "4x6",
      showLogo: true,
      showPrice: true,
      showPhone: true,
      showSku: true,
      showShipperPhone: false,
      showShipperAddress: true,
      hideProduct: false,
      hideSku: false,
      hideConsigneePhone: false,
      showSupport: true,
      invoice: {},
    },
    tickets: [
      {
        id: randomUUID(),
        subject: "Sample pickup reschedule request",
        category: "Pickup",
        status: "open",
        priority: "medium",
        createdAt: new Date(now - 86400000).toISOString(),
        messages: [
          {
            role: "seller",
            text: "Could you help me preview how a pickup reschedule is handled?",
            at: new Date(now - 86400000).toISOString(),
          },
          {
            role: "support",
            text: "Welcome to the demo. Add a reply or resolve this ticket to try the workflow.",
            at: new Date(now - 86300000).toISOString(),
          },
        ],
      },
    ],
    discrepancies: [
      {
        id: randomUUID(),
        awb: "DEMO-DOM-830104",
        product: "Desk organiser",
        declaredWeight: 0.5,
        chargedWeight: 0.85,
        difference: 42,
        status: "open",
        reason: "Carrier measured volumetric weight",
        createdAt: new Date(now - 86400000).toISOString(),
      },
    ],
    freezes: [
      {
        id: randomUUID(),
        sku: "WOW-SKU-101",
        product: "Cotton T-shirt",
        weight: 0.5,
        status: "approved",
        createdAt: new Date(now - 86400000 * 3).toISOString(),
      },
    ],
    invoices: [
      {
        id: randomUUID(),
        number: "WOW-DEMO-INV-001",
        amount: 2340,
        status: "paid",
        date: new Date(now - 86400000 * 7).toISOString(),
      },
      {
        id: randomUUID(),
        number: "WOW-DEMO-INV-002",
        amount: 1680,
        status: "unpaid",
        date: new Date(now).toISOString(),
      },
    ],
    remittances: [
      {
        id: randomUUID(),
        number: "WOW-DEMO-COD-001",
        amount: 8460,
        status: "remitted",
        date: new Date(now - 86400000 * 2).toISOString(),
      },
      {
        id: randomUUID(),
        number: "WOW-DEMO-COD-002",
        amount: 4230,
        status: "pending",
        date: new Date(now + 86400000 * 2).toISOString(),
      },
    ],
    notifications: [
      {
        id: randomUUID(),
        title: "Your demo workspace is ready",
        body: "Try orders, tracking, sample credits, reports and support. Every change stays in the demo.",
        isRead: false,
        createdAt: new Date(now).toISOString(),
      },
    ],
    integrations: [
      {
        id: randomUUID(),
        platform: "shopify",
        name: "Demo Store",
        status: "active",
        lastSyncAt: new Date(now - 3600000).toISOString(),
      },
    ],
  };
}
export async function getDemoWorkspace(userId: string): Promise<DemoWorkspace> {
  const [row] = await rows(
    sql`SELECT data FROM wowshipping_demo_workspaces WHERE user_id=${userId}::uuid`,
  );
  if (row) return row.data;
  const data = freshDemoWorkspace();
  await db.execute(
    sql`INSERT INTO wowshipping_demo_workspaces(user_id,data) VALUES(${userId}::uuid,${JSON.stringify(data)}::jsonb) ON CONFLICT(user_id) DO NOTHING`,
  );
  return (
    await rows(
      sql`SELECT data FROM wowshipping_demo_workspaces WHERE user_id=${userId}::uuid`,
    )
  )[0].data;
}
export async function mutateDemoWorkspace(
  userId: string,
  change: (data: DemoWorkspace) => unknown,
) {
  return db.transaction(async (tx) => {
    const row = (
      (await tx.execute(
        sql`SELECT data FROM wowshipping_demo_workspaces WHERE user_id=${userId}::uuid FOR UPDATE`,
      )) as any
    ).rows[0];
    if (!row) throw new AppError(404, "Open the demo workspace first");
    const data = row.data as DemoWorkspace;
    const result = change(data);
    if (Buffer.byteLength(JSON.stringify(data)) > 1024 * 1024)
      throw new AppError(
        400,
        "Demo workspace is full. Reset the sample data to continue.",
      );
    await tx.execute(
      sql`UPDATE wowshipping_demo_workspaces SET data=${JSON.stringify(data)}::jsonb,updated_at=now() WHERE user_id=${userId}::uuid`,
    );
    return result;
  });
}
export async function seedDemoWorkspace(userId: string) {
  await getDemoWorkspace(userId);
  const [existing] = await rows(
    sql`SELECT id FROM wowshipping_international_orders WHERE user_id=${userId}::uuid LIMIT 1`,
  );
  if (existing) return;
  const [pickup] = await rows(
    sql`SELECT id FROM pickup_addresses WHERE user_id=${userId}::uuid LIMIT 1`,
  );
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`wowshipping-demo-seed:${userId}`},0))`,
    );
    const found = (
      (await tx.execute(
        sql`SELECT id FROM wowshipping_international_orders WHERE user_id=${userId}::uuid LIMIT 1`,
      )) as any
    ).rows.length;
    if (found) return;
    for (let i = 0; i < 8; i++) {
      const id = randomUUID(),
        carrier = ["aramex", "dhl", "fedex"][i % 3],
        status = [
          "ready",
          "booked",
          "in_transit",
          "delivered",
          "draft",
          "customs",
          "out_for_delivery",
          "ready",
        ][i];
      const data = {
        carrier,
        pickupAddressId: pickup.id,
        country: ["US", "GB", "AE"][i % 3],
        postalCode: ["10001", "SW1A 1AA", "00000"][i % 3],
        state: ["NY", "London", "Dubai"][i % 3],
        city: ["New York", "London", "Dubai"][i % 3],
        address1: "123 Sample Street",
        phone: "+12025550147",
        name: ["Alex Demo", "Sam Sample", "Taylor Demo"][i % 3],
        email: "customer@example.invalid",
        company: "Demo Retail",
        orderId: `DEMO-INT-${2001 + i}`,
        invoiceNumber: `DEMO-EXPORT-${2001 + i}`,
        orderDate: new Date().toISOString().slice(0, 10),
        weight: 0.5,
        length: 20,
        breadth: 15,
        height: 10,
        products: [
          {
            name: "Cotton T-shirt",
            sku: "WOW-SKU-101",
            hsn: "610910",
            description: "Cotton knitted shirt",
            price: 25,
            quantity: 2,
          },
        ],
        preferences: {
          purpose: "Commercial",
          currency: "USD",
          igst: "A",
          incoterm: "CIF",
          commodity3c: false,
          meis: false,
        },
        billingSame: true,
      };
      const booked = !["ready", "draft"].includes(status),
        awb = booked
          ? `DEMO-${carrier.toUpperCase()}-${id.slice(0, 8).toUpperCase()}`
          : null;
      await tx.execute(
        sql`INSERT INTO wowshipping_international_orders(id,user_id,reference,carrier,status,awb,encrypted_data,demo_booking,created_at) VALUES(${id}::uuid,${userId}::uuid,${`WOWI-DEMO-${id.toUpperCase()}`},${carrier},${status},${awb},${sealInternational(JSON.stringify(data), `${userId}:order:${id}`)},${booked ? JSON.stringify({ mode: "demo", awb, charged: 0, bookedAt: new Date().toISOString(), quote: { price: 1190, currency: "INR", mode: "demo" } }) : null}::jsonb,now()-(${i}::int * interval '1 day'))`,
      );
      if (booked) {
        const stages = [
          "booked",
          "picked_up",
          "in_transit",
          "customs",
          "out_for_delivery",
          "delivered",
        ];
        for (let n = 0; n <= stages.indexOf(status); n++)
          await tx.execute(
            sql`INSERT INTO wowshipping_international_tracking(order_id,user_id,stage,status,title,description,occurred_at) VALUES(${id}::uuid,${userId}::uuid,${n},${stages[n]},${["Shipment booked", "Picked up", "In transit", "Customs clearance", "Out for delivery", "Delivered"][n]},'Sample courier event for demonstration only',now()-(${6 - n}::int * interval '1 hour'))`,
          );
      }
    }
    for (const [section, data] of Object.entries({
      preferences: {
        purpose: "Commercial",
        currency: "USD",
        igst: "A",
        incoterm: "CIF",
        commodity3c: false,
        meis: false,
      },
      taxes: {
        eori: "DEMO-EORI",
        ioss: "DEMO-IOSS",
        taxId: "DEMO-TAX",
        voec: "DEMO-VOEC",
      },
      bank: {
        accountNumber: "000000000000",
        accountType: "Current",
        beneficiary: "WOW Demo Studio",
        ifsc: "DEMO0000000",
        bankName: "Sample Bank",
        branchName: "Demo Branch",
      },
    }))
      await tx.execute(
        sql`INSERT INTO wowshipping_international_profiles(user_id,section,encrypted_data,status) VALUES(${userId}::uuid,${section},${sealInternational(JSON.stringify(data), `${userId}:${section}`)},${section === "bank" ? "approved" : "draft"}) ON CONFLICT DO NOTHING`,
      );
  });
}
export function demoHome(data: DemoWorkspace, query: any = {}) {
  const orders = filteredOrders(data, query),
    count = (s: string) => orders.filter((o) => o.status === s).length;
  return {
    quickStats: {
      ordersInPeriod: orders.length,
      ordersToday: orders.length,
      inTransit: count("in_transit") + count("picked_up"),
      ndrPending: count("ndr"),
      rtoPending: 0,
    },
    wallet: { balance: data.balance },
    codPending: { amount: 4230, count: 4 },
    statusDistribution: [...new Set(orders.map((o) => o.status))].map(
      (status) => ({ status, count: count(status) }),
    ),
    recentOrders: orders.slice(0, 5).map((o) => ({
      id: o.id,
      orderId: o.orderId,
      awb: o.awb,
      status: o.status,
      courierName: o.courier,
      city: o.city,
      contactName: o.name,
      createdAt: o.createdAt,
    })),
  };
}
export function filteredOrders(data: DemoWorkspace, query: any = {}) {
  let start = query.from
    ? Date.parse(query.from)
    : query.days
      ? Date.now() - Number(query.days) * 86400000
      : 0;
  const end = query.to ? Date.parse(query.to) + 86400000 : Infinity;
  if (!Number.isFinite(start)) start = 0;
  return data.orders.filter(
    (o) => Date.parse(o.createdAt) >= start && Date.parse(o.createdAt) <= end,
  );
}
export function demoDashboard(data: DemoWorkspace, query: any = {}) {
  const orders = filteredOrders(data, query),
    delivered = orders.filter((o) => o.status === "delivered").length,
    n = orders.length;
  const trend = (current: number) => ({ current, previous: current * 0.82 });
  const bucket = (payment: string) => {
    const list = orders.filter((o) => o.paymentMode === payment);
    return {
      orders: list.length,
      delivered: list.filter((o) => o.status === "delivered").length,
      totalAmount: list.reduce((sum, o) => sum + o.amount, 0),
      codAmount:
        payment === "COD" ? list.reduce((sum, o) => sum + o.amount, 0) : 0,
    };
  };
  return {
    kpis: {
      deliveryRate: trend(n ? (delivered / n) * 100 : 0),
      avgDeliveryDays: trend(n ? 3.2 : 0),
      rtoRate: trend(0),
      totalOrders: trend(n),
      totalCost: n * 85,
    },
    pipeline: {
      created: orders.filter((o) => o.status === "draft").length,
      processing: orders.filter((o) =>
        ["ready", "picked_up"].includes(o.status),
      ).length,
      inTransit: orders.filter((o) => o.status === "in_transit").length,
      outForDelivery: orders.filter((o) => o.status === "out_for_delivery")
        .length,
      ndr: orders.filter((o) => o.status === "ndr").length,
      rto: 0,
    },
    trends: Array.from({ length: 14 }, (_, i) => {
      const date = new Date(Date.now() - (13 - i) * 86400000)
          .toISOString()
          .slice(0, 10),
        day = orders.filter((o) => o.createdAt.slice(0, 10) === date);
      return {
        date,
        orders: day.length,
        delivered: day.filter((o) => o.status === "delivered").length,
        rto: 0,
      };
    }),
    courierScorecard: ["Delhivery", "DTDC", "Blue Dart"].map((courier) => {
      const list = orders.filter((o) => o.courier === courier),
        d = list.filter((o) => o.status === "delivered").length;
      return {
        courier,
        totalOrders: list.length,
        delivered: d,
        successRate: list.length ? (d / list.length) * 100 : 0,
        rtoRate: 0,
        avgDeliveryDays: 3.2,
        avgCost: 85,
      };
    }),
    zonePerformance: [
      {
        zone: "A",
        zoneName: "Local",
        totalOrders: n,
        successRate: n ? (delivered / n) * 100 : 0,
        rtoRate: 0,
        avgCost: 85,
        avgDeliveryDays: 3.2,
      },
    ],
    paymentSplit: { prepaid: bucket("Prepaid"), cod: bucket("COD") },
    codPending: { amount: 4230, count: 4 },
    topCities: cities.map((city) => ({
      city,
      orders: orders.filter((o) => o.city === city).length,
      deliveryRate: 75,
    })),
  };
}
