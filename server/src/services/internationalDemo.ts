import { createHash, randomBytes, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import type { Response } from "express";
import { eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { pickupAddresses, users, wallets } from "../db/schema.js";
import { AppError } from "../utils/AppError.js";
import { internationalWeight } from "./internationalValidation.js";
import { rows, sealInternational } from "./international.js";
import { seedDemoWorkspace } from "./demoWorkspace.js";

export const DEMO_COOKIE = "wowshipping_demo_session";
export const DEMO_PARTITIONED_COOKIE = "wowshipping_demo_partitioned";
export const demoEnabled = () => process.env.NODE_ENV !== "production" && process.env.DEMO_MODE_ENABLED === "true";
export function setDemoCookie(res: Response, session: string) {
  res.cookie(DEMO_COOKIE, session, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
    maxAge: 24 * 60 * 60 * 1000,
    path: "/api/demo",
  });
  if (process.env.NODE_ENV === "production")
    res.cookie(DEMO_PARTITIONED_COOKIE, session, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      partitioned: true,
      maxAge: 24 * 60 * 60 * 1000,
      path: "/api/demo",
    });
}
export async function createDemoSellerAccount(
  identifier: string,
  password: string,
) {
  if (!demoEnabled()) throw new AppError(404, "Not found");
  identifier = String(identifier || "")
    .trim()
    .toLowerCase();
  if (
    !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(identifier) ||
    identifier.length > 150 ||
    typeof password !== "string" ||
    password.length < 12 ||
    password.length > 72
  )
    throw new AppError(
      400,
      "Provide a valid demo email and a 12–72 character password",
    );
  const [existing] = await rows(
    sql`SELECT user_id FROM wowshipping_demo_credentials WHERE identifier=${identifier}`,
  );
  const [registered] = await rows(
    sql`SELECT id FROM users WHERE lower(email)=${identifier} LIMIT 1`,
  );
  if (registered)
    throw new AppError(
      409,
      "This email belongs to an existing account. Choose a separate demo login.",
    );
  const userId = existing?.user_id || (await newDemoSession()).userId;
  await db
    .update(users)
    .set({
      name: "Client Demo",
      firstName: "Client",
      lastName: "Demo",
      businessName: "WOW Demo Studio",
    })
    .where(eq(users.id, userId));
  const hash = await bcrypt.hash(password, 12);
  await db.execute(
    sql`INSERT INTO wowshipping_demo_credentials(identifier,user_id,password_hash) VALUES(${identifier},${userId}::uuid,${hash}) ON CONFLICT(identifier) DO UPDATE SET password_hash=excluded.password_hash`,
  );
  return { identifier, userId, mode: "demo" };
}
export async function loginDemoSeller(
  identifier: string,
  password: string,
  res: Response,
) {
  const [account] = await rows(
    sql`SELECT user_id,password_hash FROM wowshipping_demo_credentials WHERE identifier=${String(
      identifier || "",
    )
      .trim()
      .toLowerCase()}`,
  );
  if (!account) return null;
  if (!demoEnabled()) throw new AppError(403, "Demo access is disabled");
  if (
    typeof password !== "string" ||
    !(await bcrypt.compare(password, account.password_hash))
  )
    throw new AppError(401, "Invalid email or password");
  const session = randomBytes(32).toString("hex");
  await db.execute(
    sql`INSERT INTO wowshipping_demo_sessions(session_hash,user_id,expires_at) VALUES(${createHash("sha256").update(session).digest("hex")},${account.user_id}::uuid,now()+interval '24 hours')`,
  );
  setDemoCookie(res, session);
  return demoSessionResponse(account.user_id);
}
export const DEMO_STAGES = [
  {
    status: "booked",
    title: "Shipment booked",
    description: "Demo shipment created and label generated.",
  },
  {
    status: "picked_up",
    title: "Picked up",
    description: "Demo package collected from the pickup address.",
  },
  {
    status: "in_transit",
    title: "In transit",
    description: "Demo package is moving through the origin network.",
  },
  {
    status: "customs",
    title: "Customs clearance",
    description: "Demo export documents reviewed at the destination gateway.",
  },
  {
    status: "out_for_delivery",
    title: "Out for delivery",
    description: "Demo package is with the destination delivery team.",
  },
  {
    status: "delivered",
    title: "Delivered",
    description: "Demo delivery completed. No physical shipment was made.",
  },
] as const;

export function demoQuote(
  carrier: string,
  input: { weight: number; length: number; breadth: number; height: number },
) {
  const cards: Record<
    string,
    { base: number; step: number; days: string; service: string }
  > = {
    aramex: {
      base: 1190,
      step: 590,
      days: "6–8 working days",
      service: "Express International",
    },
    dhl: {
      base: 1790,
      step: 790,
      days: "3–5 working days",
      service: "Express Worldwide",
    },
    fedex: {
      base: 1590,
      step: 690,
      days: "4–6 working days",
      service: "International Priority",
    },
  };
  const card = cards[carrier];
  if (!card) throw new AppError(400, "Unknown demo courier");
  const w = internationalWeight(
    carrier,
    input.weight,
    input.length,
    input.breadth,
    input.height,
  );
  const billable = Math.max(0.5, Math.ceil((w.chargeable - 1e-9) / 0.5) * 0.5);
  return {
    carrier,
    service: card.service,
    currency: "INR",
    price:
      card.base + Math.max(0, Math.round((billable - 0.5) / 0.5)) * card.step,
    chargeableWeight: billable,
    volumetricWeight: w.volumetric,
    transitDays: card.days,
    source: "demo",
    mode: "demo",
    message:
      "Illustrative demo estimate. This is not a courier quote and no amount will be charged.",
  };
}

export async function findDemoSession(cookie?: string) {
  if (!demoEnabled() || !cookie || !/^[a-f0-9]{64}$/.test(cookie)) return null;
  const hash = createHash("sha256").update(cookie).digest("hex");
  const [row] = await rows(
    sql`SELECT user_id FROM wowshipping_demo_sessions WHERE session_hash=${hash} AND expires_at>now()`,
  );
  return row?.user_id as string | undefined;
}
export async function isDemoSeller(id: string) {
  const [row] = await rows(
    sql`SELECT user_id FROM wowshipping_demo_sessions WHERE user_id=${id}::uuid AND expires_at>now()`,
  );
  return !!row;
}
export async function newDemoSession() {
  if (!demoEnabled()) throw new AppError(404, "Demo access is disabled");
  const session = randomBytes(32).toString("hex");
  const userId = randomUUID();
  const pickupId = randomUUID();
  const encrypted = sealInternational(
    JSON.stringify({
      organisationType: "Company",
      companyName: "WOW Demo Exports",
    }),
    `${userId}:kyc`,
  );
  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      id: userId,
      email: `demo-${userId}@example.invalid`,
      name: "Demo Seller",
      firstName: "Demo",
      lastName: "Seller",
      businessName: "WOW Demo Exports",
      role: "user",
      teamRole: "owner",
      onboardingComplete: true,
      isVerified: false,
      sellerCode: `DEMO-${userId.slice(0, 8).toUpperCase()}`,
    });
    await tx.insert(wallets).values({ userId });
    await tx.insert(pickupAddresses).values({
      id: pickupId,
      userId,
      nickname: "Demo Warehouse",
      contactName: "Demo Dispatch Team",
      phone: "9999999999",
      email: "dispatch@example.invalid",
      role: "warehouse_manager",
      addressLine1: "Sample Warehouse, Demo Industrial Area",
      city: "New Delhi",
      state: "Delhi",
      country: "India",
      pincode: "110001",
      isPrimary: true,
      addressType: "pickup",
      isSameAsRto: true,
    });
    await tx.execute(
      sql`INSERT INTO wowshipping_demo_sessions(session_hash,user_id,expires_at) VALUES(${createHash("sha256").update(session).digest("hex")},${userId}::uuid,now()+interval '24 hours')`,
    );
    await tx.execute(
      sql`INSERT INTO wowshipping_international_profiles(user_id,section,encrypted_data,status) VALUES(${userId}::uuid,'kyc',${encrypted},'draft')`,
    );
  });
  await seedDemoWorkspace(userId);
  return { session, userId };
}
export async function demoSessionResponse(id: string) {
  if (!process.env.JWT_SECRET)
    throw new AppError(503, "Demo authentication is not configured");
  const user = await db.query.users.findFirst({ where: eq(users.id, id) });
  if (!user?.isActive) throw new AppError(403, "Demo session is inactive");
  await seedDemoWorkspace(id);
  const [credential] = await rows(
    sql`SELECT identifier FROM wowshipping_demo_credentials WHERE user_id=${id}::uuid LIMIT 1`,
  );
  return {
    mode: "demo",
    accessToken: jwt.sign(
      { userId: id, role: "user", demo: true },
      process.env.JWT_SECRET,
      { expiresIn: "30m" },
    ),
    user: {
      id,
      _id: id,
      email: credential?.identifier || user.email,
      name: user.name,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: null,
      role: "user",
      teamRole: "owner",
      parentUserId: null,
      permissions: [],
      sellerCode: user.sellerCode,
      isVerified: false,
      onboardingComplete: true,
      hasPassword: !!credential,
      isDemo: true,
    },
  };
}
