import {
  AlertTriangle, Bell,
  BadgeCheck,
  BarChart3,
  BookOpen,
  Calculator,
  Coins,
  CreditCard,
  FileText,
  HelpCircle,
  LayoutDashboard,
  MapPin, Mail,
  PackageOpen,
  PenSquare,
  PenTool,
  ReceiptIndianRupee,
  ScrollText,
  Search,
  Star,
  Truck,
  Undo2,
  UserCircle2,
  UserCog,
  Users,
  Wallet,
  Wrench,
  Scale,
  Webhook,
  type LucideIcon
} from "lucide-react";

export interface NavItem {
  label: string;
  path: string;
  icon: LucideIcon;
  /** When set, only users with this role see the entry. Default: visible to all admins. */
  requiresRole?: "superadmin";
  /**
   * Staff-admin permission needed to open the page. Superadmins always pass.
   * Keep in sync with the route guard in server/src/routes — hiding a menu the
   * API rejects is what stops the panel firing 403s at itself.
   */
  requiresPermission?: string;
}

export interface NavGroup {
  label: string;
  icon: LucideIcon;
  items: NavItem[];
  /** When set, only users with this role see the group. */
  requiresRole?: "superadmin";
  requiresPermission?: string;
}

export type SidebarEntry = NavItem | NavGroup;

function isGroup(entry: SidebarEntry): entry is NavGroup {
  return "items" in entry;
}

export { isGroup };

/**
 * Sidebar groups, organized by user task instead of internal data model.
 *
 * Sequence runs from "most-frequent daily work" to "rare admin / setup":
 *   1. Dashboard          — first thing they see
 *   2. Order Management   — day-to-day order work (Orders, NDR, RTO, Tracking)
 *   3. Sellers            — managing seller accounts (Sellers, Plans*, Team Members*)
 *   4. Support            — tickets (sits with seller-facing daily work)
 *   5. Finance            — money flows (Invoices, COD Remittance, Wallet)
 *   6. Insights           — Reports, Activity Log*
 *   7. Tools              — utilities (Rate Calculator)
 *   8. Configuration*     — platform setup (couriers, pricing, plans, serviceability)
 *   9. Marketing*         — Blogs
 *   10. Settings          — Account / Notifications
 *
 * Items marked * are superadmin-only.
 */
export const sidebarConfig: SidebarEntry[] = [
  { label: "International Shipping", path: "/international", icon: Truck, requiresRole: "superadmin" },
  { label: "Dashboard", path: "/", icon: LayoutDashboard },

  {
    label: "Order Management",
    icon: PackageOpen,
    items: [
      { label: "Orders", path: "/orders", icon: PackageOpen },
      { label: "Create / Bulk Orders", path: "/orders/create", icon: PackageOpen, requiresPermission:"order.update_status" },
      { label: "Failed Deliveries (NDR)", path: "/ops/ndr", icon: AlertTriangle },
      { label: "Returns (RTO)", path: "/ops/rto", icon: Undo2 },
      { label: "Order Tracking", path: "/order-tracking", icon: Search },
    ],
  },

  {
    label: "Sellers",
    icon: Users,
    items: [
      { label: "Sellers", path: "/users-management", icon: Users },
      { label: "Plans", path: "/plans", icon: Star, requiresRole: "superadmin" },
      { label: "Team Members", path: "/team-members", icon: UserCog, requiresRole: "superadmin" },
    ],
  },

  { label: "Support", path: "/support-tickets", icon: HelpCircle },
  { label: "Recipients / Customers", path: "/recipients", icon: Users },
  { label: "Warehouses", path: "/warehouses", icon: MapPin },
  { label: "Pickup Requests", path: "/pickup-requests", icon: Truck },
  { label: "Contact Enquiries", path: "/contact-enquiries", icon: Mail, requiresRole: "superadmin" },
  { label: "Webhook Deliveries", path: "/webhooks", icon: Webhook, requiresRole: "superadmin" },
  {
    label: "Finance",
    icon: ReceiptIndianRupee,
    items: [
      { label: "Invoices", path: "/billing-invoices", icon: ReceiptIndianRupee, requiresPermission: "invoice.view" },
      { label: "COD Remittance", path: "/cod-remittance", icon: Wallet, requiresPermission: "codremittance.view" },
      { label: "Prepaid Credit", path: "/credit-billing", icon: CreditCard, requiresPermission: "codremittance.view" },
      { label: "Wallet", path: "/wallet", icon: Coins, requiresPermission: "wallet.view" },
      { label: "Recharge Requests", path: "/recharge-requests", icon: CreditCard, requiresPermission: "wallet.view" },
    ],
  },
  {
    label: "Insights",
    icon: BarChart3,
    items: [
      { label: "Reports", path: "/reports", icon: FileText, requiresPermission: "report.preview" },
      { label: "Activity Log", path: "/activity-log", icon: ScrollText, requiresRole: "superadmin" },
    ],
  },
  { label: "Rate Calculator", path: "/rate-calculator", icon: Calculator },
  {
    label: "Dispute Management",
    icon: Scale,
    items: [
      { label: "Weight Discrepancies", path: "/weight-discrepancies", icon: Scale, requiresPermission: "weight.view" },
      { label: "Weight Freeze", path: "/weight-freezes", icon: Scale, requiresPermission: "weight.view" },
    ],
  },
  {
    label: "Configuration",
    icon: Wrench,
    requiresRole: "superadmin",
    items: [
      { label: "Couriers", path: "/couriers", icon: Truck },
      { label: "Courier Brands", path: "/courier-brands", icon: BadgeCheck },
      { label: "Service Providers", path: "/service-providers", icon: Wrench },
      { label: "Serviceability", path: "/serviceability", icon: MapPin },
      { label: "B2C Pricing", path: "/pricing/b2c", icon: CreditCard },
      { label: "B2B Pricing", path: "/pricing/b2b", icon: CreditCard },
    ],
  },

  {
    label: "Marketing",
    icon: PenTool,
    requiresRole: "superadmin",
    items: [
      { label: "All Blogs", path: "/blogs", icon: BookOpen },
      { label: "Create Blog", path: "/create-blog", icon: PenSquare },
    ],
  },

  {
    label: "Settings",
    icon: UserCircle2,
    items: [
      { label: "My Account", path: "/account", icon: UserCircle2 },
      { label: "Operational Settings", path: "/operational-settings", icon: Wrench, requiresRole: "superadmin" },
      { label: "Notifications", path: "/notifications", icon: Bell },
      { label: "Notification Settings", path: "/notifications/settings", icon: Wrench },
    ],
  },
];

/**
 * Filters the sidebar config for the current viewer's role and permissions.
 * Superadmins see everything; a staff admin only sees entries whose
 * `requiresPermission` they hold, so the panel never links to a page the API
 * will refuse.
 *
 * `can` defaults to permissive so callers that only care about roles (and
 * superadmins) behave exactly as before.
 */
export function visibleSidebarConfig(
  isSuperadmin: boolean,
  can: (permission: string) => boolean = () => true,
): SidebarEntry[] {
  const allowed = (entry: { requiresRole?: "superadmin"; requiresPermission?: string }) => {
    if (entry.requiresRole === "superadmin" && !isSuperadmin) return false;
    if (entry.requiresPermission && !isSuperadmin && !can(entry.requiresPermission)) return false;
    return true;
  };

  return sidebarConfig
    .filter(allowed)
    .map((entry) => (isGroup(entry) ? { ...entry, items: entry.items.filter(allowed) } : entry))
    .filter((entry) => !isGroup(entry) || entry.items.length > 0);
}

/** Find the label of the currently active nav item */
export function getActiveLabel(pathname: string): string {
  for (const entry of sidebarConfig) {
    if (isGroup(entry)) {
      for (const item of entry.items) {
        if (pathname === item.path) return item.label;
      }
    } else {
      if (entry.path === "/" && pathname === "/") return entry.label;
      if (entry.path !== "/" && pathname.startsWith(entry.path)) return entry.label;
    }
  }
  return "Dashboard";
}
