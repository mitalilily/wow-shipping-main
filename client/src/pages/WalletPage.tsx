import { useState, useMemo } from "react";
import { OfflineRecharge } from "@/components/wallet/OfflineRecharge";
import { motion } from "framer-motion";
import { Select } from "antd";
import { useAuth } from "@/contexts/AuthContext";
import {
  useWalletBalance,
  useWalletTransactions,
  useWalletCreditSummary,
} from "@/queries/useWallet";
import { useDeferredFilters } from "@/hooks/useDeferredFilters";
import {
  ResponsiveTable,
  CollapsibleFilters,
  DatePresetFilter,
  resolveDatePresetRange,
  hasActiveDateFilter,
} from "@/components/common";
import type { DatePresetValue } from "@/components/common";
import {
  BalanceCard,
  WalletStatCards,
  transactionColumns,
  MobileTransactionCard,
} from "@/components/wallet";
import type { WalletTransaction } from "@/lib/walletApi";
import { formatCurrency, formatDate, formatTime, humanize } from "@/lib/utils";

// ── Constants ──

const PAGE_SIZE = 10;

type Filters = {
  [key: string]: unknown;
  type: "credit" | "debit" | undefined;
  serviceProvider: string | undefined;
  datePreset: DatePresetValue;
  dateFrom: string | undefined;
  dateTo: string | undefined;
};

const INITIAL_FILTERS: Filters = {
  type: undefined,
  serviceProvider: undefined,
  datePreset: "",
  dateFrom: undefined,
  dateTo: undefined,
};

// ── Page ──

export function WalletPage() {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [sortField, setSortField] = useState<string | undefined>();
  const [sortOrder, setSortOrder] = useState<"asc" | "desc" | undefined>();

  const { draft, applied, setFilter, apply, clearAll } = useDeferredFilters<Filters>(
    INITIAL_FILTERS,
    () => setPage(1),
  );

  const { data: walletData, isLoading: balanceLoading } = useWalletBalance();
  const { data: creditData } = useWalletCreditSummary();
  const appliedDateRange = resolveDatePresetRange(
    applied.datePreset,
    applied.dateFrom,
    applied.dateTo,
  );
  const { data: txnData, isLoading: txnLoading } = useWalletTransactions({
    type: applied.type,
    serviceProvider: applied.serviceProvider,
    dateFrom: appliedDateRange?.from,
    dateTo: appliedDateRange?.to,
    page,
    limit: PAGE_SIZE,
    sortField,
    sortOrder,
  });


  const transactions = txnData?.transactions ?? [];
  const pagination = txnData?.pagination;

  const courierOptions = useMemo(() => {
    return (txnData?.courierOptions ?? []).map((name) => ({
      label: name,
      value: name,
    }));
  }, [txnData?.courierOptions]);

  const activeCount = useMemo(() => {
    let count = 0;
    if (applied.type) count++;
    if (applied.serviceProvider) count++;
    if (hasActiveDateFilter(applied.datePreset, applied.dateFrom, applied.dateTo)) count++;
    return count;
  }, [applied]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
      className="max-w-5xl mx-auto"
    >
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-lg font-bold text-foreground">Wallet</h1>
        <p className="text-xs text-muted mt-0.5">
          Manage your wallet balance and view transaction history
        </p>
      </div>

      {/* Balance + Recharge */}
      <div className="grid grid-cols-1 items-start lg:grid-cols-5 gap-4 mb-6">
        <BalanceCard balance={walletData?.balance} isLoading={balanceLoading} />
        {!user?.isDemo && <OfflineRecharge />}
      </div>

      {/* Stats */}
      <WalletStatCards
        balance={walletData?.balance}
        balanceLoading={balanceLoading}
        stats={txnData?.stats}
        filtered={activeCount > 0}
        credit={{
          creditLimit: Number(creditData?.account.creditLimit ?? 0),
          usedCredit: Number(creditData?.account.usedCredit ?? 0),
        }}
      />

      {/* Filters */}
      <div className="mb-4">
        <CollapsibleFilters
          primary={[
            {
              key: "type",
              label: "Type",
              width: "160px",
              render: (
                <Select
                  value={draft.type}
                  onChange={(val) => setFilter("type", val)}
                  placeholder="All types"
                  allowClear
                  className="w-full"
                  options={[
                    { label: "Credit", value: "credit" },
                    { label: "Debit", value: "debit" },
                  ]}
                />
              ),
            },
            {
              key: "serviceProvider",
              label: "Courier",
              width: "180px",
              render: (
                <Select
                  value={draft.serviceProvider}
                  onChange={(val) => setFilter("serviceProvider", val)}
                  placeholder="All couriers"
                  allowClear
                  className="w-full"
                  options={courierOptions}
                />
              ),
            },
            {
              key: "date",
              label: "Date",
              width: "240px",
              render: (
                <DatePresetFilter
                  preset={draft.datePreset}
                  from={draft.dateFrom}
                  to={draft.dateTo}
                  onPresetChange={(value) => setFilter("datePreset", value)}
                  onFromChange={(value) => setFilter("dateFrom", value || undefined)}
                  onToChange={(value) => setFilter("dateTo", value || undefined)}
                />
              ),
            },
          ]}
          activeCount={activeCount}
          onApply={apply}
          onClearAll={clearAll}
          extra={
            pagination && (
              <span className="text-[11px] font-medium text-muted">
                {pagination.total} transaction{pagination.total !== 1 ? "s" : ""}
              </span>
            )
          }
        />
      </div>

      {/* Transaction Table */}
      <ResponsiveTable<WalletTransaction>
        columns={transactionColumns}
        dataSource={transactions}
        loading={txnLoading}
        rowKey="id"
        onChange={(_p, _f, sorter) => {
          if (!Array.isArray(sorter) && sorter.order) {
            setSortField(sorter.columnKey as string);
            setSortOrder(sorter.order === "ascend" ? "asc" : "desc");
          } else {
            setSortField(undefined);
            setSortOrder(undefined);
          }
        }}
        pagination={
          pagination
            ? {
                current: pagination.page,
                pageSize: pagination.limit,
                total: pagination.total,
                onChange: (p: number) => setPage(p),
                showSizeChanger: false,
              }
            : false
        }
        locale={{ emptyText: "No transactions yet" }}
        mobileCard={(record, index) => (
          <MobileTransactionCard record={record} index={index} />
        )}
      />

      <div className="mt-8 rounded-xl border border-border-light bg-background-elevated overflow-hidden">
        <div className="px-4 py-3 border-b border-border-light">
          <h2 className="text-sm font-semibold text-foreground">Prepaid Credit Activity</h2>
          <p className="text-[11px] text-muted mt-0.5">Credit limit assignments, booking usage, and COD adjustments are shown separately from wallet cash.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-muted/5 text-[11px] uppercase tracking-wide text-muted">
              <tr><th className="px-4 py-3">Activity</th><th className="px-4 py-3">Date</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">Credit used after</th><th className="px-4 py-3">Reference</th></tr>
            </thead>
            <tbody>
              {(creditData?.transactions ?? []).map((entry) => {
                const isLimit = entry.type === "limit_assigned" || entry.type === "limit_updated";
                const label = entry.type === "limit_assigned" ? "Credit limit assigned" : entry.type === "limit_updated" ? "Credit limit updated" : entry.type === "draw" ? "Credit used for booking" : entry.type === "cod_adjustment" ? "COD remittance adjusted against credit" : humanize(entry.type);
                return <tr key={entry.id} className="border-t border-border-light text-sm">
                  <td className="px-4 py-3"><div className="font-medium text-foreground">{label}</div><div className="text-[11px] text-muted">{entry.reason || "Prepaid credit ledger entry; no wallet cash was added."}</div></td>
                  <td className="px-4 py-3 whitespace-nowrap"><div>{formatDate(entry.createdAt)}</div><div className="text-[11px] text-muted">{formatTime(entry.createdAt)}</div></td>
                  <td className={`px-4 py-3 font-semibold whitespace-nowrap ${isLimit ? "text-violet-600" : entry.type === "cod_adjustment" ? "text-emerald-600" : "text-amber-600"}`}>{isLimit ? "Limit " : entry.type === "cod_adjustment" ? "Released " : "Used "}{formatCurrency(Number(entry.amount))}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{isLimit ? "-" : formatCurrency(Number(entry.balanceAfter))}</td>
                  <td className="px-4 py-3 text-xs text-muted">{entry.referenceId || "-"}</td>
                </tr>;
              })}
              {!creditData?.transactions.length && <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-muted">No prepaid credit activity recorded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </motion.div>
  );
}
