import { motion } from "framer-motion";
import { Wallet } from "lucide-react";
import { formatCurrency } from "@/lib/utils";

interface BalanceCardProps {
  balance: number | undefined;
  isLoading: boolean;
}

export function BalanceCard({ balance, isLoading }: BalanceCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="lg:col-span-2 rounded-2xl p-6 text-white relative overflow-hidden"
      style={{ background: "linear-gradient(135deg, #3730a3, #6b21a8)", color: "#fff" }}
    >
      <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 rounded-full -translate-y-8 translate-x-8" />
      <div className="absolute bottom-0 left-0 w-24 h-24 bg-white/5 rounded-full translate-y-6 -translate-x-6" />
      <div className="relative">
        <div className="flex items-center gap-2 mb-1">
          <Wallet className="w-5 h-5 text-white" />
          <span className="text-sm font-medium" style={{ color: "#fff" }}>Wallet Balance</span>
        </div>
        <p className="text-3xl font-bold mt-2" style={{ color: "#fff" }}>
          {isLoading ? "..." : balance != null ? formatCurrency(balance) : "₹0.00"}
        </p>
        <p className="text-xs mt-2" style={{ color: "#fff" }}>
          Use your wallet balance to pay for shipments
        </p>
      </div>
    </motion.div>
  );
}
