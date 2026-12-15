import { useAuth } from "@/contexts/AuthContext";
import { DemoWorkspace } from "@/pages/demo/DemoWorkspace";
import { useState, type CSSProperties } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { ConfigProvider } from "antd";
import { Sidebar } from "./Sidebar";
import { DashboardHeader } from "./DashboardHeader";
import { getThemeVarsStyle, getAntdTheme, lightColors } from "@/theme";

export function DashboardLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const mode = "light" as const;

  const { pathname } = useLocation();
  const { user } = useAuth();
  const preserved = pathname === "/home" || pathname === "/analytics";
  const international =
    pathname.startsWith("/international") ||
    pathname.startsWith("/settings/international") ||
    pathname.includes("international-");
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
        className={`min-h-screen bg-background flex wow-workspace seller-shell seller-studio ${user?.isDemo ? "demo-shell" : ""}`}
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
          <DashboardHeader
            onMobileMenuOpen={() => setMobileOpen(true)}
            sidebarCollapsed={sidebarCollapsed}
            onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
          />
          <main
            id="seller-main"
            className={`studio-main flex-1 overflow-y-auto p-4 sm:p-6 ${user?.isDemo && !preserved ? "demo-fitted" : ""}`}
          >
            {(!preserved || user?.isDemo) &&
              (user?.isDemo ||
                pathname.startsWith("/international") ||
                pathname.startsWith("/settings/international") ||
                pathname.includes("international-")) && (
                <div className="sr-only" role="status">
                  <strong>Demo workspace</strong>
                  <span>
                    Sample data · Virtual credits · Live courier booking
                    disabled
                  </span>
                </div>
              )}
            {user?.isDemo &&
            !preserved &&
            !international &&
            pathname !== "/notifications" ? (
              <DemoWorkspace key={pathname} />
            ) : (
              <Outlet />
            )}
          </main>
        </div>
      </div>
    </ConfigProvider>
  );
}
