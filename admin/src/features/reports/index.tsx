import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Checkbox,
  DatePicker,
  Dropdown,
  Input,
  Select,
  Table,
  message,
} from "antd";
import { Search, Download, FileText, Columns3, RefreshCw } from "lucide-react";
import dayjs from "dayjs";
import { api } from "@/lib/api";
import { useUsers } from "@/features/users/queries";
import { useDebounce } from "@/hooks/useDebounce";
import { reportsApi } from "./api";
import { STATUS_CONFIG } from "@/features/orders/config";
import type { ReportFilters } from "./types";
import { formatCurrency } from "@/lib/utils";
const orderDefaults = [
  "orderId",
  "sellerCompany",
  "awb",
  "customerName",
  "customerPhone",
  "serviceProvider",
  "status",
  "paymentType",
  "orderAmount",
  "totalCharge",
  "orderDate",
];
export default function ReportsPage() {
  const [params] = useSearchParams();
  const reportType = params.get("report") ?? "orders";
  const catalog = useQuery({
    queryKey: ["admin-report-fields"],
    queryFn: reportsApi.getCatalog,
  });
  const report = catalog.data?.reports.find((r) => r.id === reportType);
  const fields = useMemo(
    () => report?.fieldCategories.flatMap((c) => c.fields) ?? [],
    [report],
  );
  const [columns, setColumns] = useState<string[]>([]);
  const [page, setPage] = useState(1),
    [limit, setLimit] = useState(25),
    [search, setSearch] = useState("");
  const [userId, setUserId] = useState<string>(),
    [courier, setCourier] = useState<string>(),
    [status, setStatus] = useState<string>();
  const [from, setFrom] = useState(
      dayjs().startOf("month").format("YYYY-MM-DD"),
    ),
    [to, setTo] = useState(dayjs().endOf("month").format("YYYY-MM-DD"));
  const [filters, setFilters] = useState<ReportFilters>({ from, to });
  const [exporting, setExporting] = useState<string>();
  const querySearch = useDebounce(search);
  const users = useUsers({ limit: 500 });
  const couriers = useQuery({
    queryKey: ["report-couriers"],
    queryFn: async () =>
      (await api.get("/couriers", { params: { limit: 500 } })).data,
  });
  useEffect(() => {
    setColumns(
      reportType === "orders"
        ? orderDefaults
        : reportType === "table:billing_invoices"
          ? [
              "invoice_number",
              "period_start",
              "period_end",
              "total_amount",
              "status",
              "created_at",
            ].filter((key) => fields.some((f) => f.key === key))
          : fields.map((f) => f.key),
    );
    setPage(1);
    setSearch("");
  }, [reportType, fields]);
  const preview = useQuery({
    queryKey: ["report-table", reportType, filters, querySearch, page, limit],
    enabled: !!report,
    queryFn: async () =>
      (
        await api.get("/reports/preview", {
          params: {
            ...filters,
            status: filters.status?.join(","),
            courier: filters.courier?.join(","),
            reportType,
            includeRows: true,
            search: querySearch || undefined,
            page,
            limit,
          },
        })
      ).data,
  });
  function apply() {
    if (dayjs(to).isBefore(from) || dayjs(to).diff(dayjs(from), "day") > 186) {
      message.error("Choose a valid date range of up to six months");
      return;
    }
    setFilters({
      from,
      to,
      userId,
      ...(status ? { status: [status] } : {}),
      ...(courier ? { courier: [courier] } : {}),
    });
    setPage(1);
  }
  async function download(format: "pdf" | "xlsx") {
    if (!columns.length) {
      message.error("Select at least one column");
      return;
    }
    setExporting(format);
    try {
      await reportsApi.downloadCsv(
        reportType,
        columns,
        { ...filters, search: querySearch || undefined },
        format,
      );
      message.success("Report downloaded");
    } catch (e: any) {
      message.error(e.message || "Unable to generate report");
    } finally {
      setExporting(undefined);
    }
  }
  const display = (value: unknown, key: string) => {
    if (value == null || value === "") return "—";
    if (
      /date|created_at|period_start|period_end/i.test(key) &&
      dayjs(String(value)).isValid()
    )
      return dayjs(String(value)).format("DD MMM YYYY");
    if (
      /amount|charge|profit|margin|cost|totalAmount|taxableValue/i.test(key) &&
      Number.isFinite(Number(value))
    )
      return formatCurrency(Number(value));
    return typeof value === "object" ? JSON.stringify(value) : String(value);
  };
  return (
    <section className="portal-panel">
      <div className="portal-toolbar !justify-start">
        <Select
          aria-label="Report user"
          placeholder="User: All"
          showSearch
          allowClear
          optionFilterProp="label"
          value={userId}
          onChange={setUserId}
          style={{ width: 180 }}
          options={(users.data?.users ?? []).map((u) => ({
            value: u.id,
            label: u.businessName || u.name || u.email || u.id,
          }))}
        />
        {reportType !== "recharge_history" &&
          reportType !== "table:billing_invoices" && (
            <Select
              aria-label="Report courier"
              placeholder="Courier: All"
              allowClear
              showSearch
              optionFilterProp="label"
              value={courier}
              onChange={setCourier}
              style={{ width: 240 }}
              options={(
                couriers.data?.couriers ??
                couriers.data?.items ??
                []
              ).map((c: any) => ({ value: c.id, label: c.name }))}
            />
          )}
        {reportType !== "table:billing_invoices" &&
          reportType !== "recharge_history" && (
            <Select
              aria-label="Report status"
              placeholder="Status: All"
              allowClear
              value={status}
              onChange={setStatus}
              style={{ width: 160 }}
              options={Object.entries(STATUS_CONFIG).map(([value, s]) => ({
                value,
                label: s.label,
              }))}
            />
          )}
        <DatePicker
          aria-label="Report start date"
          allowClear={false}
          value={dayjs(from)}
          onChange={(v) => v && setFrom(v.format("YYYY-MM-DD"))}
        />
        <DatePicker
          aria-label="Report end date"
          allowClear={false}
          value={dayjs(to)}
          onChange={(v) => v && setTo(v.format("YYYY-MM-DD"))}
        />
        <Button icon={<Search size={14} />} onClick={apply}>
          Search
        </Button>
      </div>
      {(catalog.isError || preview.isError) && (
        <Alert
          type="error"
          className="mx-5 mb-4"
          message="Unable to load this report"
          action={
            <Button
              onClick={() => {
                void catalog.refetch();
                void preview.refetch();
              }}
            >
              Retry
            </Button>
          }
        />
      )}
      <div className="portal-table-search">
        <Input
          aria-label="Search report records"
          prefix={<Search size={15} />}
          placeholder="Search records…"
          allowClear
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <Button
          icon={<FileText size={14} />}
          loading={exporting === "pdf"}
          onClick={() => void download("pdf")}
          style={{ width: 84 }}
        >
          PDF
        </Button>
        <Button
          icon={<Download size={14} />}
          loading={exporting === "xlsx"}
          onClick={() => void download("xlsx")}
          style={{ width: 90 }}
        >
          XLSX
        </Button>
        <Dropdown
          trigger={["click"]}
          dropdownRender={() => (
            <div className="rounded-xl p-4 shadow-xl bg-background-elevated border border-border-light max-h-96 overflow-auto">
              <Checkbox.Group
                value={columns}
                onChange={(v) => setColumns(v as string[])}
              >
                <div className="grid gap-2">
                  {fields.map((f) => (
                    <Checkbox key={f.key} value={f.key}>
                      {f.label}
                    </Checkbox>
                  ))}
                </div>
              </Checkbox.Group>
            </div>
          )}
        >
          <Button
            aria-label="Column visibility"
            icon={<Columns3 size={15} />}
          />
        </Dropdown>
        <Button
          aria-label="Refresh report"
          icon={<RefreshCw size={15} />}
          onClick={() => void preview.refetch()}
        />
      </div>
      <Table
        className="portal-data-table"
        rowKey={(_, i) => String(i)}
        loading={catalog.isLoading || preview.isFetching}
        dataSource={preview.data?.rows ?? []}
        scroll={{ x: "max-content" }}
        columns={[
          {
            title: "SR.NO",
            key: "number",
            width: 65,
            render: (_: unknown, __: unknown, i: number) =>
              (page - 1) * limit + i + 1,
          },
          ...fields
            .filter((f) => columns.includes(f.key))
            .map((f) => ({
              title: f.label,
              dataIndex: f.key,
              key: f.key,
              render: (value: unknown) => display(value, f.key),
            })),
        ]}
        pagination={{
          current: page,
          pageSize: limit,
          total: preview.data?.count ?? 0,
          showSizeChanger: true,
          pageSizeOptions: [10, 25, 50, 100],
          onChange: (p, size) => {
            setPage(size !== limit ? 1 : p);
            setLimit(size);
          },
          showTotal: (total, range) =>
            `Showing ${range[0]}-${range[1]} of ${total} Rows`,
        }}
      />
    </section>
  );
}
