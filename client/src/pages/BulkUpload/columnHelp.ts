/**
 * What each template column means, and what a valid value looks like.
 *
 * The template used to ship as a bare header row, so the only way to learn that
 * `paymentType` wants "cod" (not "COD Order") or that `weight_grams` is grams
 * rather than kilos was to upload a file and read the errors. This map is what
 * the "Field Guide" sheet is built from — required/optional is derived from the
 * flow's own `requiredColumns`, so the two can never drift apart.
 *
 * Keys are matched exactly, then by a numbered-column pattern (`product_2_name`
 * falls back to the `product_N_name` entry), so adding a fourth product slot
 * needs no change here.
 */
export interface ColumnHelp {
  description: string;
  example: string;
}

const EXACT: Record<string, ColumnHelp> = {
  orderId: {
    description: "Your own order number (Shopify / channel / manual). Must be unique within your account.",
    example: "SHP-1042",
  },
  orderDate: { description: "Date the order was placed (YYYY-MM-DD).", example: "2026-08-01" },
  paymentType: { description: "How the order is paid for — 'prepaid' or 'cod'.", example: "cod" },

  companyName: { description: "Consignee company name (B2B).", example: "Nova Retail Pvt Ltd" },
  companyGst: { description: "Consignee GSTIN (15 characters). Optional.", example: "27AAACN1234F1ZV" },

  buyerName: { description: "Person receiving the shipment.", example: "Ritu Sharma" },
  buyerPhone: { description: "10-digit Indian mobile number, digits only.", example: "9876543210" },
  buyerEmail: { description: "Delivery contact email. Optional.", example: "ritu@example.com" },

  address: { description: "Delivery address line 1. Include the house / flat / plot number.", example: "House 21, Sector 14" },
  address2: { description: "Delivery address line 2 (landmark, area). Optional.", example: "Near Metro Station" },
  city: { description: "Delivery city.", example: "Gurugram" },
  state: { description: "Delivery state.", example: "Haryana" },
  pincode: { description: "6-digit delivery pincode.", example: "122001" },

  weight_grams: { description: "Dead weight of the package in GRAMS (not kg).", example: "500" },
  length_cm: { description: "Package length in centimetres.", example: "20" },
  breadth_cm: { description: "Package breadth in centimetres.", example: "15" },
  height_cm: { description: "Package height in centimetres.", example: "10" },

  orderAmount: {
    description: "Value of the goods in ₹ — the order value, not the shipping charge.",
    example: "1250",
  },
  codAmount: {
    description: "₹ to collect from the buyer. Put 0 for prepaid orders.",
    example: "1250",
  },

  warehouse_name: {
    description: "Nickname of one of your saved pickup addresses — see the 'Pickup Locations' sheet.",
    example: "Main Warehouse",
  },
  courier_name: {
    description: "Preferred courier. Leave blank to auto-pick the cheapest serviceable one.",
    example: "Delhivery Surface",
  },

  preferredPickupDate: { description: "Date you want the courier to collect (YYYY-MM-DD).", example: "2026-08-02" },
  preferredPickupTime: { description: "Preferred pickup time slot. Optional.", example: "04:00 PM" },

  invoice_number: { description: "Tax invoice number for the consignment (B2B).", example: "INV-2026-118" },
  invoice_date: { description: "Invoice date (YYYY-MM-DD).", example: "2026-08-01" },
  invoice_value: { description: "Invoice value in ₹.", example: "48000" },
  invoice_ebn: { description: "E-way bill number, if the consignment needs one. Optional.", example: "231004512345" },
  invoice_ebn_expiry: { description: "E-way bill expiry date (YYYY-MM-DD). Optional.", example: "2026-08-06" },
};

/** Numbered columns — `product_2_price` resolves through the `N` entry. */
const NUMBERED: Record<string, ColumnHelp> = {
  "product_N_name": { description: "Item name. Product 1 is required; 2 and 3 are optional.", example: "Cotton Kurta" },
  "product_N_price": { description: "Price per unit in ₹.", example: "625" },
  "product_N_quantity": { description: "Number of units of this item (whole number, 1 or more).", example: "2" },
  "product_N_hsn": { description: "HSN code for the item. Optional.", example: "6109" },
  "product_N_taxRate": { description: "Tax rate on the item, 0–100. Optional.", example: "5" },
  "box_N_weight_kg": { description: "Weight of this box in KILOGRAMS. Box 1 is required.", example: "12.5" },
  "box_N_length_cm": { description: "Box length in centimetres.", example: "40" },
  "box_N_breadth_cm": { description: "Box breadth in centimetres.", example: "30" },
  "box_N_height_cm": { description: "Box height in centimetres.", example: "25" },
};

export function columnHelp(column: string): ColumnHelp {
  const exact = EXACT[column];
  if (exact) return exact;
  const generic = NUMBERED[column.replace(/_\d+_/, "_N_")];
  if (generic) return generic;
  return { description: "", example: "" };
}
