import assert from "node:assert/strict";
import test from "node:test";
import { isPublicWebhookAddress, validateWebhookEndpoint, type WebhookDnsResolver } from "../utils/webhookEndpoint.js";

const resolveTo = (...addresses: string[]): WebhookDnsResolver => async () =>
  addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

test("webhook address policy blocks private, loopback, link-local, mapped and documentation ranges", () => {
  for (const address of [
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254",
    "100.64.0.1", "198.18.0.1", "203.0.113.5", "::1", "fd00::1", "fe80::1",
    "::ffff:127.0.0.1", "2001:db8::1",
  ]) assert.equal(isPublicWebhookAddress(address), false, address);
  assert.equal(isPublicWebhookAddress("8.8.8.8"), true);
  assert.equal(isPublicWebhookAddress("2606:4700:4700::1111"), true);
});

test("webhook URL validation requires HTTPS, removes fragments, and accepts public DNS", async () => {
  const resolver = resolveTo("93.184.216.34");
  assert.equal(await validateWebhookEndpoint("http://hooks.example.com/x", resolver), null);
  assert.equal(await validateWebhookEndpoint("https://user:pass@hooks.example.com/x", resolver), null);
  assert.equal(await validateWebhookEndpoint("https://hooks.example.com/x#ignored", resolver), "https://hooks.example.com/x");
});

test("webhook URL validation rejects a hostname if any DNS answer is private", async () => {
  assert.equal(
    await validateWebhookEndpoint("https://hooks.example.com/x", resolveTo("93.184.216.34", "10.0.0.7")),
    null,
  );
  assert.equal(await validateWebhookEndpoint("https://localhost/x", resolveTo("8.8.8.8")), null);
});
