import { useState, useEffect, useRef } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { Dropdown, Modal } from "antd";
import {
  Search,
  Wallet,
  PlusCircle,
  RefreshCw,
  HelpCircle,
  Zap,
  ChevronDown,
  Menu,
  X,
  Package,
  Command,
  PanelLeftClose,
  PanelLeftOpen,
  ArrowLeft,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useWalletBalance } from "@/queries/useWallet";
import { api } from "@/lib/api";
import { NotificationBell } from "@/components/common/NotificationBell";

export function DashboardHeader({
  onMobileMenuOpen,
  sidebarCollapsed,
  onToggleSidebar,
}: {
  onMobileMenuOpen: () => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
}) {
  const { user, logout } = useAuth(),
    navigate = useNavigate(),
    location = useLocation(),
    wallet = useWalletBalance();
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [rows, setRows] = useState<any[]>([]),
    [busy, setBusy] = useState(false),
    [index, setIndex] = useState(-1);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const previousKey = useRef({ key: "", time: 0 });
  const input = useRef<HTMLInputElement>(null),
    box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
      if (e.key === "Escape") setOpen(false);
      if (
        !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement)?.tagName) &&
        !e.ctrlKey &&
        !e.metaKey
      ) {
        const sequence = previousKey.current.key + e.key.toLowerCase();
        if (Date.now() - previousKey.current.time < 800) {
          const routes: Record<string, string> = {
            gd: "/analytics",
            go: "/orders",
            ao: "/orders/create",
            gc: "/tools/rate-calculator",
          };
          if (routes[sequence]) {
            e.preventDefault();
            navigate(routes[sequence]);
          }
        }
        previousKey.current = { key: e.key.toLowerCase(), time: Date.now() };
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [navigate]);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);
  useEffect(() => {
    let current = true;
    setIndex(-1);
    if (query.length < 2) {
      setRows([]);
      return;
    }
    setBusy(true);
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get("/orders", {
          params: { search: query, limit: 8 },
        });
        if (current) setRows(data.orders || []);
      } catch {
        if (current) setRows([]);
      } finally {
        if (current) setBusy(false);
      }
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query]);
  const go = (o: any) => {
    navigate(
      o.status === "ready_to_ship" && !user?.isDemo
        ? `/orders/create?draft=${o.id}`
        : `/orders/${o.id}`,
    );
    setOpen(false);
  };
  const shortcuts = [
    { key: "/orders/create", label: "Add an Order" },
    { key: "/tools/rate-calculator", label: "Rate Calculator" },
    { key: "/support", label: "Create a Ticket" },
    { key: "/tools/order-tracking", label: "Track Shipments" },
  ];
  const section = location.pathname === "/home" ? "Overview" : location.pathname.startsWith("/analytics") ? "Analytics" : location.pathname.startsWith("/orders") ? "Shipments" : location.pathname.startsWith("/wallet") ? "Wallet" : location.pathname.startsWith("/settings") ? "Settings" : location.pathname.startsWith("/tools") ? "Shipping tools" : location.pathname.startsWith("/support") ? "Support" : location.pathname.startsWith("/international") ? "International" : location.pathname.includes("weight") ? "Weight management" : location.pathname.includes("cod") ? "COD remittance" : location.pathname.includes("ndr") ? "Delivery exceptions" : "Workspace";
  const initials = (user?.name || user?.firstName || "W").split(" ").slice(0,2).map(part=>part[0]).join("");
  return (
    <header className="seller-header">
      <button
        className="seller-mobile-menu"
        onClick={onMobileMenuOpen}
        aria-label="Open navigation"
      >
        <Menu size={20} />
      </button>
      <button
        className="seller-sidebar-toggle"
        onClick={onToggleSidebar}
        aria-label={
          sidebarCollapsed ? "Pin navigation open" : "Collapse navigation"
        }
      >
        {sidebarCollapsed ? <PanelLeftOpen size={18}/> : <PanelLeftClose size={18}/>}
      </button>
      {location.pathname !== "/home" && location.pathname !== "/" && <button
        className="seller-sidebar-toggle"
        onClick={() => window.history.state?.idx > 0 ? navigate(-1) : navigate("/home")}
        aria-label="Go back"
        title="Go back"
      ><ArrowLeft size={18} /></button>}
      <div className="studio-header-context"><span>Seller workspace</span><strong>{section}</strong></div>
      <div className="seller-global-search" ref={box}>
        <Search size={15} />
        <input
          ref={input}
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder="Find an order, AWB, buyer…"
          aria-label="Search orders"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setIndex((i) => Math.min(i + 1, rows.length - 1));
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setIndex((i) => Math.max(-1, i - 1));
            }
            if (e.key === "Enter" && rows[index]) go(rows[index]);
          }}
        />
        <kbd><Command size={11}/> K</kbd>
        {open && (
          <div className="seller-search-results">
            {query.length < 2 ? (
              <p>Search by Order ID, AWB or buyer details</p>
            ) : busy ? (
              <p>Searching…</p>
            ) : rows.length ? (
              rows.map((o, i) => (
                <button
                  key={o.id}
                  className={index === i ? "active" : ""}
                  onClick={() => go(o)}
                >
                  <Package size={17} />
                  <span>
                    <strong>{o.orderId}</strong>
                    <small>
                      {o.awb || "Awaiting courier"} ·{" "}
                      {o.status?.replaceAll("_", " ")}
                    </small>
                  </span>
                </button>
              ))
            ) : (
              <p>No matching orders</p>
            )}
            <button
              className="seller-search-close"
              onClick={() => setOpen(false)}
            >
              <X size={13} />
              Close search
            </button>
          </div>
        )}
      </div>
      <div className="seller-header-right">
        <Link
          className="seller-header-wallet"
          to="/wallet"
          title="Wallet"
        >
          <span className="studio-header-wallet-icon"><Wallet size={17}/></span>
          <span className="studio-header-wallet-amount"><small>Shipping wallet</small><strong>
            {wallet.data
              ? `₹${Number(wallet.data.balance).toLocaleString("en-IN")}`
              : "₹0"}
          </strong></span>
          <PlusCircle size={17} />
        </Link>
        <button
          className={`seller-icon-button studio-wallet-refresh ${wallet.isFetching ? "is-refreshing" : ""}`}
          aria-label="Refresh wallet"
          onClick={() => wallet.refetch()}
        >
          <RefreshCw size={17} />
        </button>
        <Link className="seller-header-help" to="/support">
          <HelpCircle size={17} />
          <span>Support</span>
        </Link>
        <Dropdown
          trigger={["click"]}
          menu={{ items: shortcuts, onClick: ({ key }) => navigate(key) }}
        >
          <button className="seller-icon-button" aria-label="Quick actions">
            <Zap size={18} />
          </button>
        </Dropdown>
        <NotificationBell />
        <Dropdown
          trigger={["click"]}
          menu={{
            items: [
              {
                key: "name",
                label: user?.name || "WOW Seller",
                disabled: true,
              },
              { key: "/settings/company-profile", label: "Company Details" },
              { key: "/settings", label: "Settings" },
              { key: "/notifications", label: "Notifications" },
              { key: "/terms", label: "Terms & Conditions" },
              { key: "shortcuts", label: "Keyboard Shortcuts" },
              { key: "logout", label: "Logout" },
            ],
            onClick: async ({ key }) => {
              if (key === "logout") {
                await logout();
                navigate("/signup");
              } else if (key === "shortcuts") setShortcutsOpen(true);
              else navigate(key);
            },
          }}
        >
          <button className="seller-profile" aria-label="User profile">
            <span className="studio-avatar">{initials}</span><span className="studio-profile-name">{user?.firstName || user?.name?.split(" ")[0] || "My account"}</span>
            <ChevronDown size={13} />
          </button>
        </Dropdown>
      </div>
      <Modal
        title="Keyboard Shortcuts"
        open={shortcutsOpen}
        onCancel={() => setShortcutsOpen(false)}
        footer={null}
      >
        <table className="seller-shortcut-table">
          <tbody>
            {[
              ["Search Orders", "Ctrl + K"],
              ["Dashboard", "G + D"],
              ["Orders", "G + O"],
              ["Add Order", "A + O"],
              ["Rate Calculator", "G + C"],
            ].map(([name, key]) => (
              <tr key={name}>
                <td>{name}</td>
                <td>
                  <kbd>{key}</kbd>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Modal>
    </header>
  );
}
