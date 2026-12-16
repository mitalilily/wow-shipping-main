export const sellerSettingsGroups = [
  {
    title: "API & Integrations",
    items: [
      { title: "API Documentation", href: "/developers/api", description: "Connect your store or ERP with authentication, request examples and the OpenAPI specification." },
      { title: "Webhooks", href: "/settings/webhooks", description: "Receive shipment updates and inspect webhook deliveries." },
    ],
  },
  {
    title: "Company Setup",
    items: [
      {
        title: "Company Details",
        href: "/settings/company-profile",
        description:
          "View, edit and update the company related details like brand name, email, logo.",
      },
      {
        title: "Domestic KYC",
        href: "/settings/kyc",
        description:
          "Submit Know Your Customer (KYC) Information for uninterrupted shipping.",
      },
      {
        title: "Pickup Addresses",
        href: "/settings/pickup-addresses",
        description: "Manage all your pickup addresses here",
      },
      { title: "Recipients / Customers", href: "/settings/recipients", description: "Manage reusable delivery contacts and addresses." },
      { title: "Weight Dimensions", href: "/settings/weight-dimensions", description: "Set package sizes for your common weight slabs." },
      {
        title: "Billing & GSTIN",
        href: "/settings/billing-preferences",
        description: "Add your billing address or set up GSTIN invoicing.",
      },
      {
        title: "Labels",
        href: "/settings/label-configuration",
        description: "Choose the suitable label format for your company",
      },
      {
        title: "Invoice Settings",
        href: "/settings/invoice-preferences",
        description: "Choose the suitable invoice format for your company",
      },
      {
        title: "Password & Login Security",
        href: "/settings/change-password",
        description:
          "Manage and update your account password & Login Security here.",
      },
    ],
  },
  {
    title: "International Shipping",
    items: [
      {
        title: "International KYC",
        href: "/settings/international/kyc",
        description:
          "Update the organizational details and documents entered which are necessary for International logistics",
      },
      {
        title: "Courier Partners",
        href: "/settings/international/carriers",
        description:
          "View the courier partners for your International logistics",
      },
      {
        title: "Order Preferences",
        href: "/settings/international/preferences",
        description:
          "Pre-select your order preferences like shipment purpose, currency, etc , which will be auto-applied to all orders.",
      },
      {
        title: "International Taxes",
        href: "/settings/international/taxes",
        description:
          "Manage your international tax services, such as IOSS and EORI numbers, which will be auto-applied to all orders.",
      },
      {
        title: "International Documents",
        href: "/settings/international/documents",
        description:
          "Upload any additional documents required for processing international shipments.",
      },
      {
        title: "International Bank Account",
        href: "/settings/international/bank",
        description: "Add bank account details for international shipping.",
      },
    ],
  },
  {
    title: "Seller Remittance",
    items: [
      {
        title: "Bank Details",
        href: "/settings/bank-details",
        description:
          "Add bank account details where you want your COD to be remitted.",
      },
    ],
  },
  {
    title: "Courier Management",
    items: [
      {
        title: "Courier Priority",
        href: "/settings/courier-priority",
        description:
          "Set your courier priority ranking on basis of which they will be assigned to orders during bulk courier assignment",
      },
      {
        title: "Courier Selection",
        href: "/settings/courier-selection",
        description:
          "Activate or deactivate couriers, and block/unblock RTO or ODA pincodes for individual couriers",
      },
      {
        title: "Courier Rules",
        href: "/settings/courier-rules",
        description:
          "Gain more shipping control by creating custom courier rules which will be auto-applied during bulk shipments",
      },
      {
        title: "Courier Activity Logs",
        href: "/settings/courier-activity-logs",
        description: "Records of courier activation & deactivation actions",
      },
      {
        title: "Courier Auto Assignment",
        href: "/settings/courier-auto-assignment",
        description:
          "Automatically assign orders to couriers based on your preferences",
      },
      {
        title: "Pincode Block List",
        href: "/settings/pincode-block-list",
        description:
          "Block delivery to specific pincodes across all orders and shipments",
      },
    ],
  },
  {
    title: "Additional Settings",
    items: [
      {
        title: "Manage Users",
        href: "/settings/user-management",
        description:
          "Create users & give them WOW access for selected functions based on their roles",
      },
      {
        title: "Notifications",
        href: "/settings/notifications",
        description: "Choose the business notifications you want to receive.",
      },
    ],
  },
];
export function settingsCategory(path: string) {
  return (
    sellerSettingsGroups.find((g) => g.items.some((i) => i.href === path)) ||
    sellerSettingsGroups.find((g) => g.title === "Additional Settings")!
  );
}
