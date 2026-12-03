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
  Grid3X3,
  UserRound,
  ChevronDown,
  Menu,
  Mic,
  X,
  Package,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useWalletBalance } from "@/queries/useWallet";
import { api } from "@/lib/api";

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
        <Menu size={16} />
      </button>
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
          placeholder="Search via ‘Order ID’"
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
        <kbd>Ctrl+K</kbd>
        <Mic size={15} />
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
        <Link className="seller-success-score" to="/home">
          <span>{user?.isDemo ? "3/7" : "2/7"}</span>Business Success Score
        </Link>
        <Link
          className="seller-header-wallet"
          to="/wallet"
          title={user?.isDemo ? "Virtual sample credits" : "Wallet"}
        >
          <Wallet size={17} />
          <strong>
            {wallet.data
              ? `₹${Number(wallet.data.balance).toLocaleString("en-IN")}`
              : "₹0"}
          </strong>
          <PlusCircle size={17} />
          {user?.isDemo && <small>DEMO</small>}
        </Link>
        <button
          className="seller-icon-button"
          aria-label="Refresh wallet"
          onClick={() => wallet.refetch()}
        >
          <RefreshCw size={17} />
        </button>
        <Link className="seller-header-help" to="/support">
          <HelpCircle size={17} />
          <span>Need Help</span>
        </Link>
        <Dropdown
          trigger={["click"]}
          menu={{ items: shortcuts, onClick: ({ key }) => navigate(key) }}
        >
          <button className="seller-icon-button" aria-label="Quick actions">
            <Zap size={18} />
          </button>
        </Dropdown>
        <Dropdown
          trigger={["click"]}
          menu={{
            items: [
              { key: "/orders", label: "Orders" },
              { key: "/analytics", label: "Dashboard" },
              {
                key: "/tools/rate-calculator",
                label: "Shipping Rate Calculator",
              },
            ],
            onClick: ({ key }) => navigate(key),
          }}
        >
          <button className="seller-products">
            ALL PRODUCTS
            <Grid3X3 size={13} />
          </button>
        </Dropdown>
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
              ...(user?.isDemo
                ? [{ key: "/orders?resetSamples=true", label: "Reset Samples" }]
                : []),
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
            <UserRound size={19} />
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
