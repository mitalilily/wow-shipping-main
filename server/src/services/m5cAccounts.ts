import { and, eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { platformSettings, serviceProviders } from "../db/schema.js";
import { openInternational, sealInternational } from "./international.js";
import { M5cClient, type M5cCredentials } from "./m5c.js";
import { AppError } from "../utils/AppError.js";
const KEY = "courier.m5c.accounts.v1";
export type M5cAccount = M5cCredentials & { enabled: boolean };
export async function m5cAccounts(): Promise<{
  accounts: M5cAccount[];
  defaultAccount: string;
}> {
  const row = await db.query.platformSettings.findFirst({
    where: eq(platformSettings.key, KEY),
  });
  return row
    ? JSON.parse(openInternational((row.value as any).encrypted, KEY))
    : { accounts: [], defaultAccount: "" };
}
export async function saveM5cAccount(input: any) {
  const config = await m5cAccounts();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(input.accountCode || ""))
    throw new AppError(400, "Enter a valid account code");
  const previous = config.accounts.find(
    (a) => a.accountCode === input.accountCode,
  );
  const account: M5cAccount = {
    accountCode: input.accountCode,
    username: input.username,
    password: input.password || previous?.password,
    accessKey: input.accessKey || previous?.accessKey,
    enabled: input.enabled === true,
  };
  for (const key of ["username", "password", "accessKey"] as const)
    if (
      typeof account[key] !== "string" ||
      !account[key].trim() ||
      account[key].length > 500
    )
      throw new AppError(400, `M5C ${key} is required`);
  config.accounts = config.accounts.filter(
    (a) => a.accountCode !== account.accountCode,
  );
  config.accounts.push(account);
  if (input.makeDefault === true) config.defaultAccount = account.accountCode;
  const value = { encrypted: sealInternational(JSON.stringify(config), KEY) };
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
    .where(
      and(
        eq(serviceProviders.slug, "m5c"),
        eq(serviceProviders.name, `M5C ${account.accountCode}`),
      ),
    );
}
export async function m5cAccount(code?: string) {
  const config = await m5cAccounts();
  const account = config.accounts.find(
    (a) => a.accountCode === (code || config.defaultAccount),
  );
  if (!account || !account.enabled)
    throw new AppError(
      503,
      "An administrator must configure and enable the M5C account first",
    );
  return { account, client: new M5cClient(account) };
}
export async function m5cConfigured() {
  try {
    return (await m5cAccounts()).accounts.some(a=>a.enabled);
  } catch {
    return false;
  }
}
