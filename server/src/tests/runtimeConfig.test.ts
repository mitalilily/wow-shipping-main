import test from "node:test";
import assert from "node:assert/strict";
import { assertRuntimeConfig } from "../config/runtime.js";

const configuration = {
  DATABASE_URL: "postgres://user:password@database.example.test/shipping",
  JWT_SECRET: "isolated-runtime-configuration-test",
  CLIENT_URL: "https://seller.example.test",
  ADMIN_URL: "https://admin.example.test",
  API_PUBLIC_URL: "https://api.example.test",
  PORT: "4567",
};

function withConfig(overrides: Record<string, string | undefined>, check: () => void) {
  const values = { ...configuration, ...overrides };
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  try {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    check();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("startup requires explicit installation connections instead of inherited defaults", () => {
  for (const key of Object.keys(configuration)) {
    withConfig({ [key]: "" }, () => assert.throws(assertRuntimeConfig, new RegExp(key)));
  }
});

test("startup accepts explicit origins and rejects paths, credentials and invalid ports", () => {
  withConfig({}, () => assert.doesNotThrow(assertRuntimeConfig));
  for (const value of ["ftp://api.example.test", "https://api.example.test/old-instance", "https://user:pass@api.example.test", "https://api.example.test?old=1"]) {
    withConfig({ API_PUBLIC_URL: value }, () => assert.throws(assertRuntimeConfig));
  }
  for (const value of ["0", "65536", "invalid", "1.5"]) {
    withConfig({ PORT: value }, () => assert.throws(assertRuntimeConfig, /PORT/));
  }
});
