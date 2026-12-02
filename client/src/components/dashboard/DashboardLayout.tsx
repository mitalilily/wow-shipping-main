import { useAuth } from "@/contexts/AuthContext";
import { Link } from "react-router-dom";
import { DemoWorkspace } from "@/pages/demo/DemoWorkspace";
import { ShippingScene } from "@/components/common/ShippingScene";
import { useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { ConfigProvider } from "antd";
import { Sidebar } from "./Sidebar";
import { DashboardHeader } from "./DashboardHeader";
import { useTheme } from "@/contexts/ThemeContext";
import { getThemeVarsStyle, getAntdTheme } from "@/theme";

export function DashboardLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const { mode } = useTheme();

  const { pathname } = useLocation();
  const { user } = useAuth();
  const preserved = pathname === "/home" || pathname === "/analytics";
  const international =
    pathname.startsWith("/international") ||
    pathname.startsWith("/settings/international") ||
    pathname.includes("international-");
  return (
    <ConfigProvider
      theme={
        preserved
          ? getAntdTheme(mode)
          : {
              ...getAntdTheme("light"),
              token: {
                ...getAntdTheme("light").token,
                colorPrimary: "#0875c8",
                fontFamily: "Manrope, Arial, sans-serif",
              },
            }
      }
    >
      <div
        className={`min-h-screen bg-background flex ${preserved ? "" : "wow-workspace"} ${user?.isDemo ? "demo-shell" : ""}`}
        style={getThemeVarsStyle(mode)}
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
            className={`flex-1 overflow-y-auto p-4 sm:p-6 ${user?.isDemo && !preserved ? "demo-fitted" : ""}`}
          >
            {!preserved && (
              <div className="wow-workspace-brand">
                <span>DOMESTIC & INTERNATIONAL SHIPPING</span>
                <ShippingScene compact />
              </div>
            )}
            {(!preserved || user?.isDemo) &&
              (user?.isDemo ||
                pathname.startsWith("/international") ||
                pathname.startsWith("/settings/international") ||
                pathname.includes("international-")) && (
                <div className="wow-notice wow-demo-banner">
                  <strong>DEMO WORKSPACE</strong> Preview the future courier
                  flow. Rates and tracking are illustrative; no shipment or
                  payment is made.{" "}
                  {user?.isDemo && (
                    <Link to="/settings/international/kyc">Try sample KYC</Link>
                  )}
                </div>
              )}
            {user?.isDemo && !preserved && !international ? (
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
