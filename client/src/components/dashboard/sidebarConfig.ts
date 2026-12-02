import {
  Home,
  ShoppingCart,
  LayoutDashboard,
  BarChart3,
  ReceiptIndianRupee,
  Briefcase,
  Settings,
  HelpCircle,
  Plus,
  Building2,
  PackageX,
  Wallet,
  HandCoins,
  Calculator,
  Search,
  CreditCard,
  Scale,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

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

export const navGroups: NavGroup[] = [{ label: "", items: [
  { label: "Home", href: "/home", icon: Home },
  { label: "Dashboard", href: "/analytics", icon: LayoutDashboard, requiresPermission: "analytics.view" },
  { label: "Orders", href: "/orders", icon: ShoppingCart, requiresPermission: "orders.view", children: [
    { label: "Orders", href: "/orders", icon: ShoppingCart, requiresPermission: "orders.view" },
    { label: "Add Order", href: "/orders/create", icon: Plus, requiresPermission: "orders.create" },
    { label: "International Orders", href: "/international/orders", icon: Building2, requiresPermission: "orders.view" },
  ] },
  { label: "NDR", href: "/operations/ndr", icon: PackageX, requiresPermission: "ndr.view" },
  { label: "Weight Management", href: "/weight-management", icon: Scale, requiresPermission: "orders.view", children: [
    { label: "Weight Discrepancies", href: "/weight-discrepancies", icon: Scale, requiresPermission: "orders.view" },
    { label: "Weight Freeze", href: "/weight-freezes", icon: Scale, requiresPermission: "orders.view" },
  ] },
  { label: "Tools", href: "/tools", icon: Briefcase, requiresPermission: "tools.view", children: [
    { label: "Rate Calculator", href: "/tools/rate-calculator", icon: Calculator, requiresPermission: "tools.view" },
    { label: "Rate Card", href: "/tools/rate-card", icon: CreditCard, requiresPermission: "tools.view" },
    { label: "International Rate Calculator", href: "/tools/international-rate-calculator", icon: Calculator, requiresPermission: "tools.view" },
    { label: "Order Tracking", href: "/tools/order-tracking", icon: Search, requiresPermission: "tools.view" },
    { label: "International Tracking", href: "/tools/international-tracking", icon: Search, requiresPermission: "tools.view" },
    { label: "Reports", href: "/reports", icon: BarChart3, requiresPermission: "reports.view" },
  ] },
  { label: "Finances", href: "/finances", icon: Wallet, children: [
    { label: "Wallet", href: "/wallet", icon: Wallet, requiresPermission: "wallet.view" },
    { label: "COD Remittance", href: "/cod-remittance", icon: HandCoins, requiresPermission: "cod.view" },
    { label: "Billing", href: "/billings", icon: ReceiptIndianRupee, requiresPermission: "billing.view" },
  ] },
  { label: "Settings", href: "/settings", icon: Settings, requiresPermission: "settings.view" },
  { label: "Help & Support", href: "/support", icon: HelpCircle, requiresPermission: "support.view" },
] }];
export const bottomNavItems: NavItem[] = [];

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
