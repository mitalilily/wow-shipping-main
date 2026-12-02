import { useEffect, useState } from "react";
import { Alert, DatePicker, Form, Input, InputNumber, Modal, message, Segmented, Spin } from "antd";
import { formatCurrency } from "@/lib/utils";
import { useCreditRemittance } from "../queries";
import { codRemittanceApi } from "../api";
import type { CreditSettlementPreview } from "../types";
import type { CodRemittanceItem } from "../types";

interface Props {
  open: boolean;
  onClose: () => void;
  remittance: CodRemittanceItem | null;
}

function toAmount(value: unknown): number {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
}

export default function CreditModal({ open, onClose, remittance }: Props) {
  const [form] = Form.useForm();
  const creditMutation = useCreditRemittance();
  const [mode, setMode] = useState<"manual" | "credit">("manual");
  const [summary, setSummary] = useState<CreditSettlementPreview | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode("manual");
    setSummary(null);
    form.setFieldsValue({ amount: toAmount(remittance?.remittableAmount) });
  }, [form, open, remittance]);

  useEffect(() => {
    if (!open || !remittance || mode !== "credit") return;
    setLoadingSummary(true);
    codRemittanceApi.creditSettlementPreview([remittance.id]).then((result) => setSummary(result.settlements[0] ?? null)).finally(() => setLoadingSummary(false));
  }, [open, remittance, mode]);

  function handleSubmit() {
    if (!remittance) return;
    if (mode === "credit") {
      if (!summary) return;
      if (summary.bankPayout > 0 && !form.getFieldValue("utrNumber")?.trim()) {
        form.setFields([{ name: "utrNumber", errors: ["UTR is required for the bank payout"] }]);
        return;
      }
      codRemittanceApi.settleAgainstCredit([remittance.id], form.getFieldValue("utrNumber")).then(() => { message.success("COD adjusted against credit"); form.resetFields(); onClose(); }).catch((err: any) => message.error(err?.response?.data?.error || "Credit adjustment failed"));
      return;
    }
    form.validateFields().then((values) => {
      creditMutation.mutate(
        {
          id: remittance.id,
          utrNumber: values.utrNumber,
          creditDate:
            values.creditDate && typeof values.creditDate.toISOString === "function"
              ? values.creditDate.toISOString()
              : undefined,
          amount: toAmount(values.amount),
          notes: values.notes,
        },
        {
          onSuccess: () => {
            message.success("Offline COD payout recorded");
            form.resetFields();
            onClose();
          },
          onError: (err: any) => {
            message.error(err?.response?.data?.error || "Failed to record payout");
          },
        },
      );
    });
  }

  return (
    <Modal
      title="Settle COD remittance"
      open={open}
      onCancel={onClose}
      onOk={handleSubmit}
      confirmLoading={creditMutation.isPending}
      okText="Mark as Settled"
      destroyOnClose
    >
      <Segmented block value={mode} onChange={(value) => setMode(value as "manual" | "credit")} options={[{ label: "Manual payout", value: "manual" }, { label: "Credit adjustment", value: "credit" }]} className="mb-4" />
      <Alert
        type="info"
        showIcon
        className="mb-4"
        message="Use this after the COD amount has been transferred outside the panel."
        description="This updates the admin and seller remittance records. It does not initiate a bank transfer or add money to the seller wallet."
      />

      {remittance && (
        <div className="mb-4 p-3 rounded-lg bg-background-elevated border border-border-light text-sm space-y-1">
          <div>
            <span className="text-muted">Order:</span>{" "}
            <span className="font-medium">{remittance.orderNumber}</span>
          </div>
          <div>
            <span className="text-muted">AWB:</span>{" "}
            <span className="font-medium">{remittance.awbNumber}</span>
          </div>
          <div>
            <span className="text-muted">Remittable Amount:</span>{" "}
            <span className="font-bold text-emerald-600">
              {formatCurrency(toAmount(remittance.remittableAmount))}
            </span>
          </div>
        </div>
      )}

      {mode === "credit" ? (
        loadingSummary ? <Spin /> : summary && <div className="space-y-2 rounded-lg border border-border-light bg-background-elevated p-3 text-sm">
          <div className="grid grid-cols-2 gap-2"><span>Assigned limit</span><b>{formatCurrency(summary.assignedLimit)}</b><span>Used credit</span><b>{formatCurrency(summary.usedCredit)}</b><span>Available credit</span><b className="text-emerald-600">{formatCurrency(summary.availableCredit)}</b><span>Total remittance</span><b>{formatCurrency(summary.totalRemittance)}</b><span>Adjusted against credit</span><b className="text-emerald-600">{formatCurrency(summary.creditAdjustment)}</b><span>Credit limit after settlement</span><b>{formatCurrency(summary.assignedLimit)}</b><span>Used credit after settlement</span><b>{formatCurrency(summary.usedCreditAfterSettlement)}</b><span>Available credit after settlement</span><b className="text-emerald-600">{formatCurrency(summary.availableCreditAfterSettlement)}</b><span>Bank payout</span><b>{formatCurrency(summary.bankPayout)}</b></div>
          <Form form={form} layout="vertical"><Form.Item name="utrNumber" label="Bank payout UTR" rules={summary.bankPayout > 0 ? [{ required: true, message: "UTR is required for a bank payout" }] : []}><Input placeholder={summary.bankPayout > 0 ? "Required for bank payout" : "Optional when payout is zero"} /></Form.Item></Form>
        </div>
      ) : <Form form={form} layout="vertical">
        <Form.Item name="utrNumber" label="UTR Number">
          <Input placeholder="Bank transaction reference" />
        </Form.Item>
        <Form.Item name="creditDate" label="Credit Date">
          <DatePicker className="w-full" />
        </Form.Item>
        <Form.Item
          name="amount"
          label="Paid Amount"
          rules={[{ required: true, message: "Enter the paid amount" }]}
        >
          <InputNumber className="w-full" min={0.01} precision={2} prefix="₹" />
        </Form.Item>
        <Form.Item name="notes" label="Notes">
          <Input.TextArea rows={2} placeholder="Optional notes" />
        </Form.Item>
      </Form>}
    </Modal>
  );
}
