import { Router } from "express";
import multer from "multer";
import { requireAuth } from "../middleware/auth.js";
import {
  handleGetLabelSettings,
  handleUpdateLabelSettings,
  handleUploadLogo,
  handleServeLogo,
} from "../controllers/labelSettings.controller.js";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 }, // 2 MB
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("Only image files are allowed"));
    }
  },
});

// The logo is rendered by a plain <img> in the seller panel (label settings +
// preview), and an <img> cannot carry the Bearer token — behind requireAuth it
// answered 401 and the seller saw a broken image. Served publicly, like blog
// covers: the key is scoped by the seller's UUID and holds nothing private.
// MUST stay above the requireAuth mount below.
router.get("/logo/:userId/:filename", handleServeLogo);

router.use(requireAuth);

router.get("/", handleGetLabelSettings);
router.put("/", handleUpdateLabelSettings);
router.post("/logo", upload.single("logo"), handleUploadLogo);

export default router;
