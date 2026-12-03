import { useState, useRef, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import type { NavChildItem } from "./sidebarConfig";

/**
 * Is `href` the entry the current location is on?
 *
 * Plain hrefs prefix-match, so nested routes (/orders/123) still light up their
 * section. A nav entry that carries a query string shares its pathname with a
 * plain sibling, so the path alone can't tell them apart: every param in the
 * href must match the URL too. No entry needs that today — Drafts became its
 * own route — but the rule stays so adding one back is safe.
 */
function isNavItemActive(
  href: string,
  pathname: string,
  search: string,
): boolean {
  const [path, query] = href.split("?");
  if (!query) return pathname === path || pathname.startsWith(`${path}/`);

  if (pathname !== path) return false;
  const current = new URLSearchParams(search);
  return [...new URLSearchParams(query)].every(
    ([k, v]) => current.get(k) === v,
  );
}

interface SidebarNavItemProps {
  label: string;
  href: string;
  icon: LucideIcon;
  collapsed?: boolean;
  onClick?: () => void;
  children?: NavChildItem[];
}

export function SidebarNavItem({
  label,
  href,
  icon: FallbackIcon,
  collapsed,
  onClick,
  children,
}: SidebarNavItemProps) {
  const { pathname, search } = useLocation();
  const [expanded, setExpanded] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const isExactActive =
    href === "/home" ? pathname === "/home" : pathname === href;
  const isParentActive =
    !isExactActive &&
    href !== "/home" &&
    (pathname.startsWith(href) ||
      children?.some((child) =>
        isNavItemActive(child.href, pathname, search),
      ) ||
      (label === "Orders" && pathname.startsWith("/international/orders")));
  const active = isExactActive || isParentActive;
  const navAssets: Record<string, string> = {
    Home: "homepage",
    Dashboard: "dashboard",
    Orders: "orders",
    NDR: "process_ndr",
    "Weight Management": "weight",
    Tools: "tools",
    Finances: "finances",
    Settings: "settings",
    "Help & Support": "support",
  };
  const Icon = ({ className }: { className?: string }) =>
    navAssets[label] ? (
      <img
        alt=""
        aria-hidden="true"
        className={className}
        width={20}
        height={20}
        src={`/brand/navigation/${navAssets[label]}${active && label !== "Finances" ? "_active" : ""}.svg`}
      />
    ) : (
      <FallbackIcon className={className} />
    );

  // Auto-expand when a child route is active
  useEffect(() => {
    if (children && isParentActive && !collapsed) {
      setExpanded(true);
    }
  }, [children, isParentActive, collapsed]);

  // Close popover on outside click
  useEffect(() => {
    if (!popoverOpen) return;
    const handler = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node)
      ) {
        setPopoverOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [popoverOpen]);

  // No children — simple nav item
  if (!children) {
    return (
      <Link
        to={href}
        onClick={onClick}
        title={collapsed ? label : undefined}
        aria-current={active ? "page" : undefined}
        style={
          active
            ? { boxShadow: "0 6px 16px -4px var(--sidebar-active-glow)" }
            : undefined
        }
        className={`group relative flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium transition-colors duration-150 no-underline ${
          collapsed ? "justify-center" : ""
        } ${
          active
            ? "bg-[var(--sidebar-active-bg)] text-[color:var(--sidebar-active-text)]"
            : "text-[color:var(--sidebar-item)] hover:bg-[var(--sidebar-hover-bg)] hover:text-[color:var(--sidebar-hover-text)]"
        }`}
      >
        <Icon
          className={`w-[18px] h-[18px] shrink-0 transition-colors duration-150 ${
            active
              ? "text-[color:var(--sidebar-active-text)]"
              : "text-[color:var(--sidebar-item-icon)] group-hover:text-[color:var(--sidebar-hover-text)]"
          }`}
        />
        {!collapsed && <span>{label}</span>}
      </Link>
    );
  }

  // ── Collapsed sidebar: icon + popover on click ──
  if (collapsed) {
    return (
      <div className="relative">
        <button
          ref={triggerRef}
          onClick={() => setPopoverOpen((o) => !o)}
          title={label}
          style={
            active
              ? { boxShadow: "0 6px 16px -4px var(--sidebar-active-glow)" }
              : undefined
          }
          className={`group relative flex items-center justify-center w-full px-3 py-2 rounded-lg text-[13px] font-medium transition-colors duration-150 ${
            active
              ? "bg-[var(--sidebar-active-bg)] text-[color:var(--sidebar-active-text)]"
              : "text-[color:var(--sidebar-item)] hover:bg-[var(--sidebar-hover-bg)] hover:text-[color:var(--sidebar-hover-text)]"
          }`}
        >
          <Icon
            className={`w-[18px] h-[18px] shrink-0 transition-colors duration-150 ${
              active
                ? "text-[color:var(--sidebar-active-text)]"
                : "text-[color:var(--sidebar-item-icon)] group-hover:text-[color:var(--sidebar-hover-text)]"
            }`}
          />
        </button>

        <AnimatePresence>
          {popoverOpen && (
            <motion.div
              ref={popoverRef}
              initial={{ opacity: 0, x: -4, scale: 0.97 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: -4, scale: 0.97 }}
              transition={{ duration: 0.15 }}
              className="absolute left-full top-0 ml-2 w-48 bg-[var(--sidebar-surface)] border border-[color:var(--sidebar-border)] rounded-xl shadow-xl z-50 py-1.5 overflow-hidden"
            >
              <p className="px-3 py-1.5 text-[11px] font-semibold text-[color:var(--sidebar-section)] uppercase tracking-wider">
                {label}
              </p>
              {children.map((child) => {
                const ChildIcon = child.icon;
                const childActive = isNavItemActive(
                  child.href,
                  pathname,
                  search,
                );
                if (child.isAction) {
                  return (
                    <Link
                      key={child.href}
                      to={child.href}
                      onClick={() => {
                        setPopoverOpen(false);
                        onClick?.();
                      }}
                      className="flex items-center gap-2.5 mx-1.5 mb-1 px-2.5 py-2 rounded-lg text-[13px] font-semibold text-[color:var(--sidebar-active-text)] bg-[var(--sidebar-active-bg)] hover:opacity-90 transition-opacity no-underline"
                    >
                      <ChildIcon className="w-4 h-4" />
                      {child.label}
                    </Link>
                  );
                }
                return (
                  <Link
                    key={child.href}
                    to={child.href}
                    onClick={() => {
                      setPopoverOpen(false);
                      onClick?.();
                    }}
                    className={`flex items-center gap-2.5 mx-1.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors no-underline ${
                      childActive
                        ? "bg-[var(--sidebar-active-bg)] text-[color:var(--sidebar-active-text)]"
                        : "text-[color:var(--sidebar-item)] hover:bg-[var(--sidebar-hover-bg)] hover:text-[color:var(--sidebar-hover-text)]"
                    }`}
                  >
                    <ChildIcon
                      className={`w-4 h-4 shrink-0 ${childActive ? "text-[color:var(--sidebar-active-text)]" : "text-[color:var(--sidebar-item-icon)]"}`}
                    />
                    {child.label}
                  </Link>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  // ── Expanded sidebar: toggle sub-list ──
  return (
    <div>
      <button
        onClick={() => setExpanded((e) => !e)}
        className={`group relative flex items-center gap-3 w-full px-3 py-2 rounded-lg text-[13px] font-medium transition-colors duration-150 ${
          active
            ? "text-[color:var(--sidebar-hover-text)]"
            : "text-[color:var(--sidebar-item)] hover:bg-[var(--sidebar-hover-bg)] hover:text-[color:var(--sidebar-hover-text)]"
        }`}
      >
        <Icon
          className={`w-[18px] h-[18px] shrink-0 transition-colors duration-150 ${
            active
              ? "text-[color:var(--sidebar-hover-text)]"
              : "text-[color:var(--sidebar-item-icon)] group-hover:text-[color:var(--sidebar-hover-text)]"
          }`}
        />
        <span className="flex-1 text-left">{label}</span>
        <ChevronDown
          className={`seller-nav-chevron w-3.5 h-3.5 text-[color:var(--sidebar-item-icon)] shrink-0 transition-transform duration-200 ${
            expanded ? "rotate-180" : ""
          }`}
        />
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            className="overflow-hidden"
          >
            <div className="seller-nav-children ml-[18px] pl-3 mt-1 mb-1 space-y-0.5">
              {children.map((child) => {
                const ChildIcon = child.icon;
                const childActive = isNavItemActive(
                  child.href,
                  pathname,
                  search,
                );

                if (child.isAction) {
                  return (
                    <Link
                      key={child.href}
                      to={child.href}
                      onClick={onClick}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] font-semibold text-[color:var(--sidebar-active-text)] bg-[var(--sidebar-active-bg)] hover:opacity-90 transition-opacity no-underline"
                    >
                      <ChildIcon className="w-3.5 h-3.5" />
                      {child.label}
                    </Link>
                  );
                }

                return (
                  <Link
                    key={child.href}
                    to={child.href}
                    onClick={onClick}
                    className={`relative flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors no-underline ${
                      childActive
                        ? "bg-[var(--sidebar-active-bg)] text-[color:var(--sidebar-active-text)]"
                        : "text-[color:var(--sidebar-item)] hover:bg-[var(--sidebar-hover-bg)] hover:text-[color:var(--sidebar-hover-text)]"
                    }`}
                  >
                    <ChildIcon
                      className={`w-3.5 h-3.5 shrink-0 ${childActive ? "text-[color:var(--sidebar-active-text)]" : "text-[color:var(--sidebar-item-icon)]"}`}
                    />
                    {child.label}
                  </Link>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
