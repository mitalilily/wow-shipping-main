import { useState } from "react";
import { Drawer, Tag, Select, Input, Button } from "antd";
import { Download, Search } from "lucide-react";
import ResponsiveTable, { type ResponsiveColumnsType } from "@/components/common/ResponsiveTable";
import { useWalletTransactions } from "../queries";
import { walletsApi } from "../api";
import type { WalletTransaction } from "../types";
import dayjs from "dayjs";
import DatePresetFilter, { resolveDatePresetRange } from "@/components/common/DatePresetFilter";

interface Props {
  open: boolean;
  onClose: () => void;
  userId: string | null;
  userName: string | null;
}

export default function TransactionsDrawer({
  open,
  onClose,
  userId,
  userName,
}: Props) {
  const [page, setPage] = useState(1);
  const [type, setType] = useState<"credit" | "debit" | undefined>();
  const [search, setSearch] = useState("");
  const [datePreset, setDatePreset] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const dateRange = resolveDatePresetRange(datePreset, dateFrom, dateTo);

  const { data, isLoading } = useWalletTransactions({
    userId: userId ?? "",
    type,
    search: search || undefined,
    dateFrom: dateRange?.from,
    dateTo: dateRange?.to,
    page,
    limit: 15,
  });

  const columns: ResponsiveColumnsType<WalletTransaction> = [
    {
      title: "Date",
      dataIndex: "createdAt",
      key: "createdAt",
      width: 160,
      render: (val: string) => (
        <span className="text-xs text-muted">
          {dayjs(val).format("DD MMM YYYY, hh:mm A")}
        </span>
      ),
    },
    {
      title: "Type",
      dataIndex: "type",
      key: "type",
      width: 80,
      render: (t: string) => (
        <Tag color={t === "credit" ? "green" : "red"}>
          {t === "credit" ? "+ Credit" : "− Debit"}
        </Tag>
      ),
    },
    {
      title: "Amount",
      dataIndex: "amount",
      key: "amount",
      width: 120,
      align: "right",
      render: (amt: number, record) => (
        <span
          className={`text-sm font-medium ${record.type === "credit" ? "text-green-600" : "text-red-600"}`}
        >
          {record.type === "credit" ? "+" : "−"}₹
          {amt.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
        </span>
      ),
    },
    {
      title: "Reason",
      dataIndex: "reason",
      key: "reason",
      render: (reason: string) => (
        <span className="text-sm text-foreground">{reason}</span>
      ),
    },
    {
      title: "Ref",
      dataIndex: "ref",
      key: "ref",
      width: 140,
      render: (ref: string) =>
        ref ? (
          <span className="text-xs text-muted font-mono">{ref}</span>
        ) : (
          <span className="text-xs text-muted">—</span>
        ),
    },
  ];

  return (
    <Drawer
      title={`Transactions — ${userName ?? "User"}`}
      open={open}
      onClose={onClose}
      width={800}
      destroyOnClose
    >
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <Input
          placeholder="Search AWB, order, reason, reference..."
          prefix={<Search size={14} className="text-muted" />}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          allowClear
          style={{ width: 280 }}
        />
        <Select
          placeholder="All types"
          allowClear
          style={{ width: 140 }}
          value={type}
          onChange={(val) => {
            setType(val);
            setPage(1);
          }}
          options={[
            { label: "Credit", value: "credit" },
            { label: "Debit", value: "debit" },
          ]}
        />
        <div style={{ width: 210 }}>
          <DatePresetFilter
            preset={datePreset}
            from={dateFrom}
            to={dateTo}
            onPresetChange={(value) => {
              setDatePreset(value);
              setPage(1);
            }}
            onFromChange={(value) => {
              setDateFrom(value);
              setPage(1);
            }}
            onToChange={(value) => {
              setDateTo(value);
              setPage(1);
            }}
            size="small"
          />
        </div>
        <Button
          icon={<Download size={14} />}
          onClick={() => walletsApi.exportTransactions({
            userId: userId ?? "",
            type,
            search: search || undefined,
            dateFrom: dateRange?.from,
            dateTo: dateRange?.to,
          })}
        >
          Export CSV
        </Button>
      </div>

      <ResponsiveTable
        columns={columns}
        dataSource={data?.transactions ?? []}
        rowKey="id"
        loading={isLoading}
        size="small"
        pagination={{
          current: page,
          pageSize: 15,
          total: data?.pagination.total ?? 0,
          showTotal: (t: number) => `${t} transactions`,
          onChange: setPage,
          showSizeChanger: false,
        }}
        scroll={{ x: 700 }}
      />
    </Drawer>
  );
}
