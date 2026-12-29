import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sellerOrderCourierOptions } from "../services/sellerOrderCourierOptions.js";

test("seller courier filter works with PostgreSQL DISTINCT, including empty and historical drafts", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`
      CREATE TABLE couriers(id uuid PRIMARY KEY, name text, meta_data jsonb);
      CREATE TABLE orders(user_id uuid, courier_id uuid, order_type text, deleted_at timestamptz);
      INSERT INTO couriers VALUES
        ('00000000-0000-0000-0000-000000000001','Raw A','{"displayName":"Zebra"}'),
        ('00000000-0000-0000-0000-000000000002','Alpha',NULL);
      INSERT INTO orders VALUES
        ('00000000-0000-0000-0000-000000000010',NULL,'b2c',NULL),
        ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','b2c',NULL),
        ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','b2c',NULL),
        ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000002','b2b',NULL),
        ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000002','b2c',NULL),
        ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000002','b2c',now());
    `);
    const db = drizzle(pg) as any;
    const seller = "00000000-0000-0000-0000-000000000010";
    assert.deepEqual(await sellerOrderCourierOptions(seller, undefined, db), ["Alpha", "Zebra"]);
    assert.deepEqual(await sellerOrderCourierOptions(seller, "B2C", db), ["Zebra"]);
    assert.deepEqual(await sellerOrderCourierOptions("00000000-0000-0000-0000-000000000012", undefined, db), []);
  } finally { await pg.close(); }
});
