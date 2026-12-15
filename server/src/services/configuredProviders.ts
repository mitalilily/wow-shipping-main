import { db } from "../config/db.js";
import { serviceProviders } from "../db/schema.js";
import { m5cAccounts } from "./m5cAccounts.js";
import { skynetConfig } from "./skynetAccount.js";
import { shipmozoConfig } from "./shipmozoAccount.js";

type Account = { id: string; slug: string; name: string; credentials: unknown };
export function providerCredentialStatus(
  account: Account,
  special: { m5c: any; skynet: any; shipmozo: any },
): { saved: boolean; accountCode?: string } {
  if (account.slug === "shipmozo")
    return {
      saved:
        !!special.shipmozo?.publicKey &&
        !!special.shipmozo?.privateKey &&
        special.shipmozo.accountId === account.id,
    };
  if (account.slug === "skynet")
    return {
      saved:
        !!special.skynet?.email &&
        !!special.skynet?.password &&
        !!special.skynet?.customerCode,
    };
  if (account.slug === "m5c") {
    const config = special.m5c?.accounts?.find(
      (a: any) =>
        account.name === `M5C ${a.accountCode}` ||
        account.name === a.accountCode,
    );
    return {
      saved: !!config?.username && !!config?.password && !!config?.accessKey,
      accountCode: config?.accountCode as string | undefined,
    };
  }
  const credentials = account.credentials as any;
  const present = (block: any) => {
    const values = block?.values || {};
    const required = (block?.fields || []).filter((f: any) => f.required);
    return (
      Object.values(values).some((v) => typeof v === "string" && v.trim()) &&
      required.every(
        (f: any) => typeof values[f.key] === "string" && values[f.key].trim(),
      )
    );
  };
  return {
    saved:
      present(credentials?.b2c) ||
      (!credentials?.b2b?.sameAsB2c && present(credentials?.b2b)),
  };
}
export async function configuredProviderAccounts() {
  const [accounts, m5c, skynet, shipmozo] = await Promise.all([
    db.select().from(serviceProviders),
    m5cAccounts(),
    skynetConfig(),
    shipmozoConfig(),
  ]);
  return accounts.map((account) => ({
    ...account,
    ...providerCredentialStatus(account, { m5c, skynet, shipmozo }),
  }));
}
