import { z } from "zod";
import { regex } from "@/lib/constants";
import { ADDRESS_ROLES } from "./types";

/**
 * Courier portals reject one-word street addresses when registering a pickup
 * location, so require a meaningful line 1 up front rather than letting the
 * booking fail later.
 */
export const ADDRESS_LINE1_MIN = 10;
export const ADDRESS_LINE1_MIN_MESSAGE = `Address line 1 must be at least ${ADDRESS_LINE1_MIN} characters`;

/**
 * Length alone isn't enough: portals also reject a line 1 with no premises
 * number ("Address line 1 should have House no / Flat no / Road no."), which
 * silently left the pickup location unregistered.
 */
export const ADDRESS_LINE1_NUMBER_RE = /\d/;
export const ADDRESS_LINE1_NUMBER_MESSAGE =
  "Include a house / flat / building or road number";

// ── Shared address fields schema ──

const addressFieldsSchema = z.object({
  contactName: z.string().min(1, "Contact name is required"),
  phone: z.string().regex(regex.phone, "Valid 10-digit phone required"),
  email: z.string().email("Valid email required"),
  role: z.enum(ADDRESS_ROLES, { message: "Select a role" }),
  landmark: z.string().optional().default(""),
  addressLine1: z
    .string()
    .trim()
    .min(1, "Address line 1 is required")
    .min(ADDRESS_LINE1_MIN, ADDRESS_LINE1_MIN_MESSAGE)
    .regex(ADDRESS_LINE1_NUMBER_RE, ADDRESS_LINE1_NUMBER_MESSAGE),
  addressLine2: z.string().optional().default(""),
  city: z.string().min(1, "City is required"),
  state: z.string().min(1, "State is required"),
  country: z.string().min(1, "Country is required").default("India"),
  pincode: z.string().regex(regex.pincode, "Valid 6-digit pincode required"),
  gstNumber: z.string().optional().default(""),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
});

// ── RTO address schema (permissive base — validated via superRefine when needed) ──

const rtoAddressSchema = z.object({
  contactName: z.string().default(""),
  phone: z.string().default(""),
  email: z.string().default(""),
  role: z.enum(ADDRESS_ROLES).default("warehouse_manager"),
  landmark: z.string().optional().default(""),
  addressLine1: z.string().default(""),
  addressLine2: z.string().optional().default(""),
  city: z.string().default(""),
  state: z.string().default(""),
  country: z.string().default("India"),
  pincode: z.string().default(""),
  gstNumber: z.string().optional().default(""),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
});

// ── Full pickup address form schema ──

export const pickupAddressSchema = z
  .object({
    nickname: z.string().min(1, "Address nickname is required"),
    isSameAsRto: z.boolean(),
    rtoAddress: rtoAddressSchema,
  })
  .merge(addressFieldsSchema)
  .superRefine((data, ctx) => {
    // Validate RTO fields only when isSameAsRto is false
    if (!data.isSameAsRto) {
      const rto = data.rtoAddress;
      if (!rto.contactName) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "RTO contact name is required",
          path: ["rtoAddress", "contactName"],
        });
      }
      if (!regex.phone.test(rto.phone)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Valid 10-digit phone required",
          path: ["rtoAddress", "phone"],
        });
      }
      if (!rto.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rto.email)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Valid email required",
          path: ["rtoAddress", "email"],
        });
      }
      const rtoLine1 = rto.addressLine1?.trim() ?? "";
      if (!rtoLine1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "RTO address line 1 is required",
          path: ["rtoAddress", "addressLine1"],
        });
      } else if (rtoLine1.length < ADDRESS_LINE1_MIN) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `RTO address line 1 must be at least ${ADDRESS_LINE1_MIN} characters`,
          path: ["rtoAddress", "addressLine1"],
        });
      } else if (!ADDRESS_LINE1_NUMBER_RE.test(rtoLine1)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `RTO address line 1: ${ADDRESS_LINE1_NUMBER_MESSAGE.toLowerCase()}`,
          path: ["rtoAddress", "addressLine1"],
        });
      }
      if (!rto.city) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "RTO city is required",
          path: ["rtoAddress", "city"],
        });
      }
      if (!rto.state) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "RTO state is required",
          path: ["rtoAddress", "state"],
        });
      }
      if (!regex.pincode.test(rto.pincode)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Valid 6-digit pincode required",
          path: ["rtoAddress", "pincode"],
        });
      }
    }
  });

export type PickupAddressSchemaValues = z.infer<typeof pickupAddressSchema>;
