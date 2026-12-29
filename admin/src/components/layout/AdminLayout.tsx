import { Suspense, useState } from "react";
import { Outlet } from "react-router-dom";
import Sidebar from "./Sidebar";
import AdminHeader from "./AdminHeader";
import { useTheme } from "@/contexts/ThemeContext";
import { getThemeVarsStyle } from "@/theme";

export default function AdminLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const { mode } = useTheme();

  return (
    <div
      className="portal-shell bg-background flex"
      style={getThemeVarsStyle(mode)}
      data-theme={mode}
    >
      <Sidebar
        mobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
        collapsed={sidebarCollapsed}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <AdminHeader
          onMobileMenuOpen={() => setMobileOpen(true)}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
        />
        <main className="portal-main">
          <Suspense fallback={<p role="status" className="p-4 text-sm">Loading page...</p>}><Outlet /></Suspense>
        </main>
        <footer className="portal-footer">© {new Date().getFullYear()} WOW SHIPPINGS. All Rights Reserved.</footer>
      </div>
    </div>
  );
}
