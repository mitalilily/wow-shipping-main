import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { platformSettings, serviceProviders } from "../db/schema.js";
import { openInternational, sealInternational } from "./international.js";
import { SkynetClient, type SkynetCredentials } from "./skynet.js";
import { AppError } from "../utils/AppError.js";
const KEY = "courier.skynet.account.v1";
export type SkynetAccount = SkynetCredentials & { enabled: boolean; originCode?: string };
export async function skynetConfig(): Promise<SkynetAccount | null> {
  const row = await db.query.platformSettings.findFirst({
    where: eq(platformSettings.key, KEY),
  });
  return row
    ? JSON.parse(openInternational((row.value as any).encrypted, KEY))
    : null;
}
export function validateSkynetAccount(
  input: any,
  previous: SkynetAccount | null,
): SkynetAccount {
  if (!input || typeof input !== "object")
    throw new AppError(400, "Enter SkyNet credentials");
  const email = typeof input.email === "string" ? input.email.trim() : "";
  const customerCode =
    typeof input.customerCode === "string" ? input.customerCode.trim() : "";
  const password =
    input.password === "" || input.password === undefined
      ? previous && email === previous.email
        ? previous.password
        : ""
      : input.password;
  if (
    typeof password !== "string" ||
    password.length > 500 ||
    email.length > 254 ||
    typeof input.enabled !== "boolean"
  )
    throw new AppError(400, "Invalid SkyNet credentials");
  const originCode = input.originCode === undefined ? previous?.originCode || "" : String(input.originCode).trim().toUpperCase();
  if (originCode && !/^[A-Z0-9_-]{2,20}$/.test(originCode))
    throw new AppError(400, "Enter the carrier-confirmed dispatch origin code");
  const account = { email, password, customerCode, enabled: input.enabled, originCode };
  new SkynetClient(account);
  return account;
}
export async function saveSkynetAccount(input: any) {
  const account = validateSkynetAccount(input, await skynetConfig());
  const value = { encrypted: sealInternational(JSON.stringify(account), KEY) };
  await db
    .insert(platformSettings)
    .values({ key: KEY, value })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: { value, updatedAt: new Date() },
    });
  await db
    .update(serviceProviders)
    .set({ isActive: account.enabled, updatedAt: new Date() })
    .where(eq(serviceProviders.slug, "skynet"));
}
export async function skynetAccount() {
  const account = await skynetConfig();
  if (!account?.enabled)
    throw new AppError(
      503,
      "An administrator must configure and enable the SkyNet account first",
    );
  return { account, client: new SkynetClient(account) };
}
export async function skynetConfigured() {
  return !!(await skynetConfig())?.enabled;
}
