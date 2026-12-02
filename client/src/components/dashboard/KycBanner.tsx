import { useState } from "react";
import { Link } from "react-router-dom";
import { ShieldAlert, ShieldCheck, ArrowRight, X } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useKyc } from "@/pages/settings/kyc/queries";

// localStorage key for the one-time "KYC approved" success banner, scoped per
// user so a different seller on the same browser still sees their own.
const approvedDismissKey = (userId: string) => `wowshipping:kyc-approved-dismissed:${userId}`;

/**
 * Success banner shown once after KYC is approved: tells the seller they can
 * now create orders. Dismissal persists in localStorage so it never returns.
 */
function KycApprovedBanner({ userId }: { userId: string }) {
  const storageKey = approvedDismissKey(userId);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === "1";
    } catch {
      return false;
    }
  });

  if (dismissed) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(storageKey, "1");
    } catch {
      /* ignore storage failures — still hide for this session */
    }
    setDismissed(true);
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        className="relative rounded-xl border p-4 mb-6 flex items-center gap-4 bg-success/[0.06] border-success/20"
      >
        <div className="shrink-0 w-10 h-10 rounded-xl flex items-center justify-center bg-success/10">
          <ShieldCheck className="w-5 h-5 text-success" />
        </div>

        <div className="flex-1 min-w-0 pr-6">
          <p className="text-sm font-bold text-success">KYC Approved 🎉</p>
          <p className="text-xs text-muted mt-0.5">
            Your account is verified. You can now create and ship orders.
          </p>
        </div>

        <Link
          to="/orders/create"
          className="shrink-0 flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-primary hover:bg-primary-hover transition-colors"
        >
          Create Order
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>

        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center text-muted hover:text-foreground hover:bg-foreground/5 transition-all"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </motion.div>
    </AnimatePresence>
  );
}

export function KycBanner() {
  const { data: kyc } = useKyc();
  const [dismissed, setDismissed] = useState(false);

  if (!kyc) return null;

  // Approved → one-time, persistently-dismissible success banner.
  if (kyc.status === "approved") return <KycApprovedBanner userId={kyc.userId} />;

  // Otherwise the existing "action needed" banner (unless dismissed this session).
  if (dismissed) return null;

  const isRejected = kyc.status === "rejected";
  const isPending = kyc.status === "pending";

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        className={`relative rounded-xl border p-4 mb-6 flex items-center gap-4 ${
          isRejected
            ? "bg-error/[0.06] border-error/20"
            : isPending
              ? "bg-primary/[0.06] border-primary/20"
              : "bg-accent/[0.06] border-accent/20"
        }`}
      >
        <div
          className={`shrink-0 w-10 h-10 rounded-xl flex items-center justify-center ${
            isRejected
              ? "bg-error/10"
              : isPending
                ? "bg-primary/10"
                : "bg-accent/10"
          }`}
        >
          <ShieldAlert
            className={`w-5 h-5 ${
              isRejected
                ? "text-error"
                : isPending
                  ? "text-primary"
                  : "text-accent"
            }`}
          />
        </div>

        <div className="flex-1 min-w-0">
          <p
            className={`text-sm font-bold ${
              isRejected
                ? "text-error"
                : isPending
                  ? "text-primary"
                  : "text-accent"
            }`}
          >
            {isRejected
              ? "KYC Rejected — Action Required"
              : isPending
                ? "KYC Under Review"
                : "Complete Your KYC"}
          </p>
          <p className="text-xs text-muted mt-0.5">
            {isRejected
              ? "Please review rejection reasons and re-upload your documents."
              : isPending
                ? "Your documents are being reviewed. This usually takes 1-2 business days."
                : "Verify your identity to unlock COD orders, wallet withdrawals, and more."}
          </p>
        </div>

        <Link
          to="/settings/kyc"
          className="shrink-0 flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-primary hover:bg-primary-hover transition-colors"
        >
          {isRejected ? "Fix Now" : isPending ? "View Status" : "Start KYC"}
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>

        {!isPending && (
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center text-muted hover:text-foreground hover:bg-foreground/5 transition-all"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </motion.div>
    </AnimatePresence>
  );
}
