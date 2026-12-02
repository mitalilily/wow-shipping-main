import { useEffect, useMemo, useState } from "react";
import { Button, Card, DatePicker, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Table, Tag, message } from "antd";
import { CreditCard, Search, Save } from "lucide-react";
import PageHeader from "@/components/common/PageHeader";
import { api } from "@/lib/api";
import { formatCurrency } from "@/lib/utils";
import { useUsers } from "@/features/users/queries";
import type { UserListItem } from "@/features/users/types";

type Account = { id: string; userId: string; creditLimit: string | number; usedCredit: string | number; availableCredit: number; isActive: boolean; sellerName: string | null; name: string | null; email: string | null; sellerCode: string | null; dueDate: string | null; statementFrequency: string; statementDay: number; usageAlertThresholdPercent: number; settlementModes: string[] };
type CreditActivity = { id: string; type: string; amount: string | number; balanceBefore: string | number; balanceAfter: string | number; referenceId?: string | null; reason?: string | null; createdAt: string };

function activityLabel(type: string) {
  if (type === "historical_reconciliation") return "Historical adjustment audit — no new money movement";
  if (type === "usage_reconciliation") return "Credit usage reconciled to wallet";
  if (type === "wallet_repayment") return "Wallet credit repaid used credit";
  if (type === "manual_adjustment") return "Manual wallet adjustment";
  const labels: Record<string, string> = { limit_assigned: "Credit limit assigned", limit_updated: "Credit limit updated", status_changed: "Credit limit status changed", account_deleted: "Credit limit deleted", draw: "Credit used for booking", cod_adjustment: "COD remittance adjusted against credit" };
  return labels[type] || type.replace(/_/g, " ");
}

export default function CreditBillingPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [search, setSearch] = useState("");
  const [selectedUser, setSelectedUser] = useState<string>();
  const [activitySeller, setActivitySeller] = useState<Account | null>(null);
  const [activity, setActivity] = useState<CreditActivity[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [form] = Form.useForm();
  const users = useUsers({ page: 1, limit: 100, isActive: "true" });
  const selectedAccount = accounts.find((account) => account.userId === selectedUser);

  async function load() {
    const { data } = await api.get("/credit-billing/accounts", { params: { search: search || undefined } });
    setAccounts(data.accounts);
  }
  useEffect(() => {
    const refresh = () => { void load(); };
    refresh(); window.addEventListener("focus",refresh);
    return () => window.removeEventListener("focus",refresh);
  }, [search]);

  const assigned = accounts.length;
  const pendingUsed = accounts.reduce((sum, account) => sum + Number(account.usedCredit), 0);
  const totalLimit = accounts.reduce((sum, account) => sum + Number(account.creditLimit), 0);
  const sellerOptions = (users.data?.users ?? []).filter((u: UserListItem) => u.id).map((u) => ({ value: u.id, label: `${u.businessName || u.name || u.email || "Seller"} (${u.email || u.sellerCode || ""})` }));

  function selectAccount(account: Account) {
    setSelectedUser(account.userId);
    form.setFieldsValue({ creditLimit: Number(account.creditLimit), isActive: account.isActive, statementFrequency: account.statementFrequency, statementDay: account.statementDay, usageAlertThresholdPercent: account.usageAlertThresholdPercent, settlementModes: account.settlementModes });
  }
  function selectSeller(userId: string) {
    setSelectedUser(userId);
    const account = accounts.find((item) => item.userId === userId);
    form.setFieldsValue({ creditLimit: account ? Number(account.creditLimit) : 0, isActive: account?.isActive ?? true, statementFrequency: account?.statementFrequency ?? "monthly", statementDay: account?.statementDay ?? 1, usageAlertThresholdPercent: account?.usageAlertThresholdPercent ?? 80, settlementModes: account?.settlementModes ?? ["cod_deduction", "manual"] });
  }
  async function save(values: any) {
    if (!selectedUser) return;
    try {
      await api.put("/credit-billing/accounts", { ...values, userId: selectedUser, dueDate: values.dueDate?.toISOString(), settlementModes: values.settlementModes });
      message.success("Seller credit limit saved");
      await load();
    } catch (error: any) {
      message.error(error?.response?.data?.message || "Unable to save credit limit");
    }
  }
  async function toggleAccount(account: Account, isActive: boolean) {
    try {
      await api.patch(`/credit-billing/accounts/${account.userId}/status`, { isActive });
      message.success(`Credit limit ${isActive ? "activated" : "deactivated"}`);
      await load();
      if (selectedUser === account.userId) form.setFieldValue("isActive", isActive);
    } catch (error: any) {
      message.error(error?.response?.data?.message || "Unable to change credit limit status");
    }
  }
  async function deleteAccount(account: Account) {
    try {
      await api.delete(`/credit-billing/accounts/${account.userId}`);
      message.success("Credit limit deleted");
      if (selectedUser === account.userId) { setSelectedUser(undefined); form.resetFields(); }
      await load();
    } catch (error: any) {
      message.error(error?.response?.data?.message || "Unable to delete credit limit");
    }
  }
  async function showActivity(account: Account) {
    setActivitySeller(account); setActivityLoading(true);
    try {
      const { data } = await api.get("/credit-billing/transactions", { params: { userId: account.userId } });
      setActivity(data.transactions ?? []);
    } catch { message.error("Unable to load credit activity"); setActivity([]); }
    finally { setActivityLoading(false); }
  }

  const columns = useMemo(() => [
    { title: "SELLER", key: "seller", render: (_: unknown, row: Account) => <div><div className="font-medium">{row.sellerName || row.name || "-"}</div><div className="text-xs text-muted">{row.email}<br />{row.sellerCode || row.userId}</div></div> },
    { title: "CREDIT LIMIT", dataIndex: "creditLimit", render: (value: number) => formatCurrency(Number(value)) },
    { title: "USED", dataIndex: "usedCredit", render: (value: number) => <span className="text-amber-600">{formatCurrency(Number(value))}</span> },
    { title: "AVAILABLE", dataIndex: "availableCredit", render: (value: number) => <span className="text-emerald-600">{formatCurrency(Number(value))}</span> },
    { title: "STATUS", key: "status", render: (_: unknown, row: Account) => <Space size={8}><Tag color={row.isActive === false ? "default" : "green"}>{row.isActive === false ? "Inactive" : "Active"}</Tag><Popconfirm title={`${row.isActive ? "Deactivate" : "Activate"} this credit limit?`} description={row.isActive ? "New bookings will not use credit until it is activated again." : "New bookings may use the remaining credit."} onConfirm={() => void toggleAccount(row, !row.isActive)}><Switch size="small" checked={row.isActive !== false} /></Popconfirm></Space> },
    { title: "ACTION", key: "action", render: (_: unknown, row: Account) => <Space><Button size="small" onClick={() => selectAccount(row)}>Edit</Button><Button size="small" onClick={() => void showActivity(row)}>Activity</Button></Space> },
  ], []);

  return <div className="space-y-5">
    <PageHeader title="Prepaid Credit" subtitle="Assign seller credit limits and track credit usage." icon={CreditCard} />
    <div className="grid grid-cols-1 gap-4 md:grid-cols-4"><Card><div className="text-muted text-xs">ASSIGNED SELLERS</div><div className="text-xl font-semibold">{assigned}</div></Card><Card><div className="text-muted text-xs">TOTAL CREDIT LIMIT</div><div className="text-xl font-semibold">{formatCurrency(totalLimit)}</div></Card><Card><div className="text-muted text-xs">USED CREDIT</div><div className="text-xl font-semibold text-amber-600">{formatCurrency(pendingUsed)}</div></Card><Card><div className="text-muted text-xs">AVAILABLE CREDIT</div><div className="text-xl font-semibold text-emerald-600">{formatCurrency(totalLimit - pendingUsed)}</div></Card></div>
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.85fr)]">
      <Card title="Credit snapshot" extra={<Input allowClear prefix={<Search size={14} />} placeholder="Search seller, email, ID" value={search} onChange={(e) => setSearch(e.target.value)} />}><Table rowKey="userId" size="middle" pagination={{ pageSize: 10 }} columns={columns} dataSource={accounts} /></Card>
      <Card title={selectedAccount ? "Edit seller credit" : "Assign seller credit"}><Form form={form} layout="vertical" onFinish={save}><Form.Item label="Seller" required><Select showSearch optionFilterProp="label" value={selectedUser} onChange={selectSeller} options={sellerOptions} placeholder="Select seller" /></Form.Item><Form.Item name="creditLimit" label="Credit limit" rules={[{ required: true }]}><InputNumber min={0} precision={2} className="w-full" prefix="₹" /></Form.Item><Form.Item name="isActive" label="Credit limit status" valuePropName="checked"><Switch checkedChildren="Active" unCheckedChildren="Inactive" /></Form.Item><Form.Item name="dueDate" label="Credit due date"><DatePicker className="w-full" /></Form.Item><Space.Compact block><Form.Item name="statementFrequency" label="Statement frequency" className="w-1/2"><Select options={[{ label: "Weekly", value: "weekly" }, { label: "Monthly", value: "monthly" }]} /></Form.Item><Form.Item name="statementDay" label="Statement day" className="w-1/2"><InputNumber min={1} max={31} className="w-full" /></Form.Item></Space.Compact><Form.Item name="usageAlertThresholdPercent" label="Usage alert %"><InputNumber min={1} max={100} className="w-full" /></Form.Item><Form.Item name="settlementModes" label="Allowed settlement modes"><Select mode="multiple" options={[{ label: "COD deduction", value: "cod_deduction" }, { label: "Manual/offline", value: "manual" }]} /></Form.Item><Space><Button type="primary" htmlType="submit" icon={<Save size={14} />} disabled={!selectedUser}>Save credit</Button>{selectedAccount && <Popconfirm title="Delete this credit limit?" description="It will disappear from the active snapshot, while ledger history is retained. Outstanding credit must be settled first." onConfirm={() => void deleteAccount(selectedAccount)}><Button danger>Delete limit</Button></Popconfirm>}</Space></Form></Card>
    </div>
    <Modal title={`Credit activity - ${activitySeller?.sellerName || activitySeller?.name || activitySeller?.email || "Seller"}`} open={!!activitySeller} onCancel={() => setActivitySeller(null)} footer={null} width={850}><Table rowKey="id" loading={activityLoading} pagination={{ pageSize: 8 }} dataSource={activity} columns={[{ title: "ACTIVITY", render: (_: unknown, row: CreditActivity) => <div><div className="font-medium">{activityLabel(row.type)}</div><div className="text-xs text-muted">{row.reason || "Prepaid credit ledger entry; no wallet cash was added."}</div></div> }, { title: "AMOUNT", dataIndex: "amount", render: (value: number, row: CreditActivity) => <span className={row.type.startsWith("limit") ? "text-violet-600" : row.type === "cod_adjustment" ? "text-emerald-600" : "text-amber-600"}>{formatCurrency(Number(value))}</span> }, { title: "USED CREDIT AFTER", dataIndex: "balanceAfter", render: (value: number, row: CreditActivity) => row.type.startsWith("limit") || row.type === "status_changed" || row.type === "account_deleted" ? "-" : formatCurrency(Number(value)) }, { title: "REFERENCE", dataIndex: "referenceId", render: (value: string) => value || "-" }, { title: "DATE", dataIndex: "createdAt", render: (value: string) => new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) }]} /></Modal>
  </div>;
}
