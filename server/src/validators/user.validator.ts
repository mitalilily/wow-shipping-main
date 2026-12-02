import { body, param, query } from "express-validator";

export const listUsersValidation = [
  query("search").optional().isString().trim(),
  query("onboardingComplete").optional().isIn(["true", "false"]).withMessage("onboardingComplete must be true or false"),
  query("isVerified").optional().isIn(["true", "false"]).withMessage("isVerified must be true or false"),
  query("isActive").optional().isIn(["true", "false"]).withMessage("isActive must be true or false"),
  query("plan").optional().isString().trim().withMessage("plan must be a string"),
  query("kycStatus")
    .optional()
    .custom((value: string) => {
      // The four enum values as stored in kyc_documents.status, plus the
      // synthetic "not_started" the list query coalesces to for a seller who
      // has no kyc_documents row at all. This list was still the pre-Drizzle
      // Mongo vocabulary ("verified", "verification_in_progress"), so every
      // admin tab that filtered by a real status was answered with a 400.
      const allowed = ["not_started", "not_submitted", "pending", "approved", "rejected"];
      return value.split(",").every((s) => allowed.includes(s));
    })
    .withMessage("kycStatus must be valid KYC status(es)"),
  query("page").optional().isInt({ min: 1 }).toInt().withMessage("page must be a positive integer"),
  query("limit").optional().isInt({ min: 1, max: 1000 }).toInt().withMessage("limit must be 1-100"),
  query("sortField").optional().isIn(["createdAt", "lastLogin"]).withMessage("sortField must be createdAt or lastLogin"),
  query("sortOrder").optional().isIn(["asc", "desc"]).withMessage("sortOrder must be asc or desc"),
];

export const userIdValidation = [
  param("id").isUUID().withMessage("Invalid user ID"),
];

export const updateCodRemittanceCycleValidation = [
  param("id").isUUID().withMessage("Invalid user ID"),
  body("cycleType").optional().isIn(["dplus", "weekly"]).withMessage("cycleType must be dplus or weekly"),
  body("cycleDays").optional().isInt({ min: 0, max: 365 }).toInt().withMessage("cycleDays must be 0-365"),
  body("weeklyDay").optional().isInt({ min: 0, max: 6 }).toInt().withMessage("weeklyDay must be 0-6"),
  body("holdDays").optional().isInt({ min: 0, max: 30 }).toInt().withMessage("holdDays must be 0-30"),
  body().custom((value) => {
    if (value?.cycleType === "weekly") {
      if (value.weeklyDay === undefined || value.holdDays === undefined) throw new Error("weeklyDay and holdDays are required for weekly cycles");
    } else if (value?.cycleDays === undefined) {
      throw new Error("cycleDays is required for D+X cycles");
    }
    return true;
  }),
];

export const updateGlobalCodRemittanceCycleValidation = [
  ...updateCodRemittanceCycleValidation.slice(1),
];
