import { Router } from "express";
import { eq } from 'drizzle-orm';
import { requireAuth, requireSuperadminAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { attachAdminScope } from "../middleware/adminScope.js";
import { courierStatusMap } from "../config/courierStatusMap.js";
import {
  INTERNAL_STATUSES,
  packageDefaults,
  readOperationalSetting,
  saveOperationalSetting,
  validateOperationalSetting,
} from "../services/operationalSettings.js";
import { db } from "../config/db.js";
import { platformSettings } from "../db/schema.js";
import {
  whatsAppSettings,
  saveWhatsAppSettings,
  WHATSAPP_EVENTS,
} from "../services/whatsapp.js";

export const adminOperationalSettingsRouter = Router();
adminOperationalSettingsRouter.use(requireSuperadminAuth, attachAdminScope);
adminOperationalSettingsRouter.get('/reference-data/status',asyncHandler(async(_req,res)=>{
  const row=await db.query.platformSettings.findFirst({where:eq(platformSettings.key,'reference-data.shipping-v1')});
  const migrations=await db.query.platformSettings.findFirst({where:eq(platformSettings.key,'database.additive-migrations-v1')});
  res.json({referenceData:row?.value??null,migrations:migrations?.value??null});
}));
adminOperationalSettingsRouter.get(
  "/:kind",
  asyncHandler(async (req, res) => {
    res.json({
      value:
        req.params.kind === "whatsapp"
          ? await whatsAppSettings()
          : await readOperationalSetting(req.params.kind),
      ...(req.params.kind === "whatsapp" ? { events: WHATSAPP_EVENTS } : {}),
      ...(req.params.kind === "status_mapping"
        ? { effective: courierStatusMap, statuses: INTERNAL_STATUSES }
        : {}),
    });
  }),
);
adminOperationalSettingsRouter.put(
  "/:kind",
  asyncHandler(async (req, res) => {
    res.json({
      value:
        req.params.kind === "whatsapp"
          ? await saveWhatsAppSettings(req.body, req.userId!)
          : await saveOperationalSetting(
              req.params.kind,
              req.body,
              req.userId!,
            ),
    });
  }),
);
export const sellerPackageDefaultsRouter = Router();
sellerPackageDefaultsRouter.use(requireAuth);
sellerPackageDefaultsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    res.json({ rows: await packageDefaults(req.userId) });
  }),
);
sellerPackageDefaultsRouter.put(
  "/",
  asyncHandler(async (req, res) => {
    const value = validateOperationalSetting("dimensions", req.body);
    await db
      .insert(platformSettings)
      .values({ key: `seller.${req.userId}.dimensions`, value })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value, updatedAt: new Date() },
      });
    res.json({ value });
  }),
);
