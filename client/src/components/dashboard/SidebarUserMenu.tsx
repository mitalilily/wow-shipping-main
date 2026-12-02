import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { LogOut, ChevronUp } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { CopyButton } from "@/components/common";

interface SidebarUserMenuProps {
  collapsed?: boolean;
}

export function SidebarUserMenu({ collapsed }: SidebarUserMenuProps) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const handleLogout = async () => {
    setOpen(false);
    await logout();
    navigate("/");
  };

  const initials = user?.name
    ? user.name
        .split(" ")
        .map((w) => w[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : user?.email?.[0]?.toUpperCase() ?? "U";

  if (collapsed) {
    return (
      <div className="relative border-t border-[color:var(--sidebar-border)] p-3 flex flex-col items-center gap-2" ref={menuRef}>
        <button
          onClick={() => setOpen(!open)}
          title={user?.name ?? "User"}
          className="w-8 h-8 rounded-full bg-[var(--sidebar-active-bg)] flex items-center justify-center shrink-0 hover:opacity-90 transition-opacity duration-150"
        >
          <span className="text-xs font-semibold text-[color:var(--sidebar-active-text)]">{initials}</span>
        </button>

        <AnimatePresence>
          {open && (
            <motion.div
              initial={{ opacity: 0, y: 4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              transition={{ duration: 0.15 }}
              className="absolute bottom-full left-2 mb-2 w-36 bg-[var(--sidebar-surface)] border border-[color:var(--sidebar-border)] rounded-lg shadow-lg overflow-hidden z-10"
            >
              <div className="px-3 py-2 border-b border-[color:var(--sidebar-border)]">
                <p className="text-[13px] font-medium text-[color:var(--sidebar-hover-text)] truncate">{user?.name ?? "User"}</p>
                <p className="text-[11px] text-[color:var(--sidebar-item)] truncate">{user?.email ?? user?.phone ?? ""}</p>
                {user?.sellerCode && (
                  <p className="text-[10px] font-mono text-[color:var(--sidebar-item)] truncate mt-0.5">{user.sellerCode}</p>
                )}
              </div>
              <button
                onClick={handleLogout}
                className="flex items-center gap-2 w-full px-3 py-2.5 text-[13px] font-medium text-[color:var(--sidebar-item)] hover:text-red-400 hover:bg-red-500/10 transition-colors duration-150"
              >
                <LogOut className="w-4 h-4" />
                Log out
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  return (
    <div className="relative border-t border-[color:var(--sidebar-border)] p-3" ref={menuRef}>
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2.5 w-full px-2 py-2 rounded-lg hover:bg-[var(--sidebar-hover-bg)] transition-colors duration-150 text-left"
      >
        <div className="w-8 h-8 rounded-full bg-[var(--sidebar-active-bg)] flex items-center justify-center shrink-0">
          <span className="text-xs font-semibold text-[color:var(--sidebar-active-text)]">{initials}</span>
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-[color:var(--sidebar-hover-text)] truncate leading-tight">
            {user?.name ?? "User"}
          </p>
          <p className="text-[11px] text-[color:var(--sidebar-item)] truncate leading-tight">
            {user?.email ?? user?.phone ?? ""}
          </p>
        </div>

        <ChevronUp
          className={`w-3.5 h-3.5 text-[color:var(--sidebar-item-icon)] shrink-0 transition-transform duration-150 ${
            open ? "" : "rotate-180"
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98 }}
            transition={{ duration: 0.15 }}
            className="absolute bottom-full left-3 right-3 mb-2 bg-[var(--sidebar-surface)] border border-[color:var(--sidebar-border)] rounded-lg shadow-lg overflow-hidden z-10"
          >
            {/* The company code lives here so a seller can read it off without
                digging into settings — it is what support asks for first. */}
            {user?.sellerCode && (
              <div className="px-3 py-2 border-b border-[color:var(--sidebar-border)]">
                <p className="text-[10px] uppercase tracking-wide text-[color:var(--sidebar-item)]">Company ID</p>
                <div className="flex items-center gap-0.5 min-w-0">
                  <p className="text-[12px] font-mono text-[color:var(--sidebar-hover-text)] truncate">{user.sellerCode}</p>
                  <CopyButton text={user.sellerCode} title="Copy company ID" />
                </div>
              </div>
            )}
            <button
              onClick={handleLogout}
              className="flex items-center gap-2 w-full px-3 py-2.5 text-[13px] font-medium text-[color:var(--sidebar-item)] hover:text-red-400 hover:bg-red-500/10 transition-colors duration-150"
            >
              <LogOut className="w-4 h-4" />
              Log out
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
