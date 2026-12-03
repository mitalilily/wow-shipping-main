import { SidebarNavItem } from "./SidebarNavItem";
import type { NavItem } from "./sidebarConfig";

interface SidebarNavGroupProps {
  label: string;
  items: NavItem[];
  collapsed?: boolean;
  onItemClick?: () => void;
}

export function SidebarNavGroup({
  label,
  items,
  collapsed,
  onItemClick,
}: SidebarNavGroupProps) {
  return (
    <div className="seller-nav-group">
      {!collapsed && label && (
        <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[color:var(--sidebar-section)] select-none">
          {label}
        </p>
      )}
      <div className="seller-nav-items">
        {items.map((item) => (
          <SidebarNavItem
            key={item.href}
            label={item.label}
            href={item.href}
            icon={item.icon}
            collapsed={collapsed}
            onClick={onItemClick}
            children={item.children}
          />
        ))}
      </div>
    </div>
  );
}
