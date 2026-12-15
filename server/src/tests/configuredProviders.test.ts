import test from "node:test";
import assert from "node:assert/strict";
import { providerCredentialStatus } from "../services/configuredProviders.js";
const empty = { m5c: { accounts: [] }, skynet: null, shipmozo: null };
const account = (slug: string, credentials: any = null, name = slug) => ({
  id: "account-1",
  slug,
  name,
  credentials,
});
test("empty, placeholder and incomplete provider credentials stay hidden", () => {
  assert.equal(providerCredentialStatus(account("dtdc"), empty).saved, false);
  assert.equal(
    providerCredentialStatus(
      account("dtdc", {
        b2c: {
          fields: [
            { key: "apiKey", required: true },
            { key: "customerCode", required: true },
          ],
          values: { apiKey: "key" },
        },
      }),
      empty,
    ).saved,
    false,
  );
  assert.equal(
    providerCredentialStatus(
      account("shipmozo", { b2c: { values: { configured: "true" } } }),
      empty,
    ).saved,
    false,
  );
});
test("a complete B2C or independent B2B credential block remains visible", () => {
  assert.equal(
    providerCredentialStatus(
      account("dtdc", {
        b2c: {
          fields: [{ key: "apiKey", required: true }],
          values: { apiKey: "key" },
        },
      }),
      empty,
    ).saved,
    true,
  );
  assert.equal(
    providerCredentialStatus(
      account("dtdc", {
        b2b: {
          fields: [{ key: "apiKey", required: true }],
          values: { apiKey: "key" },
          sameAsB2c: false,
        },
      }),
      empty,
    ).saved,
    true,
  );
});
test("encrypted credentials are bound to the correct account; disabled configured accounts stay editable", () => {
  const status = {
    ...empty,
    shipmozo: {
      accountId: "account-1",
      publicKey: "public",
      privateKey: "private",
      enabled: false,
    },
  };
  assert.equal(
    providerCredentialStatus(account("shipmozo"), status).saved,
    true,
  );
  assert.equal(
    providerCredentialStatus({ ...account("shipmozo"), id: "other" }, status)
      .saved,
    false,
  );
  assert.equal(
    providerCredentialStatus(account("skynet"), {
      ...empty,
      skynet: {
        email: "test@example.invalid",
        password: "test",
        customerCode: "CODE",
        enabled: false,
      },
    }).saved,
    true,
  );
});
test("M5C accounts use their own saved secrets rather than another account under the same slug", () => {
  const special = {
    ...empty,
    m5c: {
      accounts: [
        {
          accountCode: "PB1",
          username: "PB1",
          password: "secret",
          accessKey: "access",
        },
        { accountCode: "PB2", username: "PB2", password: "", accessKey: "" },
      ],
    },
  };
  assert.deepEqual(
    providerCredentialStatus(account("m5c", null, "M5C PB1"), special),
    { saved: true, accountCode: "PB1" },
  );
  assert.equal(
    providerCredentialStatus(account("m5c", null, "M5C PB2"), special).saved,
    false,
  );
  assert.equal(
    providerCredentialStatus(account("m5c", null, "M5C PB3"), special).saved,
    false,
  );
});
