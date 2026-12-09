import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { Package, Truck, AlertTriangle, RotateCcw, Wallet, Plus, ShieldCheck, Building2, Landmark, MapPin, Tag, Calculator, BarChart3, CheckCircle2, RefreshCw, PackageCheck, Layers, ScanLine, Download, Sparkles } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { KycBanner } from "@/components/dashboard/KycBanner";
import { ParcelSculpture } from "@/components/dashboard/ParcelSculpture";
import { useHome } from "@/queries/useHome";
import { useKyc } from "@/pages/settings/kyc/queries";
import { usePickupAddresses } from "@/pages/settings/pickup-addresses/queries";
import { useBankAccounts } from "@/pages/settings/bank-details/queries";
import { useCompanyProfile } from "@/pages/settings/company-profile/queries";
import { useLabelSettings } from "@/pages/settings/label-configuration/queries";
import { formatCurrency, formatDate, formatKeyword } from "@/lib/utils";
import { DatePresetFilter, resolveDatePresetRange } from "@/components/common";

const STATUS_COLORS: Record<string, string> = { created: "#78879e", processing: "#0875c8", booked: "#0875c8", pickup_initiated: "#0875c8", shipped: "#3b8bcb", in_transit: "#248ab8", out_for_delivery: "#bd771a", delivered: "#13816d", ndr: "#c85161", rto_initiated: "#cb6d32", rto_in_transit: "#cb6d32", rto_delivered: "#c85161", cancelled: "#78879e", lost: "#84649b" };
interface SetupStep { key: string; label: string; description: string; href: string; icon: React.ReactNode; isComplete: boolean }
const tools = [
  { label: "Compare rates", description: "Find your best courier", href: "/tools/rate-calculator", icon: Calculator, tone: "blue" },
  { label: "Track a shipment", description: "Follow every milestone", href: "/tools/order-tracking", icon: ScanLine, tone: "mint" },
  { label: "Upload in bulk", description: "More parcels, less work", href: "/orders/b2c/bulk-upload", icon: Layers, tone: "peach" },
  { label: "Shipping insights", description: "See the bigger picture", href: "/analytics", icon: BarChart3, tone: "lilac" },
];
export function SellerHomePage() {
  const { user } = useAuth();
  const [datePreset, setDatePreset] = useState("today");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const appliedDateRange = resolveDatePresetRange(datePreset, dateFrom, dateTo);
  const homeFilters = appliedDateRange
    ? { from: appliedDateRange.from, to: appliedDateRange.to }
    : datePreset === ""
      ? { all: true }
      : undefined;
  const { data: homeData, isLoading, isError, refetch } = useHome(homeFilters);
  const { data: kyc } = useKyc();
  const { data: pickupAddresses } = usePickupAddresses();
  const { data: bankAccounts } = useBankAccounts();
  const { data: companyProfile } = useCompanyProfile();
  const { data: labelSettings } = useLabelSettings();

  const greeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  };

  // ── Setup checklist ──
  const kycVerified = kyc?.status === "approved";
  const hasPickupAddress = Array.isArray(pickupAddresses) && pickupAddresses.length > 0;
  const hasBankAccount = Array.isArray(bankAccounts) && bankAccounts.length > 0;
  const hasCompanyProfile = !!(companyProfile?.businessName && companyProfile?.address && companyProfile?.city);
  const hasLabelSettings = !!labelSettings;

  const setupSteps: SetupStep[] = [
    { key: "kyc", label: "Complete KYC", description: "Verify identity to unlock all features", href: "/settings/kyc", icon: <ShieldCheck className="w-4 h-4" />, isComplete: kycVerified },
    { key: "profile", label: "Company Profile", description: "Add business details", href: "/settings/company-profile", icon: <Building2 className="w-4 h-4" />, isComplete: hasCompanyProfile },
    { key: "bank", label: "Bank Account", description: "Required for COD payouts", href: "/settings/bank-details", icon: <Landmark className="w-4 h-4" />, isComplete: hasBankAccount },
    { key: "address", label: "Pickup Address", description: "Set up warehouse location", href: "/settings/pickup-addresses", icon: <MapPin className="w-4 h-4" />, isComplete: hasPickupAddress },
    { key: "label", label: "Label Config", description: "Customize shipping labels", href: "/settings/label-configuration", icon: <Tag className="w-4 h-4" />, isComplete: hasLabelSettings },
  ];
  const completedSteps = setupSteps.filter((s) => s.isComplete).length;
  const allComplete = completedSteps === setupSteps.length;
  const completionPercent = Math.round((completedSteps / setupSteps.length) * 100);

  const stats = homeData?.quickStats;
  const wallet = homeData?.wallet;
  const recentOrders = homeData?.recentOrders ?? [];
  const statusDistribution = homeData?.statusDistribution ?? [];

  // Prepare chart data for order status distribution
  const statusChartData = statusDistribution
    .filter((s) => s.count > 0)
    .map((s) => ({
      name: formatKeyword(s.status),
      status: s.status,
      count: s.count,
      fill: STATUS_COLORS[s.status] ?? "#6B7280",
    }));

  const periodLabel = datePreset === "today"
    ? "today"
    : datePreset === "yesterday"
      ? "yesterday"
      : datePreset === "custom"
        ? "custom range"
        : datePreset
          ? `last ${datePreset} days`
          : "all time";

  const name = (user?.firstName || user?.name || "there").split(" ")[0];
  const totalStatus = statusChartData.reduce((sum, item) => sum + item.count, 0);
  const delivered = statusDistribution.find((item) => item.status === "delivered")?.count ?? 0;
  const metricCards = [
    { label: "Orders created", value: stats?.ordersInPeriod ?? stats?.ordersToday ?? 0, note: periodLabel, icon: Package, tone: "blue", href: "/orders" },
    { label: "In transit", value: stats?.inTransit ?? 0, note: "Across your shipments", icon: Truck, tone: "mint", href: "/orders?status=in_transit" },
    { label: "Delivered", value: delivered, note: periodLabel, icon: PackageCheck, tone: "lilac", href: "/orders?status=delivered" },
    { label: "Needs attention", value: stats?.ndrPending ?? 0, note: "Pending NDR actions", icon: AlertTriangle, tone: "peach", href: "/operations/ndr" },
  ];
  return (
    <div className="studio-home">
      <div className="studio-home-heading">
        <div><span className="studio-eyebrow">YOUR SHIPPING, IN FOCUS</span><h1>Overview<span className="studio-title-dot">.</span></h1></div>
        <div className="studio-date-filter"><DatePresetFilter preset={datePreset} from={dateFrom} to={dateTo} onPresetChange={setDatePreset} onFromChange={setDateFrom} onToChange={setDateTo} /></div>
      </div>
      <KycBanner />
      <section className="studio-hero">
        <div className="studio-hero-copy">
          <span className="studio-hero-kicker"><Sparkles size={14} /> A LITTLE WOW. EVERY DELIVERY.</span>
          <h2>{greeting()},<br /><span>{name}.</span></h2>
          <p>Big plans. Small parcels. Everything you need<br className="studio-desktop-break" /> to keep your business moving.</p>
          <div className="studio-hero-actions"><Link to="/orders/create" className="studio-button studio-button-light"><Plus size={17} /> Create shipment</Link><Link to="/orders" className="studio-hero-text-link">Explore your orders</Link></div>
          {user?.isDemo && <span className="studio-hero-demo">Demo workspace · Sample orders and virtual credits</span>}
        </div>
        <ParcelSculpture />
      </section>
      {isError && <div className="studio-error" role="alert">Your overview couldn’t load. <button onClick={() => void refetch()}><RefreshCw size={14} /> Try again</button></div>}
      <div className="studio-metrics" aria-busy={isLoading}>
        {metricCards.map(({label, value, note, icon: Icon, tone, href}) => <Link className={`studio-metric studio-tone-${tone}`} to={href} key={label}>
          <div className="studio-metric-top"><span>{label}</span><span className="studio-dimensional-icon"><Icon size={21} strokeWidth={1.7} /></span></div>
          <strong className={isLoading ? "studio-number-loading" : ""}>{isLoading ? "—" : value.toLocaleString("en-IN")}</strong>
          <span className="studio-metric-note">{note}</span>
        </Link>)}
      </div>
      <section className="studio-tool-grid" aria-label="Shipping shortcuts">
        {tools.map(({label,description,href,icon:Icon,tone})=><Link to={href} className={`studio-tool studio-tone-${tone}`} key={href}><span className="studio-dimensional-icon"><Icon size={21} strokeWidth={1.6}/></span><span><strong>{label}</strong><small>{description}</small></span></Link>)}
      </section>
      {!allComplete && <section className="studio-setup studio-panel">
        <div className="studio-panel-heading"><div><span className="studio-eyebrow">READY FOR YOUR NEXT CHAPTER</span><h3>A great start, one step at a time.</h3></div><div className="studio-setup-progress"><strong>{completionPercent}% complete</strong><progress value={completedSteps} max={setupSteps.length} aria-label="Account setup progress" /></div></div>
        <div className="studio-setup-steps">{setupSteps.map(step=><Link key={step.key} to={step.href} className={step.isComplete ? "is-complete" : ""}><span className="studio-setup-icon">{step.isComplete ? <CheckCircle2 size={19}/> : step.icon}</span><span><strong>{step.label}</strong><small>{step.isComplete ? "All set" : step.description}</small></span></Link>)}</div>
      </section>}
      <div className="studio-work-grid">
        <div className="studio-work-main">
          <section className="studio-panel studio-journey-panel">
            <div className="studio-panel-heading"><div><span className="studio-eyebrow">THE BIG PICTURE</span><h3>Every parcel has a story.</h3></div><span className="studio-period-label">{periodLabel}</span></div>
            {totalStatus ? <><div className="studio-distribution" aria-label="Shipment status distribution">{statusChartData.map(item=><Link title={`${item.name}: ${item.count}`} to={`/orders?status=${item.status}`} key={item.status} style={{width:`${item.count/totalStatus*100}%`,background:item.fill}} />)}</div><div className="studio-distribution-legend">{statusChartData.map(item=><Link key={item.status} to={`/orders?status=${item.status}`}><i style={{background:item.fill}}/>{item.name}<strong>{item.count}</strong></Link>)}</div></> : <div className="studio-quiet-state"><PackageCheck size={22}/><p>{isLoading ? "Gathering your shipment activity…" : "Your shipping story starts with your first order."}</p></div>}
          </section>
          <section className="studio-panel studio-recent">
            <div className="studio-panel-heading"><div><span className="studio-eyebrow">KEEP THINGS MOVING</span><h3>Recent shipments</h3></div><Link className="studio-text-link" to="/orders">View all orders</Link></div>
            {recentOrders.length ? <div className="studio-home-table-scroll"><table className="studio-home-table"><thead><tr><th>Shipment</th><th>Destination</th><th>Courier</th><th>Status</th><th>Created</th></tr></thead><tbody>{recentOrders.map(order=><tr key={order.id}><td><Link to={`/orders/${order.id}`}><span className="studio-row-package"><Package size={17}/></span><span><strong>{order.orderId}</strong><small>{order.awb || "Awaiting courier"}</small></span></Link></td><td><strong>{order.contactName || "—"}</strong><small>{order.city}</small></td><td>{order.courierName || "Unassigned"}</td><td><span className="studio-status" style={{"--status-color":STATUS_COLORS[order.status] ?? "#78879e"} as CSSProperties}>{formatKeyword(order.status)}</span></td><td className="studio-table-date">{formatDate(order.createdAt)}</td></tr>)}</tbody></table></div> : <div className="studio-empty-state"><div className="studio-empty-art"><Package size={34} strokeWidth={1.3}/><span><Plus size={13}/></span></div><h4>{isLoading ? "Loading your shipments" : "Your next delivery starts here."}</h4><p>{isLoading ? "Bringing your latest activity into focus." : "Create an order. We’ll take it from there."}</p><Link to="/orders/create" className="studio-button studio-button-primary"><Plus size={16}/> Create your first order</Link></div>}
          </section>
        </div>
        <aside className="studio-home-aside">
          <section className="studio-wallet-card">
            <div className="studio-wallet-top"><span><Wallet size={17}/> SHIPPING WALLET</span><Link to="/wallet" aria-label="Open wallet"><Plus size={18}/></Link></div>
            <p>Available balance</p><strong>{isLoading ? "—" : formatCurrency(wallet?.balance ?? 0)}</strong>
            <div className="studio-wallet-card-line"/>
            <div className="studio-wallet-bottom"><span>{user?.isDemo ? "Virtual sample credits" : "Ready for your next shipment"}</span><Link to="/wallet" className="studio-button studio-button-light"><Plus size={14}/> Add funds</Link></div>
          </section>
          <section className="studio-panel studio-attention">
            <div className="studio-panel-heading"><h3>A little attention</h3><span className="studio-attention-mark"><Sparkles size={16}/></span></div>
            <Link to="/operations/ndr"><span className="studio-attention-icon"><AlertTriangle size={18}/></span><span><strong>Delivery exceptions</strong><small>Help parcels reach their people</small></span><b>{isLoading ? "—" : stats?.ndrPending ?? 0}</b></Link>
            <Link to="/operations/rto"><span className="studio-attention-icon"><RotateCcw size={18}/></span><span><strong>Active returns</strong><small>Keep an eye on the return journey</small></span><b>{isLoading ? "—" : stats?.rtoPending ?? 0}</b></Link>
            <Link to="/cod-remittance"><span className="studio-attention-icon"><Download size={18}/></span><span><strong>COD to be settled</strong><small>{homeData?.codPending?.count ?? 0} shipments pending payout</small></span><b>{isLoading ? "—" : formatCurrency(homeData?.codPending?.amount ?? 0)}</b></Link>
          </section>
          <Link to="/support" className="studio-support-card"><span className="studio-dimensional-icon"><ShieldCheck size={23}/></span><h3>Big on support.<br/>Just like your ambitions.</h3><p>Your shipping team is a message away.</p><span className="studio-text-link">Let’s talk</span></Link>
        </aside>
      </div>
      <footer className="studio-home-footer"><span>Made for the way you move.</span><span>WOW Shippings · Your world, delivered.</span></footer>
    </div>
  );
}
