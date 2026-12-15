import { Router } from "express";
import { requireAuth, requireSuperadminAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import {
  addManualPostcode,
  globalPostcodeCountries,
  searchGlobalPostcodes,
} from "../services/globalPostcodes.js";

function directoryRouter(auth: typeof requireAuth) {
  const router = Router();
  router.use(auth);
  router.get(
    "/countries",
    asyncHandler(async (_req, res) => {
      res.json({
        countries: await globalPostcodeCountries(),
        attribution:
          "GeoNames, CC BY 4.0. GB full dataset contains Royal Mail data © 2022.",
        source: "https://www.geonames.org/",
      });
    }),
  );
  router.get(
    "/",
    asyncHandler(async (req, res) => {
      res.json(await searchGlobalPostcodes(req.query));
    }),
  );
  return router;
}
export const adminGlobalPostcodesRouter = directoryRouter(
  requireSuperadminAuth,
);
export const sellerGlobalPostcodesRouter = directoryRouter(requireAuth);

adminGlobalPostcodesRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const result = await addManualPostcode(req.body, req.actorId!);
    res.status(result.created ? 201 : 200).json(result);
  }),
);
