import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Link, useNavigate } from "react-router-dom";
import {
  Package,
  Download,
  Landmark,
  ShieldCheck,
  MapPin,
  PlayCircle,
  CheckCircle2,
  Truck,
  BookOpen,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useHome } from "@/queries/useHome";
import { useKyc } from "@/pages/settings/kyc/queries";
import { useWalletBalance } from "@/queries/useWallet";
import { SellerTabs } from "@/components/dashboard/SellerControls";
import {
  HomeSummary,
  UpcomingPickups,
} from "@/components/dashboard/HomeSummary";

export function SellerHomePage() {
  const { user } = useAuth(),
    navigate = useNavigate();
  const home = useHome({ all: true }),
    kyc = useKyc(),
    wallet = useWalletBalance();
  const workspace = useQuery({
    queryKey: ["demo-workspace"],
    queryFn: async () => (await api.get("/demo/workspace")).data,
    enabled: !!user?.isDemo,
  });
  const otherActions = [
    {
      title: "Weight Discrepancies",
      count:
        workspace.data?.discrepancies.filter((d: any) => d.status === "open")
          .length || 0,
      href: "/weight-discrepancies",
    },
    {
      title: "Open Tickets",
      count:
        workspace.data?.tickets.filter((t: any) => t.status === "open")
          .length || 0,
      href: "/support",
    },
  ];
  const [attention, setAttention] = useState("Operational"),
    [pickup, setPickup] = useState(""),
    [delivery, setDelivery] = useState("");
  const steps = [
    {
      title: "Add Order",
      description:
        "Create your first order in minutes, or add your orders manually.",
      time: "Takes less than 3 mins",
      href: "/orders/create",
      action: "Add Order",
      done:
        (home.data?.statusDistribution.reduce((n, s) => n + s.count, 0) || 0) >
        0,
    },
    {
      title: "Recharge Wallet",
      description: user?.isDemo
        ? "Add sample credits to try the complete shipping flow."
        : "Add balance to your wallet and start shipping.",
      time: "Takes less than 2 mins",
      href: "/wallet",
      action: user?.isDemo ? "Add Sample Credits" : "Recharge Wallet",
      done: (wallet.data?.balance || 0) > 0,
    },
    {
      title: "Complete KYC",
      description: "Verify your KYC to complete your shipping account.",
      time: "Takes less than 3 mins",
      href: "/settings/kyc",
      action: "Verify KYC",
      done: kyc.data?.status === "approved",
    },
  ];
  const complete = steps.filter((s) => s.done).length;
  const actions = [
    {
      title: "Ship Orders",
      description: "Start shipping your saved orders with just one click.",
      button: "Ship Order",
      href: "/orders?stage=Ready+To+Ship",
      icon: Truck,
    },
    {
      title: "Download Invoice",
      description: "Ensure your packages are ready for pickup.",
      button: "Download",
      href: "/orders?stage=All",
      icon: Download,
    },
    {
      title: "Setup Bank Details",
      description: "Add your account info for COD remittances.",
      button: "Add Details",
      href: "/settings/bank-details",
      icon: Landmark,
    },
    {
      title: "Pickup Addresses",
      description: "Keep your pickup location ready for your orders.",
      button: "View Details",
      href: "/settings/pickup-addresses",
      icon: MapPin,
    },
  ];
  const count =
    attention === "Operational"
      ? home.data?.statusDistribution
          .filter((s) =>
            ["draft", "ready", "ready_to_ship", "created"].includes(s.status),
          )
          .reduce((n, s) => n + s.count, 0) || 0
      : attention === "Exceptions"
        ? home.data?.quickStats.ndrPending || 0
        : otherActions.reduce((n, a) => n + a.count, 0);
  return (
    <div className="seller-home">
      <div className="seller-welcome">
        <h1>Welcome {user?.firstName || user?.name || "there"}!</h1>
        <p>
          {complete === 3
            ? "Here’s what’s happening in your business today."
            : "You’re a few steps away from shipping your next order."}
        </p>
      </div>
      <div className="seller-home-grid">
        <div className="seller-home-main">
          {complete === 3 ? (
            <HomeSummary />
          ) : (
            <>
              <section className="seller-card seller-start">
                <div className="seller-section-heading">
                  <div>
                    <h2>Get Started</h2>
                    <p>Follow these simple steps to set up your WOW Account</p>
                  </div>
                  <div className="seller-progress">
                    <span>{complete} of 3 tasks complete</span>
                    <progress max={3} value={complete} />
                  </div>
                </div>
                {steps.map((s, i) => (
                  <div className="seller-setup-step" key={s.title}>
                    {i === 1 && (
                      <div className="seller-demo-offer">
                        <span>
                          {user?.isDemo
                            ? "Virtual credits available for sample shipments"
                            : "Manage your shipping wallet in one place"}
                        </span>
                        <Link to="/wallet">View Wallet</Link>
                      </div>
                    )}
                    <span className="seller-step-number">{i + 1}</span>
                    <div>
                      <h3>{s.title}</h3>
                      <p>{s.description}</p>
                      <small>{s.time}</small>
                    </div>
                    {s.done ? (
                      <Link className="seller-completed" to={s.href}>
                        <CheckCircle2 size={15} />
                        COMPLETED
                      </Link>
                    ) : (
                      <Link className="seller-button primary" to={s.href}>
                        {s.action}
                      </Link>
                    )}
                  </div>
                ))}
              </section>
              <section className="seller-next">
                <h2>Next Best Actions For You</h2>
                <p>Get your account ready with these simple actions.</p>
                <div className="seller-action-grid">
                  {actions.map((a) => (
                    <article className="seller-card" key={a.title}>
                      <a.icon size={30} />
                      <h3>{a.title}</h3>
                      <p>{a.description}</p>
                      <small>Takes less than a min</small>
                      <Link className="seller-button" to={a.href}>
                        {a.button}
                      </Link>
                    </article>
                  ))}
                </div>
              </section>
            </>
          )}
          <section className="seller-card seller-attention">
            <h2>Actions Needing Your Attention</h2>
            <SellerTabs
              tabs={["Operational", "Exceptions", "Others"]}
              value={attention}
              onChange={setAttention}
            />
            {attention === "Others" && count > 0 ? (
              <div className="seller-home-other-actions">
                {otherActions
                  .filter((a) => a.count > 0)
                  .map((a) => (
                    <Link key={a.title} to={a.href}>
                      <strong>{a.count}</strong>
                      <span>{a.title}</span>
                    </Link>
                  ))}
              </div>
            ) : count ? (
              <div className="seller-pending">
                <Package />
                <div>
                  <strong>
                    {count}{" "}
                    {attention === "Exceptions"
                      ? "delivery exceptions"
                      : "orders"}{" "}
                    need your attention
                  </strong>
                  <p>Review the sample records and take the next action.</p>
                </div>
                <Link
                  className="seller-button"
                  to={
                    attention === "Exceptions" ? "/operations/ndr" : "/orders"
                  }
                >
                  View Orders
                </Link>
              </div>
            ) : (
              <div className="seller-empty">
                <CheckCircle2 />
                <h3>No Pending Actions Today</h3>
                <p>You’re all caught up in this category.</p>
              </div>
            )}
          </section>
          {complete === 3 && <UpcomingPickups />}
        </div>
        <aside className="seller-home-aside">
          <section className="seller-card">
            <h2>Calculate Your Shipping Rates</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                navigate(
                  `/tools/rate-calculator?pickup=${pickup}&destination=${delivery}`,
                );
              }}
            >
              <div className="seller-pin-grid">
                <label>
                  <span>
                    <MapPin size={14} />
                    Pickup Pincode
                  </span>
                  <input
                    aria-label="Pickup Pincode"
                    placeholder="Enter Pincode"
                    required
                    pattern="[0-9]{6}"
                    inputMode="numeric"
                    value={pickup}
                    onChange={(e) => setPickup(e.target.value)}
                  />
                </label>
                <label>
                  <span>
                    <MapPin size={14} />
                    Delivery Pincode
                  </span>
                  <input
                    aria-label="Delivery Pincode"
                    placeholder="Enter Pincode"
                    required
                    pattern="[0-9]{6}"
                    inputMode="numeric"
                    value={delivery}
                    onChange={(e) => setDelivery(e.target.value)}
                  />
                </label>
              </div>
              <button className="seller-button full">Calculate Rates</button>
            </form>
          </section>
          <section className="seller-card">
            <div className="seller-section-heading">
              <h2>Quick Help & Learning</h2>
              <Link to="/support">View All</Link>
            </div>
            <div className="seller-learning">
              <Link to="/settings/kyc">
                <ShieldCheck />
                <span>How to complete your KYC</span>
                <PlayCircle />
              </Link>
              <Link to="/settings/bank-details">
                <Landmark />
                <span>How to add bank details</span>
                <PlayCircle />
              </Link>
            </div>
            <div className="seller-training">
              <BookOpen size={22} />
              <h3>Book Training Session</h3>
              <p>
                Get a guided demo to understand WOW tools and start shipping
                with ease.
              </p>
              <Link className="seller-button" to="/support">
                Schedule Now
              </Link>
            </div>
          </section>
          <section className="seller-card seller-community">
            <Package size={34} />
            <h2>Your shipping journey starts here</h2>
            <p>
              One workspace for orders, courier estimates, tracking and support.
            </p>
            <Link to="/analytics">View your Dashboard</Link>
          </section>
        </aside>
      </div>
    </div>
  );
}
