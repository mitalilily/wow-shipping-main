import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq, sql } from "drizzle-orm";
import * as schema from "../db/schema.js";
import { applyAdditiveMigrations } from "../services/additiveMigrations.js";
import { b2bGeographicGroups } from "../utils/b2bGeographicZone.js";
import { ensureB2bZoneCatalog } from "../services/b2bZoneCatalog.js";
import {
  seedReferenceData,
  type PincodeSeed,
} from "../services/referenceData.js";
const { generateDrizzleJson, generateMigration } = createRequire(
  import.meta.url,
)("drizzle-kit/api") as typeof import("drizzle-kit/api");

test("reference setup is repeatable and preserves configured credentials, courier choices, PIN overrides and rates", async () => {
  const engine = new PGlite();
  const database = drizzle(engine, { schema }) as any;
  try {
    for (const statement of await generateMigration(
      generateDrizzleJson({}),
      generateDrizzleJson(schema),
    ))
      await engine.exec(statement);
    assert.equal((await applyAdditiveMigrations(database)).applied, true);
    assert.equal((await applyAdditiveMigrations(database)).applied, false);
    const seller = randomUUID();
    await database.insert(schema.users).values({ id: seller, role: "user" });
    const credentials = { b2c: { values: { token: "QA-KEEP-THIS" } } };
    await database
      .insert(schema.serviceProviders)
      .values({
        slug: "delhivery",
        name: "Custom courier account",
        credentials,
        isActive: true,
      });
    const [courier] = await database
      .insert(schema.couriers)
      .values({
        name: "Delhivery Surface",
        serviceProvider: "delhivery",
        isEnabled: false,
      })
      .returning();
    await database
      .insert(schema.b2cPricing)
      .values({
        courierId: courier.id,
        plan: "basic",
        weightSlabs: [],
        zoneRates: [],
      });
    await database
      .insert(schema.locations)
      .values({
        pincode: "110001",
        city: "Existing City",
        state: "Delhi",
        isActive: false,
      });
    const records: PincodeSeed[] = [
      { pincode: "110001", city: "New Delhi", state: "Delhi", tags: ["north"] },
      {
        pincode: "400001",
        city: "Mumbai",
        state: "Maharashtra",
        tags: ["west", "metro"],
      },
    ];
    assert.equal((await seedReferenceData(database, records)).applied, true);
    assert.equal((await seedReferenceData(database, records)).applied, false);
    assert.deepEqual(
      (await database.select({ code: schema.b2bZones.code }).from(schema.b2bZones)).map((zone: { code: string }) => zone.code).sort(),
      Object.keys(b2bGeographicGroups).sort(),
    );
    await database.delete(schema.b2bZones).where(eq(schema.b2bZones.code, "N1"));
    assert.equal(await ensureB2bZoneCatalog(database), 1);
    assert.equal(await ensureB2bZoneCatalog(database), 0);
    const account = await database.query.serviceProviders.findFirst({
      where: eq(schema.serviceProviders.slug, "delhivery"),
    });
    assert.deepEqual(account.credentials, credentials);
    assert.equal(account.isActive, true);
    assert.equal(account.name, "Custom courier account");
    assert.equal(
      (
        await database.query.couriers.findFirst({
          where: eq(schema.couriers.id, courier.id),
        })
      ).isEnabled,
      false,
    );
    const pin = await database.query.locations.findFirst({
      where: eq(schema.locations.pincode, "110001"),
    });
    assert.equal(pin.city, "Existing City");
    assert.equal(pin.isActive, false);
    assert.equal((await database.select().from(schema.locations)).length, 2);
    assert.equal((await database.select().from(schema.b2cPricing)).length, 1);
    assert.equal((await database.select().from(schema.wallets)).length, 1);
    assert.equal(
      Number((await database.select().from(schema.wallets))[0].balance),
      0,
    );
    const repeat = await database.execute(
      sql`SELECT count(*)::int AS count FROM service_providers WHERE slug='delhivery'`,
    );
    assert.equal(repeat.rows[0].count, 1);
  } finally {
    await engine.close();
  }
});
test("packaged PIN dataset contains unique six-digit PINs with normalized states", async () => {
  const data = JSON.parse(
    await readFile(
      new URL("../assets/reference/pincodes.json", import.meta.url),
      "utf8",
    ),
  ) as { records: PincodeSeed[] };
  assert.equal(data.records.length, 26986);
  assert.equal(
    new Set(data.records.map((r) => r.pincode)).size,
    data.records.length,
  );
  assert.ok(
    data.records.every((r) => /^\d{6}$/.test(r.pincode) && r.city && r.state),
  );
  assert.equal(new Set(data.records.map((r) => r.state)).size, 36);
});
