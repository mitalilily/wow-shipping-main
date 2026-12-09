import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { SidebarNavGroup } from "./SidebarNavGroup";
import { AppLogo } from "@/components/common/AppLogo";
import { SidebarNavItem } from "./SidebarNavItem";
import {
  navGroups,
  bottomNavItems,
  filterSellerItemsByPermissions,
  filterSellerNavByPermissions,
} from "./sidebarConfig";
import { sidebarVars } from "@/theme";
import { useAuth } from "@/contexts/AuthContext";
import { Link } from "react-router-dom";
import { Plus, Headphones, Sparkles } from "lucide-react";

interface SidebarProps {
  mobileOpen: boolean;
  onMobileClose: () => void;
  collapsed: boolean;
}

function SidebarContent({
  collapsed,
  onItemClick,
}: {
  collapsed?: boolean;
  onItemClick?: () => void;
}) {
  const { user } = useAuth();
  const visibleGroups = filterSellerNavByPermissions(
    navGroups,
    user?.permissions,
    user?.teamRole,
  );
  const visibleBottomItems = filterSellerItemsByPermissions(
    bottomNavItems,
    user?.permissions,
    user?.teamRole,
  );

  return (
    <>
      <Link to="/orders/create" onClick={onItemClick} className={`studio-nav-create ${collapsed ? "is-compact" : ""}`} title={collapsed ? "Create shipment" : undefined}>
        <Plus size={19} />{!collapsed && <span>Create shipment</span>}
      </Link>
      {/* Scrollable nav groups */}
      <nav
        className={`flex-1 overflow-y-auto px-3 ${collapsed ? "pt-3" : "pt-1"}`}
      >
        {visibleGroups.map((group) => (
          <SidebarNavGroup
            key={group.label}
            label={group.label}
            items={group.items}
            collapsed={collapsed}
            onItemClick={onItemClick}
          />
        ))}
      </nav>

      {/* Bottom pinned items */}
      <div
        className={`border-t border-[color:var(--sidebar-border)] px-3 pt-2 pb-1 shrink-0 space-y-0.5 ${collapsed ? "flex flex-col items-center" : ""}`}
      >
        {visibleBottomItems.map((item) => (
          <SidebarNavItem
            key={item.href}
            label={item.label}
            href={item.href}
            icon={item.icon}
            collapsed={collapsed}
            onClick={onItemClick}
          />
        ))}
      </div>

      {!collapsed && <div className="studio-nav-footer">
        <div className="studio-nav-note"><Sparkles size={17} /><span>Your next chapter,<br /><strong>delivered.</strong></span></div>
        <Link to="/support" onClick={onItemClick}><Headphones size={16} /> Your shipping team</Link>
        {user?.isDemo && <span className="studio-demo-label">Demo workspace · Sample data</span>}
      </div>}
    </>
  );
}

export function Sidebar({
  mobileOpen,
  onMobileClose,
  collapsed,
}: SidebarProps) {
  const [hovered, setHovered] = useState(false);
  const compact = collapsed && !hovered;
  return (
    <>
      {/* Desktop sidebar */}
      <div
        aria-hidden="true"
        className={`studio-sidebar-spacer hidden lg:block shrink-0 ${collapsed ? "is-compact" : ""}`}
      />
      <aside
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocusCapture={() => setHovered(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node))
            setHovered(false);
        }}
        style={{ ...sidebarVars, background: "var(--sidebar-bg)" }}
        className={`studio-sidebar hidden lg:flex flex-col fixed z-40 shrink-0 ${compact ? "is-compact" : ""}`}
      >
        {/* Header */}
        <div
          className={`flex items-center h-14 px-3 border-b border-[color:var(--sidebar-border)] shrink-0 ${compact ? "justify-center" : ""}`}
        >
          <AppLogo
            size="sm"
            showText={!compact}
            label="SELLER WORKSPACE"
            to="/home"
            textClassName="text-white"
          />
        </div>

        <SidebarContent collapsed={compact} />
      </aside>

      {/* Mobile sidebar overlay */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div
              className="fixed inset-0 bg-black/30 z-40 lg:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={onMobileClose}
            />
            <motion.aside
              initial={{ x: -260 }}
              animate={{ x: 0 }}
              exit={{ x: -260 }}
              transition={{ type: "spring", damping: 26, stiffness: 300 }}
              drag="x"
              dragConstraints={{ left: -260, right: 0 }}
              dragElastic={0.1}
              onDragEnd={(_, info) => {
                if (info.offset.x < -80) onMobileClose();
              }}
              style={{ ...sidebarVars, background: "var(--sidebar-bg)" }}
              className="studio-sidebar studio-sidebar-mobile fixed inset-y-0 left-0 w-60 z-50 shadow-xl lg:hidden flex flex-col"
            >
              <div className="flex items-center h-14 px-4 border-b border-[color:var(--sidebar-border)] shrink-0">
                <AppLogo size="sm" to="/home" textClassName="text-white" />
              </div>

              <SidebarContent onItemClick={onMobileClose} />
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
