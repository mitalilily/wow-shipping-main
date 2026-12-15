import test from "node:test";
import assert from "node:assert/strict";
import { postgresConfig } from "../config/postgres.js";
test("same-VPS database connects over loopback and retains encoded credentials", () => {
  const config=postgresConfig({DATABASE_URL:"postgresql://wow:secret%40password@127.0.0.1:5433/wowshipping",DATABASE_SSL:"false"});
  assert.equal(config.ssl,false);assert.equal(config.max,10);assert.ok(config.connectionString?.includes("secret%40password"));
});
test("database TLS requires certificate validation for URL and environment configuration", () => {
  for(const env of [{DATABASE_URL:"postgresql://wow:secret@db.example.com/wowshipping?sslmode=require"},{DATABASE_URL:"postgresql://wow:secret@db.example.com/wowshipping",DATABASE_SSL:"true"}]){
    const config=postgresConfig(env);assert.deepEqual(config.ssl,{rejectUnauthorized:true});assert.ok(!config.connectionString?.includes("sslmode"));
  }
  assert.throws(()=>postgresConfig({DATABASE_URL:"postgresql://wow:secret@db.example.com/wowshipping?sslmode=require",DATABASE_SSL:"false"}),/conflicts/);
  assert.throws(()=>postgresConfig({DATABASE_URL:"postgresql://wow:secret@localhost/wowshipping?sslmode=no-verify"}),/Unsupported/);
});
test("database transport rejects missing URLs and invalid pool size", () => {
  assert.throws(()=>postgresConfig({}),/DATABASE_URL/);
  assert.throws(()=>postgresConfig({DATABASE_URL:"https://example.com"}),/PostgreSQL/);
  assert.throws(()=>postgresConfig({DATABASE_URL:"postgresql://wow:secret@localhost/wowshipping",DATABASE_POOL_SIZE:"0"}),/POOL_SIZE/);
});
