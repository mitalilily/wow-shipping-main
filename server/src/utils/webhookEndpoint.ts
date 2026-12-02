import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

type ResolvedAddress = { address: string; family: number };
export type WebhookDnsResolver = (hostname: string) => Promise<ResolvedAddress[]>;
export type ResolvedWebhookEndpoint = { url: string; addresses: ResolvedAddress[] };

function isPublicIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) return false;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

function isPublicIpv6(address: string): boolean {
  const value = address.toLowerCase().split("%")[0];
  if (value === "::" || value === "::1") return false;
  if (/^f[cd]/.test(value) || /^fe[89ab]/.test(value) || value.startsWith("ff")) return false;
  if (value.startsWith("2001:db8:")) return false;
  const mapped = value.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  return mapped ? isPublicIpv4(mapped) : true;
}

export function isPublicWebhookAddress(address: string): boolean {
  const value = address.replace(/^\[|\]$/g, "");
  const family = isIP(value);
  return family === 4 ? isPublicIpv4(value) : family === 6 ? isPublicIpv6(value) : false;
}

const defaultResolver: WebhookDnsResolver = async (hostname) =>
  dnsLookup(hostname, { all: true, verbatim: true });

/**
 * Validate and normalize a seller-controlled callback URL. DNS is resolved on
 * every validation so hostnames that point at loopback/private infrastructure
 * cannot be used as an SSRF tunnel into the API host.
 */
export async function resolveWebhookEndpoint(
  input: unknown,
  resolver: WebhookDnsResolver = defaultResolver,
): Promise<ResolvedWebhookEndpoint | null> {
  if (typeof input !== "string" || input.length > 2_048) return null;
  try {
    const url = new URL(input.trim());
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname) return null;
    url.hash = "";
    const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const literalFamily = isIP(hostname);
    let addresses: ResolvedAddress[];
    if (literalFamily) {
      if (!isPublicWebhookAddress(hostname)) return null;
      addresses = [{ address: hostname, family: literalFamily }];
    } else {
      if (hostname === "localhost" || hostname.endsWith(".localhost")) return null;
      addresses = await resolver(hostname);
      if (!addresses.length || addresses.some(({ address }) => !isPublicWebhookAddress(address))) return null;
    }
    return { url: url.toString(), addresses };
  } catch {
    return null;
  }
}

export async function validateWebhookEndpoint(
  input: unknown,
  resolver: WebhookDnsResolver = defaultResolver,
): Promise<string | null> {
  return (await resolveWebhookEndpoint(input, resolver))?.url ?? null;
}
