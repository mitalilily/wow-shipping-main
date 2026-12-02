import {
  Bell,
  Building2,
  KeyRound,
  ShieldCheck,
  Landmark,
  Users,
  MapPin,
  CreditCard,
  Tag,
  Link2,
  Webhook,
  ListOrdered,
  // Code2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export interface SettingsItem {
  title: string;
  description: string;
  icon: LucideIcon;
  href: string;
}

export interface SettingsSection {
  title: string;
  items: SettingsItem[];
}

export const settingsSections: SettingsSection[] = [
  { title: "International Shipping", items: [
    { title: "International KYC", description: "Company details and export compliance documents", icon: ShieldCheck, href: "/settings/international/kyc" },
    { title: "Courier Partners", description: "Your assigned international couriers", icon: Building2, href: "/settings/international/carriers" },
    { title: "Order Preferences", description: "Shipment purpose, currency and customs clauses", icon: ListOrdered, href: "/settings/international/preferences" },
    { title: "International Taxes", description: "EORI, IOSS and destination tax identifiers", icon: CreditCard, href: "/settings/international/taxes" },
    { title: "International Documents", description: "Licences and supporting export documents", icon: Tag, href: "/settings/international/documents" },
    { title: "International Bank Account", description: "Bank details for international shipping", icon: Landmark, href: "/settings/international/bank" },
  ] },
  {
    title: "Profile Management",
    items: [
      {
        title: "Company Profile",
        description: "Create your profile for personalized shipping",
        icon: Building2,
        href: "/settings/company-profile",
      },
      {
        title: "Change Password",
        description: "Stay secure, update password",
        icon: KeyRound,
        href: "/settings/change-password",
      },
      {
        title: "KYC Details",
        description: "Your KYC information kept safe for your reference",
        icon: ShieldCheck,
        href: "/settings/kyc",
      },
      {
        title: "Bank Details",
        description: "Check your bank account information here",
        icon: Landmark,
        href: "/settings/bank-details",
      },
      {
        title: "User Management",
        description: "Add users or teams and grant them access with ease",
        icon: Users,
        href: "/settings/user-management",
      },
      {
        title: "Notifications",
        description: "Choose how and when you receive alerts",
        icon: Bell,
        href: "/settings/notifications",
      },
    ],
  },
  {
    title: "Shipment Settings",
    items: [
      {
        title: "Manage Pickup Addresses",
        description: "Add multiple pickup locations and manage them easily",
        icon: MapPin,
        href: "/settings/pickup-addresses",
      },
      // {
      //   title: "Invoice Preferences",
      //   description: "Set printer type, logo, signature & more",
      //   icon: FileText,
      //   href: "/settings/invoice-preferences",
      // },
      {
        title: "Billing Preferences",
        description: "Set invoice frequency and automation settings",
        icon: CreditCard,
        href: "/settings/billing-preferences",
      },
      {
        title: "Label Configuration",
        description: "Configure your label fields with a live preview",
        icon: Tag,
        href: "/settings/label-configuration",
      },
      {
        title: "Courier Priority",
        description: "Choose which serviceable courier is selected first for your drafts",
        icon: ListOrdered,
        href: "/settings/courier-priority",
      },
    ],
  },
  {
    title: "Setup & Manage",
    items: [
      {
        title: "Channels",
        description: "Connect your WooCommerce or Shopify store to sync orders",
        icon: Link2,
        href: "/channels",
      },
      {
        title: "Webhooks",
        description: "Push every shipment status change to your system",
        icon: Webhook,
        href: "/settings/webhooks",
      },
    ],
  },
  // {
  //   title: "More setup",
  //   items: [
  //     {
  //       title: "Courier Priority",
  //       description: "Prioritise speed, cost, performance or custom needs",
  //       icon: ListOrdered,
  //       href: "/settings/courier-priority",
  //     },
  //     {
  //       title: "API Integration",
  //       description: "Manage API keys and webhook subscriptions",
  //       icon: Code2,
  //       href: "/settings/api-integration",
  //     },
  //   ],
  // },
];
