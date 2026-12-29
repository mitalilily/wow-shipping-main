import { Suspense, useState, type CSSProperties } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { ConfigProvider } from "antd";
import { Sidebar } from "./Sidebar";
import { DashboardHeader } from "./DashboardHeader";
import { getThemeVarsStyle, getAntdTheme, lightColors } from "@/theme";
import { useAuth } from "@/contexts/AuthContext";
import { authApi } from "@/lib/authApi";

export function DashboardLayout() {
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const mode = "light" as const;

  const { pathname } = useLocation();
  if (
    [
      "/billings",
      "/reports",
      "/tools/pincode-zone-mapping",
      "/tools/bulk-action",
      "/radar-dashboard",
    ].some((path) => pathname === path || pathname.startsWith(`${path}/`))
  )
    return <Navigate to="/home" replace />;
  return (
    <ConfigProvider
      theme={{
        ...getAntdTheme("light"),
        token: {
          ...getAntdTheme("light").token,
          colorPrimary: lightColors.primary,
          fontFamily: "Manrope, system-ui, sans-serif",
          fontSize: 14,
          borderRadius: 12,
          borderRadiusLG: 20,
          controlHeight: 42,
          colorBgLayout: "#f5f7fc",
          colorBorder: "#cad6e6",
          colorText: "#18263c",
          colorTextSecondary: "#43536c",
          colorTextPlaceholder: "#65748b",
        },
      }}
    >
      <div
        className="min-h-screen bg-background flex wow-workspace seller-shell seller-studio"
        style={
          {
            ...getThemeVarsStyle(mode),
            "--color-bg": "#f5f7fc",
            "--color-text-secondary": "#43536c",
            "--color-text-tertiary": "#52627a",
            "--color-border": "#cad6e6",
            "--color-border-light": "#d6dfec",
            "--color-accent": "#a9460b",
            "--color-accent-hover": "#8a3808",
            "--color-success": "#08745b",
            "--color-danger": "#bb2b40",
          } as CSSProperties
        }
        data-theme={mode}
      >
        <Sidebar
          mobileOpen={mobileOpen}
          onMobileClose={() => setMobileOpen(false)}
          collapsed={sidebarCollapsed}
        />

        <div className="flex-1 flex flex-col min-w-0">
          {user?.adminView && <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-100 px-5 py-2 text-sm font-semibold text-amber-950">
            <span>Admin view · {user.name || user.sellerCode || "Seller"}</span>
            <button type="button" className="rounded-lg border border-amber-600 bg-white px-3 py-1 text-amber-950 hover:bg-amber-50" onClick={async () => {
              try { await authApi.exitAdminView(); } finally {
                window.close();
                if (!window.closed) window.location.replace(window.location.hostname.startsWith("app.") ? window.location.origin.replace("app.", "admin.") : "/signup");
              }
            }}>Exit seller view</button>
          </div>}
          <DashboardHeader
            onMobileMenuOpen={() => setMobileOpen(true)}
            sidebarCollapsed={sidebarCollapsed}
            onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
          />
          <main
            id="seller-main"
            className="studio-main flex-1 overflow-y-auto p-4 sm:p-6"
          >
            <Suspense fallback={<p role="status" className="p-4 text-sm">Loading page...</p>}><Outlet /></Suspense>
          </main>
        </div>
      </div>
    </ConfigProvider>
  );
}
