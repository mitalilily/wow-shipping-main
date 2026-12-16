import { exchange } from "../services/inr.js";
import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import {
  purchaseService,
  writeCard,
  writeAreas,
} from "../services/purchaseRates.js";
import { internationalPricingCatalog } from "../services/internationalManualRates.js";
import { check } from "../services/purchaseMath.js";
import { postalCountries } from "../data/postalCountries.js";

export const purchaseRouter = Router();
purchaseRouter.get(
  "/options",
  asyncHandler(async (req, res) => {
    res.json({
      couriers: (await internationalPricingCatalog()).filter(
        (c) => c.carrier === "m5c",
      ),
      countries: postalCountries
        .filter((c) => c.code !== "IN")
        .map(({ name, code }) => ({ name, code })),
    });
  }),
);
purchaseRouter.get(
  "/cards/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id),
      { binding } = await purchaseService(id);
    const row = (
      await db.execute(
        sql`SELECT * FROM wow_purchase_cards WHERE courier_id=${id}`,
      )
    ).rows[0];
    check(
      !row || row.binding === binding,
      "Courier account changed. Check the account mapping first.",
    );
    const fx = await exchange();
    const c: any = row?.config;
    const codes = [
      c?.currency,
      c?.valueCurrency,
      ...(c?.charges || []).map((x: any) => x.currency),
    ].filter(Boolean);
    res.json({
      ...row,
      revision: row?.revision || null,
      config: c || null,
      asOf: fx.asOf,
      automatic: Object.fromEntries(codes.map((k) => [k, fx.rates[k]])),
    });
  }),
);
purchaseRouter.put(
  "/cards/:id",
  asyncHandler(async (req, res) => {
    res.json(
      await db.transaction((tx) =>
        writeCard(
          tx,
          String(req.params.id),
          req.body.config,
          req.body.revision,
          req.actorId!,
        ),
      ),
    );
  }),
);
purchaseRouter.get(
  "/areas",
  asyncHandler(async (req, res) => {
    const { country, courier, kind, q } = req.query;
    const page = Math.max(
      1,
      Math.min(100000, Number.parseInt(String(req.query.page)) || 1),
    );
    const search =
      "%" +
      String(q || "")
        .trim()
        .slice(0, 100) +
      "%";
    const result =
      await db.execute(sql`SELECT a.*,c.name,c.meta_data->>'accountCode' AS account,count(*) over() AS total
 FROM wow_purchase_areas a JOIN couriers c ON c.id=a.courier_id WHERE c.service_provider='m5c'
 ${country ? sql`AND a.country=${String(country)}` : sql``}
 ${courier ? sql`AND a.courier_id::text=${String(courier)}` : sql``}
 ${kind ? sql`AND a.kind=${String(kind)}` : sql`AND a.kind<>'zone'`}
 ${q ? sql`AND (a.code ILIKE ${search.replace(/\s/g, "")} OR a.locality ILIKE ${search} OR a.zone ILIKE ${search})` : sql``}
 ORDER BY a.country,a.code,a.locality,a.id LIMIT 50 OFFSET ${(page - 1) * 50}`);
    res.json({ rows: result.rows, total: Number(result.rows[0]?.total || 0) });
  }),
);
purchaseRouter.post(
  "/areas",
  asyncHandler(async (req, res) => {
    const { courier, rows, original } = req.body;
    check(
      Array.isArray(rows) && rows.length && (!original || rows.length === 1),
      "Enter area details",
    );
    res.json(
      await db.transaction(async (tx) => {
        if (original && original.courier_id !== courier)
          await writeAreas(tx, original.courier_id, [], original);
        return writeAreas(
          tx,
          courier,
          rows,
          original?.courier_id === courier ? original : undefined,
        );
      }),
    );
  }),
);
purchaseRouter.delete(
  "/areas/:id",
  asyncHandler(async (req, res) => {
    res.json(
      await db.transaction((tx) =>
        writeAreas(tx, String(req.query.courier), [], {
          id: String(req.params.id),
          version: String(req.query.version),
        }),
      ),
    );
  }),
);
