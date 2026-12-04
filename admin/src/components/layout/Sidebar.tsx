import { useEffect, useMemo, useState, Fragment } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Check, ChevronRight, LogOut, X } from "lucide-react";
import { visibleSidebarConfig, isGroup, navIsActive } from "./sidebarConfig";
import { AppLogo } from "@/components/common/AppLogo";
import { useAuth } from "@/contexts/AuthContext";
export default function Sidebar({
  mobileOpen,
  onMobileClose,
  collapsed,
}: {
  mobileOpen: boolean;
  onMobileClose: () => void;
  collapsed: boolean;
}) {
  const { pathname, search } = useLocation();
  const { isSuperadmin, can, logout, isLoggingOut } = useAuth();
  const navigate = useNavigate();
  const config = useMemo(
    () => visibleSidebarConfig(isSuperadmin, can),
    [isSuperadmin, can],
  );
  const activeGroup = config.find(
    (entry) =>
      isGroup(entry) &&
      entry.items.some((link) => navIsActive(link.path, pathname, search)),
  )?.label;
  const [open, setOpen] = useState(activeGroup);
  useEffect(() => {
    setOpen(activeGroup);
  }, [activeGroup]);
  return (
    <>
      {mobileOpen && (
        <button
          aria-label="Close navigation"
          className="portal-nav-backdrop"
          onClick={onMobileClose}
        />
      )}
      <aside
        className={`portal-sidebar ${mobileOpen ? "is-mobile-open" : ""} ${collapsed ? "is-collapsed" : ""}`}
      >
        <div className="portal-brand">
          <AppLogo
            size="md"
            textClassName="text-white"
            label="Your logistics partner"
            showText={!collapsed}
          />
          <button
            className="portal-mobile-close"
            onClick={onMobileClose}
            aria-label="Close navigation"
          >
            <X size={18} />
          </button>
        </div>
        <nav className="portal-nav" aria-label="Main navigation">
          {config.map((entry, i) => {
            const Icon = entry.icon;
            const group = isGroup(entry);
            const active = group
              ? entry.items.some((link) =>
                  navIsActive(link.path, pathname, search),
                )
              : navIsActive(entry.path, pathname, search);
            return (
              <Fragment key={entry.label}>
                {entry.section !== config[i - 1]?.section && (
                  <div className="portal-nav-section">{entry.section}</div>
                )}
                {group ? (
                  <>
                    <button
                      title={entry.label}
                      className={`portal-nav-link ${active ? "is-active" : ""}`}
                      onClick={() =>
                        setOpen(open === entry.label ? undefined : entry.label)
                      }
                      aria-expanded={open === entry.label}
                    >
                      <Icon size={16} />
                      <span>{entry.label}</span>
                      <ChevronRight
                        className={open === entry.label ? "is-open" : ""}
                        size={14}
                      />
                    </button>
                    {open === entry.label && (
                      <div className="portal-nav-children">
                        {entry.items.map((link) => (
                          <Link
                            key={link.path + link.label}
                            className={
                              navIsActive(link.path, pathname, search)
                                ? "is-active"
                                : ""
                            }
                            to={link.path}
                            onClick={onMobileClose}
                          >
                            {link.label}
                          </Link>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <Link
                    title={entry.label}
                    to={entry.path}
                    className={`portal-nav-link ${active ? "is-active" : ""}`}
                    onClick={onMobileClose}
                  >
                    <Icon size={16} />
                    <span>{entry.label}</span>
                  </Link>
                )}
              </Fragment>
            );
          })}
          <button
            className="portal-nav-link"
            disabled={isLoggingOut}
            onClick={async () => {
              await logout();
              navigate("/login");
            }}
          >
            <LogOut size={16} />
            <span>Logout</span>
          </button>
        </nav>
        <div className="portal-system-status">
          <span>
            <Check size={18} />
          </span>
          <div>
            <strong>WOW Shipping</strong>
            <small>Logistics command center</small>
          </div>
        </div>
      </aside>
    </>
  );
}
