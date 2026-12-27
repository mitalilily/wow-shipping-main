import { body, type ValidationChain } from "express-validator";
import { regex } from "../config/regex.js";
import { normalizeDate } from "../utils/normalizeDate.js";
import { BULK_SHIP_MAX } from "../services/draftShipping.js";

// A date field that accepts *any* recognizable format and normalizes it in-place
// to YYYY-MM-DD before validation. Store-imported drafts carry ISO timestamps and
// bulk sheets carry DD/MM/YYYY, Excel serials, "31 Jan 2026" — all of which are
// unambiguous dates that used to 400 here. Unparseable values are left untouched
// so the subsequent isDate() check still produces a clear error. `required` =
// false makes the field optional (skipped when falsy).
function dateField(path: string, label: string, required = true): ValidationChain {
  let chain = body(path);
  if (!required) chain = chain.optional({ values: "falsy" });
  return chain
    .customSanitizer((v) => normalizeDate(v) ?? v)
    .isDate({ format: "YYYY-MM-DD", strictMode: true })
    .withMessage(`${label} is not a recognizable date`);
}

// Returns all validation chains for an order payload rooted at `prefix`.
// prefix = "" → top-level (single order). prefix = "orders.*." → each row in a bulk payload.
function orderFieldValidation(prefix: string): ValidationChain[] {
  const f = (k: string) => `${prefix}${k}`;
  const ifB2B = (chain: ValidationChain) => chain.if(body(f("orderType")).equals("B2B"));
  const ifB2C = (chain: ValidationChain) => chain.if(body(f("orderType")).equals("B2C"));

  return [
    // Order details
    body(f("orderId")).isString().trim().notEmpty().withMessage("Order ID is required"),
    body(f("orderType")).isIn(["B2B", "B2C"]).withMessage("orderType must be 'B2B' or 'B2C'"),
    body(f("paymentType")).isIn(["prepaid", "cod"]).withMessage("paymentType must be 'prepaid' or 'cod'"),

    // Delivery
    body(f("buyerName")).isString().trim().notEmpty().withMessage("Buyer name is required"),
    body(f("buyerPhone")).isString().trim().matches(regex.phone).withMessage("Valid 10-digit phone required"),
    body(f("buyerEmail")).optional({ values: "falsy" }).isString().trim().isEmail().withMessage("Valid email required"),
    body(f("address")).isString().trim().isLength({ min: 5 }).withMessage("Address must be at least 5 characters"),
    body(f("address2")).optional({ values: "falsy" }).isString().trim(),
    body(f("city")).isString().trim().notEmpty().withMessage("City is required"),
    body(f("state")).isString().trim().notEmpty().withMessage("State is required"),
    body(f("pincode")).isString().trim().matches(regex.pincode).withMessage("Valid 6-digit pincode required"),

    // Package (B2C required; B2B uses packages[])
    ifB2C(body(f("weight"))).isFloat({ min: 1 }).withMessage("Weight in grams must be positive"),
    ifB2C(body(f("length"))).isFloat({ min: 0.1 }).withMessage("Length is required"),
    ifB2C(body(f("breadth"))).isFloat({ min: 0.1 }).withMessage("Breadth is required"),
    ifB2C(body(f("height"))).isFloat({ min: 0.1 }).withMessage("Height is required"),
    body(f("chargeableWeight")).isFloat({ min: 1 }).withMessage("Chargeable weight is required"),

    // Products
    body(f("products")).isArray({ min: 1 }).withMessage("At least one product is required"),
    body(f("products.*.name")).isString().trim().notEmpty().withMessage("Product name is required"),
    body(f("products.*.unitPrice")).isFloat({ min: 0 }).withMessage("Product price must be non-negative"),
    body(f("products.*.quantity")).isInt({ min: 1 }).withMessage("Quantity must be at least 1"),
    body(f("products.*.sku")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.size")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.color")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.variantTitle")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.variantId")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.productId")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.variantOptions")).optional().isArray(),
    body(f("products.*.variantOptions.*")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.properties")).optional().isArray(),
    body(f("products.*.properties.*.name")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.properties.*.value")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.hsn")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.taxRate")).optional({ values: "null" }).isFloat({ min: 0, max: 100 }),

    body(f("orderAmount")).isFloat({ min: 0 }).withMessage("Order amount must be non-negative"),
    body(f("codAmount")).isFloat({ min: 0 }).withMessage("COD amount must be non-negative"),

    dateField(f("orderDate"), "Order date"),

    // Courier & pickup
    body(f("courierId")).isUUID().withMessage("Valid courier ID is required"),
    body(f("pickupAddressId")).isUUID().withMessage("Valid pickup address ID is required"),
    dateField(f("preferredPickupDate"), "Preferred pickup date").bail()
      .custom((val: string) => {
        const selected = new Date(val);
        selected.setHours(0, 0, 0, 0);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        if (selected < today) throw new Error("Preferred pickup date cannot be in the past");
        return true;
      }),
    body(f("preferredPickupTime")).optional({ values: "falsy" }).isTime({ hourFormat: "hour24", mode: "default" })
      .withMessage("Preferred pickup time must be HH:MM"),

    // Rate snapshot
    body(f("rate")).isObject().withMessage("Rate snapshot is required"),
    body(f("rate.forward")).isFloat({ min: 0 }),
    body(f("rate.rto")).isFloat({ min: 0 }),
    body(f("rate.codCharges")).isFloat({ min: 0 }),
    body(f("rate.otherCharges")).isFloat({ min: 0 }),
    body(f("rate.freightCharge")).isFloat({ min: 0 }),
    body(f("rate.totalCharge")).isFloat({ min: 0 }),
    body(f("rate.zone")).isString().trim().notEmpty(),

    // B2B conditional
    ifB2B(body(f("companyName"))).isString().trim().notEmpty().withMessage("Company name is required for B2B orders"),
    ifB2B(body(f("companyGst"))).optional({ values: "falsy" }).isString().trim().matches(regex.gstin).withMessage("Valid GSTIN required"),
    ifB2B(body(f("packages"))).isArray({ min: 1 }).withMessage("At least one package is required for B2B orders"),
    ifB2B(body(f("packages.*.boxId"))).isString().trim().notEmpty(),
    ifB2B(body(f("packages.*.quantity"))).optional().isInt({ min: 1 }).withMessage("Quantity must be a positive integer"),
    ifB2B(body(f("packages.*.weight"))).isFloat({ min: 0.01 }),
    ifB2B(body(f("packages.*.length"))).isFloat({ min: 0.1 }),
    ifB2B(body(f("packages.*.breadth"))).isFloat({ min: 0.1 }),
    ifB2B(body(f("packages.*.height"))).isFloat({ min: 0.1 }),
    ifB2B(body(f("invoices"))).isArray({ min: 1 }),
    ifB2B(body(f("invoices.*.invoiceNumber"))).isString().trim().notEmpty(),
    ifB2B(dateField(f("invoices.*.invoiceDate"), "Invoice date")),
    ifB2B(body(f("invoices.*.invoiceValue"))).isFloat({ min: 0 }),
    ifB2B(body(f("invoices.*.ebn"))).optional({ values: "falsy" }).isString().trim(),
    ifB2B(dateField(f("invoices.*.ebnExpiry"), "E-way bill expiry", false)),
    ifB2B(body(f("invoices.*.fileUrl"))).optional({ values: "falsy" }).isString().trim(),
    ifB2B(body(f("chargesBreakdown"))).optional().isObject(),
    ifB2B(body(f("chargesBreakdown.baseFreight"))).optional().isFloat({ min: 0 }),
    ifB2B(body(f("chargesBreakdown.total"))).optional().isFloat({ min: 0 }),
    body(f("packages")).optional().custom((boxes) =>
      Array.isArray(boxes) && boxes.length > 0 && boxes.length <= 100 &&
      boxes.reduce((count, box) => count + Number(box.quantity ?? 1), 0) <= 100 &&
      boxes.every((box) => Number.isInteger(Number(box.quantity ?? 1)) && Number(box.quantity ?? 1) >= 1 &&
        Number(box.weight) > 0 && Number(box.length) > 0 && Number(box.breadth) > 0 && Number(box.height) > 0),
    ).withMessage("Complete valid details for up to 100 boxes"),
  ];
}

export const createOrderValidation = orderFieldValidation("");

// Shipping a saved draft = a full order booking, same rules as create.
export const shipDraftValidation = createOrderValidation;

// Draft validation: lenient — a draft can be saved with a partially-filled
// form, so only orderId + orderType are required. Anything present is
// format-checked, but nothing beyond the two is mandatory.
function draftFieldValidation(prefix: string): ValidationChain[] {
  const f = (k: string) => `${prefix}${k}`;
  return [
    body(f('invoiceNumber')).optional({ values:'falsy' }).isString().trim().isLength({max:32}),
    body(f("orderId")).isString().trim().notEmpty().withMessage("Order ID is required"),
    body(f("orderType")).isIn(["B2B", "B2C"]).withMessage("orderType must be 'B2B' or 'B2C'"),
    body(f("paymentType")).optional({ values: "falsy" }).isIn(["prepaid", "cod"]),
    body(f("buyerEmail")).optional({ values: "falsy" }).isString().trim().isEmail().withMessage("Valid email required"),
    body(f("buyerPhone")).optional({ values: "falsy" }).isString().trim().matches(regex.phone).withMessage("Valid 10-digit phone required"),
    body(f("pincode")).optional({ values: "falsy" }).isString().trim().matches(regex.pincode).withMessage("Valid 6-digit pincode required"),
    body(f("pickupAddressId")).optional({ values: "falsy" }).isUUID().withMessage("Valid pickup address ID required"),
    dateField(f("orderDate"), "Order date", false),
    dateField(f("preferredPickupDate"), "Preferred pickup date", false),
    body(f("products")).optional().isArray().withMessage("products must be an array"),
    body(f("products.*.name")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.unitPrice")).optional({ values: "null" }).isFloat({ min: 0 }),
    body(f("products.*.quantity")).optional({ values: "null" }).isInt({ min: 1 }),
    body(f("products.*.sku")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.size")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.color")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.variantTitle")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.variantId")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.productId")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.variantOptions")).optional().isArray(),
    body(f("products.*.variantOptions.*")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.properties")).optional().isArray(),
    body(f("products.*.properties.*.name")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.properties.*.value")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.hsn")).optional({ values: "falsy" }).isString().trim(),
    body(f("products.*.taxRate")).optional({ values: "null" }).isFloat({ min: 0, max: 100 }),
  ];
}

export const draftOrderValidation = draftFieldValidation("");

export const bulkDraftValidation: ValidationChain[] = [
  body("orders").isArray({ min: 1, max: 500 }).withMessage("orders must be an array of 1–500 items"),
  ...draftFieldValidation("orders.*."),
];

// Bulk B2C: array of rows, each row validated as a B2C order.
export const bulkCreateB2COrdersValidation: ValidationChain[] = [
  body("orders").isArray({ min: 1, max: 500 }).withMessage("orders must be an array of 1–500 items"),
  body("orders.*.orderType").custom((val) => {
    if (val !== "B2C") throw new Error("Use /orders/bulk-create-b2b for B2B orders");
    return true;
  }),
  ...orderFieldValidation("orders.*."),
];

// Bulk B2B: array of rows, each row validated as a B2B order.
export const bulkCreateB2BOrdersValidation: ValidationChain[] = [
  body("orders").isArray({ min: 1, max: 500 }).withMessage("orders must be an array of 1–500 items"),
  body("orders.*.orderType").custom((val) => {
    if (val !== "B2B") throw new Error("Use /orders/bulk-create for B2C orders");
    return true;
  }),
  ...orderFieldValidation("orders.*."),
];

// ── Bulk book & ship (drafts) ──
//
// Both endpoints are capped at BULK_SHIP_MAX: pricing fans out to the providers'
// serviceability APIs and booking is one live courier call per order, so the
// ceiling is the HTTP timeout rather than a product rule.

/**
 * Batch-wide pickup choice: which saved address to ship from, and whether it
 * overrides the drafts that already carry one. Both endpoints take it, so the
 * quote and the booking always agree on the origin.
 */
const pickupChoiceValidation: ValidationChain[] = [
  body("pickupAddressId").optional({ values: "falsy" }).isUUID().withMessage("Valid pickup address ID required"),
  body("applyPickupToAll").optional().isBoolean().withMessage("applyPickupToAll must be a boolean"),
];

export const draftRatesValidation: ValidationChain[] = [
  body("orderIds")
    .isArray({ min: 1, max: BULK_SHIP_MAX })
    .withMessage(`orderIds must be an array of 1–${BULK_SHIP_MAX} items`),
  body("orderIds.*").isUUID().withMessage("Each orderId must be a valid order ID"),
  ...pickupChoiceValidation,
];

export const shipDraftsValidation: ValidationChain[] = [
  body("items")
    .isArray({ min: 1, max: BULK_SHIP_MAX })
    .withMessage(`items must be an array of 1–${BULK_SHIP_MAX} orders`),
  body("items.*.orderId").isUUID().withMessage("Each item needs a valid order ID"),
  body("items.*.courierId").isUUID().withMessage("Each item needs a valid courier"),
  ...pickupChoiceValidation,
  body("items.*.chargeableWeight").optional({ values: "falsy" }).isFloat({ min: 0 }),
  body("items.*.rate").isObject().withMessage("Each item needs a rate snapshot"),
  body("items.*.rate.forward").isFloat({ min: 0 }).withMessage("Invalid forward charge"),
  body("items.*.rate.rto").isFloat({ min: 0 }).withMessage("Invalid RTO charge"),
  body("items.*.rate.codCharges").isFloat({ min: 0 }).withMessage("Invalid COD charge"),
  body("items.*.rate.otherCharges").isFloat({ min: 0 }).withMessage("Invalid other charges"),
  body("items.*.rate.freightCharge").isFloat({ min: 0 }).withMessage("Invalid freight charge"),
  body("items.*.rate.totalCharge").isFloat({ min: 0 }).withMessage("Invalid total charge"),
  body("items.*.rate.zone").isString().trim().notEmpty().withMessage("Invalid zone"),
];

// No upper bound on the selection, here or in services/bulkManifest.ts —
// sellers manifest a whole day's despatch in one go.
export const bulkManifestValidation: ValidationChain[] = [
  body("orderIds").isArray({ min: 1 }).withMessage("orderIds must be a non-empty array"),
  body("orderIds.*").isUUID().withMessage("Each orderId must be a valid order ID"),
];
