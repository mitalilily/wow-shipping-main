import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Collapse, Form, Input, InputNumber, Modal, Segmented, Table, Tag } from "antd";
import { Copy, Landmark, QrCode } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { formatCurrency, formatDate } from "@/lib/utils";
import { useWalletRechargeSettings, WALLET_CREDIT_KEY, WALLET_QUERY_KEY, WALLET_TRANSACTIONS_KEY } from "@/queries/useWallet";

type PaymentMethod = "upi" | "bank";
type RechargeRequest = {
  id: string;
  status: "pending" | "paid" | "rejected" | "cancelled";
  created_at: string;
  reference: string;
  amount: string;
  payment_method: PaymentMethod;
  review_note: string;
};
type RechargeFields = { amount: number; reference: string };
const statuses = {
  pending: { label: "Pending review", color: "gold" },
  paid: { label: "Credited", color: "green" },
  rejected: { label: "Rejected", color: "red" },
  cancelled: { label: "Cancelled", color: "default" },
};
const historyKey = ["offline-recharges"];
const errorMessage = (error: unknown) => {
  const detail = error as { response?: { data?: { error?: string } } };
  return detail?.response?.data?.error || "Unable to update the recharge request";
};

function PaymentDetail({ label, value, copy }: { label: string; value: string; copy?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-border-light py-1.5 last:border-0">
      <dt className="text-muted">{label}</dt>
      <dd className="m-0 flex items-center gap-1 font-semibold text-foreground break-all">
        {value}
        {copy && <Button type="text" size="small" aria-label={`Copy ${label}`} icon={<Copy size={14} />}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              toast.success(`${label} copied`);
            } catch {
              toast.error("Copy unavailable. Select and copy the value.");
            }
          }} />}
      </dd>
    </div>
  );
}

export function OfflineRecharge() {
  const cache = useQueryClient();
  const [form] = Form.useForm<RechargeFields>();
  const [method, setMethod] = useState<PaymentMethod>("upi");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<File>();
  const [receiptError, setReceiptError] = useState("");
  const [page, setPage] = useState(1);
  const input = useRef<HTMLInputElement>(null);
  const credited = useRef(new Set<string>());
  const settings = useWalletRechargeSettings();
  const requests = useQuery({
    queryKey: [...historyKey, page],
    queryFn: async () => (await api.get<{ rows: RechargeRequest[]; pagination: { total: number } }>(
      "/operations/recharges", { params: { page } },
    )).data,
    refetchInterval: 20000,
    refetchOnWindowFocus: "always",
  });
  useEffect(() => {
    const paid = requests.data?.rows.filter((row) => row.status === "paid" && !credited.current.has(row.id)) ?? [];
    if (!paid.length) return;
    for (const row of paid) credited.current.add(row.id);
    for (const key of [WALLET_QUERY_KEY, WALLET_TRANSACTIONS_KEY, WALLET_CREDIT_KEY])
      void cache.invalidateQueries({ queryKey: key });
  }, [cache, requests.data]);
  const payment = settings.data?.payment;
  const min = settings.data?.minimumAmount ?? 1;
  const max = settings.data?.maximumAmount ?? 500000;

  async function submit(values: RechargeFields) {
    if (!receipt) {
      setReceiptError("Attach your successful payment receipt.");
      input.current?.focus();
      return;
    }
    const data = new FormData();
    data.append("amount", String(values.amount));
    data.append("reference", values.reference);
    data.append("paymentMethod", method);
    data.append("receipt", receipt);
    setBusy(true);
    try {
      await api.post("/operations/recharges", data, { headers: { "Content-Type": "multipart/form-data" } });
      form.resetFields();
      setReceipt(undefined);
      if (input.current) input.current.value = "";
      setPage(1);
      void cache.invalidateQueries({ queryKey: historyKey });
      toast.success("Payment receipt submitted for review");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function cancel(row: RechargeRequest) {
    Modal.confirm({
      title: "Cancel this recharge request?",
      content: "This stops wallet review. A bank or UPI payment you've already made remains with the recipient. You can submit the payment details again.",
      okText: "Cancel request",
      cancelText: "Keep request",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await api.post(`/operations/recharges/${row.id}/cancel`);
          toast.success("Recharge request cancelled");
        } catch (error) {
          toast.error(errorMessage(error));
        } finally {
          await cache.invalidateQueries({ queryKey: historyKey });
        }
      },
    });
  }

  return (
    <section aria-labelledby="wallet-recharge-title" className="min-w-0 lg:col-span-3 rounded-xl border border-border-light bg-background-elevated p-4 sm:p-5">
      <div className="mb-4">
        <h2 id="wallet-recharge-title" className="text-base font-bold text-foreground">Recharge wallet</h2>
        <p className="mt-1 text-sm text-muted">Pay with UPI or bank transfer, then submit your receipt for approval.</p>
      </div>
      <Segmented<PaymentMethod>
        block value={method} disabled={busy} onChange={setMethod}
        aria-label="Payment method"
        options={[
          { label: "UPI QR", value: "upi", icon: <QrCode size={15} /> },
          { label: "Bank transfer", value: "bank", icon: <Landmark size={15} /> },
        ]}
      />
      <div className="my-4 rounded-lg border border-border-light p-3">
        {settings.isPending ? <p className="text-sm">Loading payment details…</p> :
          !payment ? <Alert type="warning" message="Payment details are temporarily unavailable."
            action={<Button size="small" onClick={() => void settings.refetch()}>Retry</Button>} /> :
          method === "upi" ? (
            <div className="flex flex-col items-center gap-3 sm:flex-row">
              <a href={payment.upi.qr} download="wow-shippings-upi.png" aria-label="Download WOW Shippings payment QR">
                <img width={148} height={148} src={payment.upi.qr} alt="WOW Shippings UPI payment QR" className="block rounded-md bg-white" />
              </a>
              <div className="min-w-0 flex-1">
                <p className="mb-2 text-sm text-muted">Scan in your UPI app and confirm the recipient before paying.</p>
                <dl className="m-0 text-sm">
                  <PaymentDetail label="Payee" value={payment.upi.payee} />
                  <PaymentDetail label="UPI ID" value={payment.upi.id} copy />
                </dl>
              </div>
            </div>
          ) : (
            <dl className="m-0 text-sm">
              <PaymentDetail label="Account holder" value={payment.bank.holder} />
              <PaymentDetail label="Account number" value={payment.bank.account} copy />
              <PaymentDetail label="IFSC" value={payment.bank.ifsc} copy />
              <PaymentDetail label="Account type" value={payment.bank.accountType} />
              <PaymentDetail label="Branch" value={payment.bank.branch} />
            </dl>
          )}
      </div>
      <Form form={form} layout="vertical" disabled={busy} onFinish={submit}>
        <div className="grid gap-x-3 sm:grid-cols-2">
          <Form.Item name="amount" label="Paid amount (INR)" rules={[
            { required: true, message: "Enter the amount paid." },
            { type: "number", min, max, message: `Enter an amount from ${formatCurrency(min)} to ${formatCurrency(max)}.` },
          ]}>
            <InputNumber className="w-full" min={min} max={max} precision={2} placeholder="₹" />
          </Form.Item>
          <Form.Item name="reference" label={method === "upi" ? "UPI reference number" : "UTR / bank reference"}
            rules={[{ required: true, whitespace: true, message: "Enter the reference from your receipt." }]}>
            <Input maxLength={100} />
          </Form.Item>
        </div>
        <div className="mb-3">
          <label htmlFor="wallet-payment-receipt" className="mb-1 block text-sm font-medium text-foreground">Payment receipt</label>
          <input ref={input} type="file" id="wallet-payment-receipt" accept="image/png,image/jpeg,application/pdf" disabled={busy}
            aria-invalid={!!receiptError} aria-describedby="wallet-receipt-help"
            className="w-full max-w-full rounded-md border border-border-light p-2 text-sm text-foreground file:mr-2 file:rounded file:border-0 file:px-2 file:py-1"
            onChange={(e) => {
              const file = e.target.files?.[0];
              const invalid = file && (!["image/png", "image/jpeg", "application/pdf"].includes(file.type) || file.size > 5 * 1024 * 1024);
              if (invalid) e.target.value = "";
              setReceipt(invalid ? undefined : file);
              setReceiptError(invalid ? "Choose a JPG, PNG or PDF receipt up to 5 MB." : "");
            }} />
          <p id="wallet-receipt-help" className={receiptError ? "mt-1 text-sm text-red-600" : "mt-1 text-xs text-muted"} aria-live="polite">
            {receiptError || "JPG, PNG or PDF, up to 5 MB."}
          </p>
        </div>
        <Button type="primary" htmlType="submit" loading={busy}>Submit payment receipt</Button>
      </Form>
      <Collapse className="mt-4" items={[{
        key: "requests", label: "Recharge requests", children: requests.isError
          ? <Alert type="error" message="Unable to load recharge requests" action={<Button onClick={() => void requests.refetch()}>Retry</Button>} />
          : <Table<RechargeRequest> rowKey="id" size="small" scroll={{ x: 630 }} loading={requests.isLoading}
              dataSource={requests.data?.rows ?? []}
              pagination={{ current: page, pageSize: 25, total: requests.data?.pagination.total ?? 0, onChange: setPage, showSizeChanger: false }}
              columns={[
                { title: "Date", dataIndex: "created_at", render: formatDate },
                { title: "Reference", dataIndex: "reference" },
                { title: "Method", render: (_, row) => row.payment_method === "upi" ? "UPI QR" : "Bank transfer" },
                { title: "Amount", render: (_, row) => formatCurrency(Number(row.amount)) },
                { title: "Status", render: (_, row) => <Tag color={statuses[row.status].color}>{statuses[row.status].label}</Tag> },
                { title: "Review note", dataIndex: "review_note" },
                { title: "Action", render: (_, row) => row.status === "pending" && <Button size="small" onClick={() => cancel(row)}>Cancel request</Button> },
              ]} />,
      }]} />
    </section>
  );
}
