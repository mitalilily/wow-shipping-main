import { z } from "zod";
import { regex } from "@/lib/constants";

export const createTeamMemberSchema = z.object({
  firstName: z.string().min(1, "First name is required").trim(),
  lastName: z.string().min(1, "Last name is required").trim(),
  email: z.string().email("Valid email is required").trim().toLowerCase(),
  phone: z
    .string()
    .trim()
    .optional()
    .or(z.literal(""))
    .refine((v) => !v || regex.phone.test(v), "Enter a valid 10-digit phone"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  permissions: z.array(z.string()),
});

export type CreateTeamMemberFormValues = z.infer<typeof createTeamMemberSchema>;

export const defaultCreateTeamMemberValues: CreateTeamMemberFormValues = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  password: "",
  permissions: [
    "orders.view",
    "orders.create",
    "orders.b2c",
    "channels.view",
    "analytics.view",
    "reports.view",
    "wallet.view",
    "cod.view",
    "billing.view",
    "ndr.view",
    "rto.view",
    "tools.view",
    "support.view",
  ],
};
