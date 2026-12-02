import {
  Home,
  ShoppingCart,
  LayoutDashboard,
  BarChart3,
  ReceiptIndianRupee,
  ArrowLeftRight,
  Briefcase,
  Settings,
  HelpCircle,
  Plus,
  Building2,
  UserRound,
  PackageX,
  RotateCcw,
  Wallet,
  HandCoins,
  FileText,
  Calculator,
  Search,
  CreditCard,
  Store,
  Scale,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { DRAFT_ORDERS_ROUTE } from "@/lib/ordersConfig";

export interface NavChildItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Render as a CTA button instead of a link */
  isAction?: boolean;
  requiresPermission?: string;
}

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  children?: NavChildItem[];
  requiresPermission?: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const navGroups: NavGroup[] = [
  {
    label: "Main",
    items: [
      { label: "Home", href: "/home", icon: Home },
      {
        label: "Orders",
        href: "/orders",
        icon: ShoppingCart,
        requiresPermission: "orders.view",
        children: [
          { label: "Create Order", href: "/orders/create", icon: Plus, isAction: true, requiresPermission: "orders.create" },
          // Drafts, not "All Orders" — the full list is one click away on the
          // parent "Orders" entry, and drafts are what a seller comes back to
          // finish. Its own route, so switching between these is just navigation.
          { label: "Draft Orders", href: DRAFT_ORDERS_ROUTE, icon: FileText, requiresPermission: "orders.view" },
          { label: "B2B Orders", href: "/orders/b2b", icon: Building2, requiresPermission: "orders.b2b" },
          { label: "B2C Orders", href: "/orders/b2c", icon: UserRound, requiresPermission: "orders.b2c" },
        ],
      },
      // Connecting a store is the first thing a new seller does and the thing
      // they come back to when sync breaks — it does not belong three clicks
      // deep under Settings. /settings/integrations still resolves here for
      // old links and the Shopify return trip.
      { label: "Channels", href: "/channels", icon: Store, requiresPermission: "channels.view" },
    ],
  },
  {
    label: "Analytics",
    items: [
      { label: "Dashboard", href: "/analytics", icon: LayoutDashboard, requiresPermission: "analytics.view" },
      { label: "Reports", href: "/reports", icon: BarChart3, requiresPermission: "reports.view" },
    ],
  },
  {
    label: "Finance",
    items: [
      { label: "Wallet", href: "/wallet", icon: Wallet, requiresPermission: "wallet.view" },
      { label: "COD Remittance", href: "/cod-remittance", icon: HandCoins, requiresPermission: "cod.view" },
      { label: "Billings", href: "/billings", icon: ReceiptIndianRupee, requiresPermission: "billing.view" },
      // { label: "Reconciliation", href: "/reconciliation", icon: Scale },
    ],
  },
  {
    label: "Dispute Management",
    items: [
      { label: "Weight Discrepancies", href: "/weight-discrepancies", icon: Scale, requiresPermission: "orders.view" },
      { label: "Weight Freeze", href: "/weight-freezes", icon: Scale, requiresPermission: "orders.view" },
    ],
  },
  {
    label: "Other",
    items: [
      {
        label: "Operations",
        href: "/operations",
        icon: ArrowLeftRight,
        children: [
          { label: "NDR", href: "/operations/ndr", icon: PackageX, requiresPermission: "ndr.view" },
          { label: "RTO", href: "/operations/rto", icon: RotateCcw, requiresPermission: "rto.view" },
        ],
      },
      {
        label: "Tools",
        href: "/tools",
        icon: Briefcase,
        requiresPermission: "tools.view",
        children: [
          { label: "Rate Card", href: "/tools/rate-card", icon: CreditCard, requiresPermission: "tools.view" },
          { label: "Rate Calculator", href: "/tools/rate-calculator", icon: Calculator, requiresPermission: "tools.view" },
          { label: "Order Tracking", href: "/tools/order-tracking", icon: Search, requiresPermission: "tools.view" },
        ],
      },
      { label: "Help & Support", href: "/support", icon: HelpCircle, requiresPermission: "support.view" },
    ],
  },
];

export const bottomNavItems: NavItem[] = [
  { label: "Settings", href: "/settings", icon: Settings, requiresPermission: "settings.view" },
];

export function filterSellerNavByPermissions(
  groups: NavGroup[],
  permissions: string[] | undefined,
  teamRole: string | undefined,
): NavGroup[] {
  if (teamRole !== "member" || !permissions || permissions.length === 0) return groups;
  const allowed = new Set(permissions);
  const canSee = (permission?: string) => !permission || allowed.has(permission);

  return groups
    .map((group) => ({
      ...group,
      items: group.items.reduce<NavItem[]>((visibleItems, item) => {
          const children = item.children?.filter((child) => canSee(child.requiresPermission));
          if (!canSee(item.requiresPermission) && (!children || children.length === 0)) {
            return visibleItems;
          }
          visibleItems.push({ ...item, children });
          return visibleItems;
        }, []),
    }))
    .filter((group) => group.items.length > 0);
}

export function filterSellerItemsByPermissions(
  items: NavItem[],
  permissions: string[] | undefined,
  teamRole: string | undefined,
): NavItem[] {
  if (teamRole !== "member" || !permissions || permissions.length === 0) return items;
  const allowed = new Set(permissions);
  return items.filter((item) => !item.requiresPermission || allowed.has(item.requiresPermission));
}

/** Find the label of the currently active nav item */
export function getActiveLabel(pathname: string): string {
  const allItems = [...navGroups.flatMap((g) => g.items), ...bottomNavItems];
  // Check children first for more specific matches
  for (const item of allItems) {
    if (item.children) {
      for (const child of item.children) {
        if (pathname.startsWith(child.href)) return child.label;
      }
    }
  }
  for (const item of allItems) {
    if (item.href === "/home" && pathname === "/home") return item.label;
    if (item.href !== "/home" && pathname.startsWith(item.href)) return item.label;
  }
  return "Home";
}
