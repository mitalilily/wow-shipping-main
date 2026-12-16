import {
  LayoutDashboard,
  Package,
  CreditCard,
  Wallet,
  Users,
  UserCog,
  Warehouse,
  Truck,
  Mail,
  LifeBuoy,
  FileText,
  Settings,
  Scale,
  MapPin,
  type LucideIcon,
} from "lucide-react";
type Visibility = {
  requiresRole?: "superadmin";
  requiresPermission?: string;
  section?: string;
};
export interface NavItem extends Visibility {
  label: string;
  path: string;
  icon: LucideIcon;
}
export interface NavGroup extends Visibility {
  label: string;
  icon: LucideIcon;
  items: NavItem[];
}
export type SidebarEntry = NavItem | NavGroup;
export function isGroup(entry: SidebarEntry): entry is NavGroup {
  return "items" in entry;
}
const item = (
  label: string,
  path: string,
  icon: LucideIcon,
  permission?: string,
): NavItem => ({ label, path, icon, requiresPermission: permission });
export const sidebarConfig: SidebarEntry[] = [
  { ...item("Dashboard", "/", LayoutDashboard), section: "MAIN" },
  {
    label: "Shipment Booking",
    icon: Package,
    section: "MAIN",
    items: [
      item("Domestic Orders", "/orders", Package),
      { ...item("Book International Shipment", "/international/bookings/create", Package), requiresRole: "superadmin" },
      { ...item("Track Shipments", "/order-tracking", Truck) },
      { ...item("International Tracking", "/international/tracking", Truck), requiresRole: "superadmin" },
      { ...item("International Orders", "/orders/international", Truck), requiresRole: "superadmin" },
      { ...item("International Bulk Upload", "/international/bulk-upload", Package), requiresRole: "superadmin" },
      item(
        "Bulk Orders",
        "/orders/bulk-create",
        Package,
        "order.update_status",
      ),
      item("NDR Orders", "/ops/ndr", Truck),
      item(
        "Weight Discrepancies",
        "/weight-discrepancies",
        Scale,
        "weight.view",
      ),
    ],
  },
  {
    label: "Rate Card",
    icon: CreditCard,
    section: "OPERATIONS",
    requiresRole: "superadmin",
    items: [
      item("Couriers", "/couriers", Truck),
      item("Service Providers / Credentials", "/service-providers", Settings),
      item("Courier Brands", "/courier-brands", Truck),
      item("Serviceability / PIN Codes", "/serviceability", MapPin),
      item("B2C Pricing", "/pricing/b2c", CreditCard),
      item("B2B Pricing", "/pricing/b2b", CreditCard),
      item("International Pricing", "/pricing/international", CreditCard),
    ],
  },
  {
    label: "Remittance Management",
    icon: Wallet,
    section: "OPERATIONS",
    items: [
      item("COD Remittance", "/cod-remittance", Wallet, "codremittance.view"),
      item(
        "COD Payout",
        "/cod-remittance?status=remitted",
        Wallet,
        "codremittance.view",
      ),
      item(
        "Prepaid Credit",
        "/credit-billing",
        CreditCard,
        "codremittance.view",
      ),
      item("Wallet", "/wallet", Wallet, "wallet.view"),
    ],
  },
  {
    ...item("Recipient/Customer", "/recipients", Users),
    section: "MANAGEMENT",
  },
  {
    label: "Seller Onboarding",
    icon: Users,
    section: "MANAGEMENT",
    items: [
      item("Pending Clients", "/users-management?tab=not_onboarded", Users),
      item("Approve Clients", "/users-management?tab=verified", Users),
      item("KYC Request", "/users-management?tab=pending_kyc", Users),
      {
        ...item("Plan Management", "/plans", CreditCard),
        requiresRole: "superadmin",
      },
    ],
  },
  {
    label: "Staff Management",
    icon: UserCog,
    section: "MANAGEMENT",
    requiresRole: "superadmin",
    items: [
      item("Roles", "/staff-roles", UserCog),
      item("Staff", "/team-members", Users),
    ],
  },
  { ...item("Warehouse", "/warehouses", Warehouse), section: "MANAGEMENT" },
  {
    ...item("Pickup Request", "/pickup-requests", Truck),
    section: "MANAGEMENT",
  },
  {
    ...item("Contact Form Details", "/contact-enquiries", Mail),
    section: "MANAGEMENT",
    requiresRole: "superadmin",
  },
  {
    ...item("Ticket Request", "/support-tickets", LifeBuoy),
    section: "INSIGHTS",
  },
  {
    ...item("Recharge Requests", "/recharge-requests", Wallet, "wallet.view"),
    section: "INSIGHTS",
  },
  {
    label: "Report",
    icon: FileText,
    section: "INSIGHTS",
    requiresPermission: "report.preview",
    items: [
      item("Order Report", "/reports?report=orders", FileText),
      item("User Wise Report", "/reports?report=user_wise", FileText),
      item("My Shipping Summary", "/reports?report=shipping_summary", FileText),
      item("Recharge History", "/reports?report=recharge_history", FileText),
      item(
        "Shipping Charge Report",
        "/reports?report=shipping_charges",
        FileText,
      ),
      item(
        "Billing Invoice Report",
        "/reports?report=table%3Abilling_invoices",
        FileText,
      ),
    ],
  },
  {
    label: "Setting",
    icon: Settings,
    section: "INSIGHTS",
    requiresRole: "superadmin",
    items: [
      item(
        "General Setting",
        "/operational-settings?setting=general",
        Settings,
      ),
      item(
        "Label Preference",
        "/operational-settings?setting=labels",
        Settings,
      ),
      item("COD Settings / Plans", "/plans", CreditCard),
      item(
        "WhatsApp Settings",
        "/operational-settings?setting=whatsapp",
        Settings,
      ),
      item(
        "Status Mapping",
        "/operational-settings?setting=status_mapping",
        Settings,
      ),
      item(
        "Default Weight Dimensions",
        "/operational-settings?setting=dimensions",
        Settings,
      ),
      item("International KYC & Documents", "/international", Truck),
      item("Activity Log", "/activity-log", FileText),
    ],
  },
];
export function visibleSidebarConfig(
  isSuperadmin: boolean,
  can: (permission: string) => boolean = () => true,
): SidebarEntry[] {
  const allowed = (entry: Visibility) =>
    (!entry.requiresRole || isSuperadmin) &&
    (!entry.requiresPermission ||
      isSuperadmin ||
      can(entry.requiresPermission));
  return sidebarConfig
    .filter(allowed)
    .map((entry) =>
      isGroup(entry) ? { ...entry, items: entry.items.filter(allowed) } : entry,
    )
    .filter((entry) => !isGroup(entry) || entry.items.length > 0);
}
export function navIsActive(
  path: string,
  pathname: string,
  search = "",
): boolean {
  const target = new URL(path, "https://wow.invalid");
  if (target.pathname !== pathname) return false;
  const query = new URLSearchParams(search);
  return (
    [...target.searchParams].every(
      ([key, value]) => query.get(key) === value,
    ) &&
    (!!target.search ||
      !(target.pathname === "/cod-remittance" && query.has("status")))
  );
}
export function getActiveLabel(pathname: string, search = ""): string {
  for (const entry of sidebarConfig)
    for (const link of isGroup(entry) ? entry.items : [entry])
      if (navIsActive(link.path, pathname, search)) return link.label;
  if (pathname === "/orders/create") return "Create Order";
  if (pathname.startsWith("/orders/")) return "Order Details";
  return "Admin Panel";
}
