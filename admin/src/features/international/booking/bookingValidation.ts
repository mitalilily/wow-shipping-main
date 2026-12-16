// Shared booking flow mirrored from seller panel; keep API contracts aligned.
export type BookingIssue = { label: string; message: string; index?: number };
export function internationalFormIssues(f: any): BookingIssue[] {
  const issues: BookingIssue[] = [];
  const need = (
    value: any,
    label: string,
    message = `Enter ${label.toLowerCase()}.`,
    index?: number,
  ) => {
    if (value === undefined || value === null || String(value).trim() === "")
      issues.push({ label, message, index });
  };
  for (const [key, label] of Object.entries({
    pickupAddressId: "Select pickup location",
    country: "Country",
    postalCode: "Pincode / ZIP Code",
    state: "State",
    city: "City",
    address1: "Address Line 1",
    phone: "Mobile Number",
    name: "Full Name",
    email: "Email Id",
    orderDate: "Order Date",
  }))
    need(f[key], label);
  if (f.country === "IN")
    issues.push({
      label: "Country",
      message: "Select a destination outside India.",
    });
  if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email))
    issues.push({
      label: "Email Id",
      message: "Enter a valid recipient email address.",
    });
  if (f.phone && !/^\+?[\d ()-]{7,24}$/.test(f.phone))
    issues.push({
      label: "Mobile Number",
      message: "Enter a valid recipient phone number with country code.",
    });
  need(f.shipmentType, "What are you sending?");
  need(f.preferences?.purpose, "Why are you sending it?");
  need(f.customsRoute, "How will customs clear it?");
  if (f.shipmentType === "documents") {
    need(f.documentDescription, "Description of documents");
    if (!f.noCommercialValue)
      issues.push({
        label: "What are you sending?",
        message: "Confirm that the documents have no commercial value.",
      });
    if (!["CSB-III", "Other"].includes(f.customsRoute))
      issues.push({
        label: "How will customs clear it?",
        message: "Documents require CSB-III or another approved route.",
      });
  } else {
    if (!f.products?.length)
      issues.push({
        label: "Product Name",
        message: "Add at least one product.",
      });
    f.products?.forEach((p: any, i: number) => {
      const row = `Product ${i + 1}: `;
      for (const [key, label] of Object.entries({ name: "Product Name" }))
        need(
          p[key],
          label,
          `${row}complete ${label.toLowerCase()}.`,
          ["name", "description", "unit"].includes(key) ? i : undefined,
        );
      if (
        !(
          ["shipmozo", "unassigned"].includes(f.carrier)
            ? /^\d{6}(?:\d{2})?(?:\d{2})?$/
            : /^\d{8}$/
        ).test(String(p.hsn || ""))
      )
        issues.push({
          label: "HSN Code",
          message: `${row}enter a valid ${["shipmozo", "unassigned"].includes(f.carrier) ? "6, 8 or 10-digit" : "8-digit Indian export"} HSN code.`,
          index: i,
        });
      if (!(Number(p.quantity) >= 1))
        issues.push({
          label: "Quantity",
          message: `${row}enter a valid quantity.`,
          index: i,
        });
      if (!(Number(p.price) > 0))
        issues.push({
          label: "Unit Price",
          message: `${row}enter a positive declared unit value.`,
          index: i,
        });
    });
  }
  if (f.preferences?.purpose === "Other")
    need(f.otherPurpose, "Purpose explanation");
  if (f.customsRoute === "Other")
    need(f.otherRoute, "Alternative clearance instructions");
  if (f.preferences?.purpose === "Commercial") {
    if (!["CSB-V", "Other"].includes(f.customsRoute))
      issues.push({
        label: "How will customs clear it?",
        message: "Commercial sales require CSB-V or another approved route.",
      });
    if (f.invoiceType && f.invoiceType !== "commercial")
      issues.push({
        label: "Invoice type",
        message: "Select Commercial invoice for a commercial sale.",
      });
    if (!["B", "C"].includes(f.preferences?.igst))
      issues.push({
        label: "Export tax treatment",
        message:
          "Select LUT/bond or payment of IGST for this commercial export.",
      });
  }
  if (
    ["Gift", "Sample"].includes(f.preferences?.purpose) &&
    !f.nonSaleDeclaration
  )
    issues.push({
      label: "Why are you sending it?",
      message:
        "Confirm that the gift/sample is supplied without sale consideration.",
    });
  if (f.preferences?.igst === "B") {
    need(f.lutReference, "LUT / bond reference");
    need(f.lutExpiry, "LUT / bond valid until");
  }
  if (!f.packages?.length)
    issues.push({ label: "Weight (kg)", message: "Add at least one package." });
  f.packages?.forEach((p: any, i: number) => {
    for (const key of ["weight", "length", "breadth", "height"]) {
      const n = Number(p[key]),
        min = key === "weight" ? 0.05 : 0.51;
      if (!Number.isFinite(n) || n < min || n > 1000)
        issues.push({
          label: key === "weight" ? "Weight (kg)" : `${key} (cm)`,
          message: `Package ${i + 1}: ${key} must be between ${min} and 1000.`,
          index: i,
        });
    }
  });

  if (f.recipientType === "business") need(f.company, "Buyer’s Company Name");
  if (f.dutyPayer === "thirdParty")
    need(f.importerName, "Importer / third-party legal name");
  if (f.ecommerce) {
    need(f.ecommercePlatform, "Platform / marketplace");
    need(f.marketplaceOrderId, "Platform order reference");
  }
  if (f.restrictedGoods)
    need(
      f.restrictedDetails,
      "Product restrictions, licences and clearance instructions",
    );
  if (!f.customsDeclaration)
    issues.push({
      label: "Shipment documents & declaration",
      message: "Confirm the contents and valuation declaration.",
    });
  if (!f.exporterConfirmed)
    issues.push({
      label: "Shipment documents & declaration",
      message: "Confirm that the exporter identity matches the approved KYC.",
    });
  return issues;
}
