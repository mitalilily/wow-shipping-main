import { useEffect, useState } from "react";
import { Spin, Modal, Input, Empty } from "antd";
import {
  CheckCircle2,
  Clock,
  XCircle,
  Star,
  Landmark,
  Smartphone,
  FileText,
  Loader2,
  Copy,
  Check,
  ImageOff,
  Maximize2,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import {
  useAdminBankAccounts,
  useApproveBankAccount,
  useRejectBankAccount,
} from "../queries";
import { adminBankAccountApi } from "../api";
import { DocumentPreviewModal } from "@/features/kyc/components/DocumentPreviewModal";
import { formatDateTime } from "@/lib/utils";
import type { BankAccount } from "../types";

interface BankAccountsPanelProps {
  userId: string;
}

const STATUS_MAP = {
  pending: {
    icon: Clock,
    label: "Pending review",
    chip: "bg-amber-50 text-amber-700 border-amber-200",
    rail: "bg-amber-400",
  },
  approved: {
    icon: CheckCircle2,
    label: "Approved",
    chip: "bg-emerald-50 text-emerald-700 border-emerald-200",
    rail: "bg-emerald-500",
  },
  rejected: {
    icon: XCircle,
    label: "Rejected",
    chip: "bg-red-50 text-red-700 border-red-200",
    rail: "bg-red-500",
  },
} as const;

/**
 * Account numbers are shown in full — admins verify them against the cancelled
 * cheque, so masking made the tab unusable. Grouping in fours just makes the
 * digits scannable.
 */
function groupAccountNumber(num?: string): string {
  if (!num) return "—";
  return num.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
}

/** A small copy-to-clipboard affordance. */
function CopyBtn({ value, className = "" }: { value: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      }}
      title="Copy"
      className={`shrink-0 text-tertiary transition-colors hover:text-primary ${className}`}
    >
      {copied ? <Check size={13} className="text-green-500" /> : <Copy size={13} />}
    </button>
  );
}

/**
 * One label/value row. Rows stack into a bordered list so the details column
 * has the same visual weight as the cheque beside it — the earlier 2×2 grid
 * left most of the card empty.
 */
function Field({
  label,
  value,
  mono,
  copyValue,
  badge,
}: {
  label: string;
  value: string;
  mono?: boolean;
  copyValue?: string;
  badge?: React.ReactNode;
}) {
  return (
    <div className="group/f flex flex-1 items-center gap-3 px-3.5 py-2.5">
      <span className="w-[96px] shrink-0 text-[10px] font-semibold uppercase tracking-wide text-tertiary">
        {label}
      </span>
      <span
        className={`min-w-0 flex-1 truncate text-[13px] font-medium text-foreground ${mono ? "font-mono tracking-[0.02em]" : ""}`}
        title={value}
      >
        {value}
      </span>
      {badge}
      {copyValue && (
        <CopyBtn
          value={copyValue}
          className="opacity-0 transition-opacity group-hover/f:opacity-100"
        />
      )}
    </div>
  );
}

/**
 * The cheque lives behind an authenticated, private S3-backed endpoint, so it
 * can't be dropped straight into an <img src>. We pull it as a blob once per
 * account and hold the object URL for the lifetime of the card — the preview
 * and the enlarge modal share it, and it is revoked on unmount.
 */
function useChequeBlob(id: string, enabled: boolean) {
  const [state, setState] = useState<{
    url: string | null;
    mime: string;
    loading: boolean;
    failed: boolean;
  }>({ url: null, mime: "", loading: enabled, failed: false });

  useEffect(() => {
    if (!enabled) {
      setState({ url: null, mime: "", loading: false, failed: false });
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;

    setState({ url: null, mime: "", loading: true, failed: false });
    adminBankAccountApi
      .fetchChequeBlob(id)
      .then(({ url, mime }) => {
        objectUrl = url;
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        setState({ url, mime, loading: false, failed: false });
      })
      .catch(() => {
        if (!cancelled) setState({ url: null, mime: "", loading: false, failed: true });
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, enabled]);

  return state;
}

/**
 * Cheque preview. Sized so the account number, IFSC and holder name on the
 * cheque are legible in place — opening the modal should be the exception, not
 * the way you read it. `object-contain` keeps the whole cheque visible instead
 * of cropping the very digits being verified.
 */
function ChequePreview({
  account,
  onEnlarge,
}: {
  account: BankAccount;
  onEnlarge: (preview: { url: string; mime: string }) => void;
}) {
  const hasCheque = Boolean(account.cancelledCheque?.url);
  const { url, mime, loading, failed } = useChequeBlob(account.id, hasCheque);
  const isImage = mime.startsWith("image/");

  // h-full so the preview matches the height of the details list beside it
  // rather than dictating a taller card than the fields need.
  const frame =
    "relative w-full h-full min-h-[190px] rounded-xl border border-border-light bg-surface-muted overflow-hidden flex items-center justify-center";

  const body = (() => {
    if (!hasCheque) {
      return (
        <div className={`${frame} border-dashed`}>
          <div className="flex flex-col items-center gap-1.5 text-tertiary">
            <ImageOff size={20} />
            <span className="text-[11px] font-medium">No cheque uploaded</span>
          </div>
        </div>
      );
    }

    if (loading) {
      return (
        <div className={frame}>
          <Loader2 size={20} className="animate-spin text-tertiary" />
        </div>
      );
    }

    if (failed || !url) {
      return (
        <div className={`${frame} border-dashed`}>
          <div className="flex flex-col items-center gap-1.5 text-red-500">
            <ImageOff size={20} />
            <span className="text-[11px] font-medium">Preview unavailable</span>
          </div>
        </div>
      );
    }

    return (
      <button
        type="button"
        onClick={() => onEnlarge({ url, mime })}
        title="Click to enlarge"
        className={`${frame} group/c w-full cursor-zoom-in bg-white transition-colors hover:border-primary`}
      >
        {isImage ? (
          <img
            src={url}
            alt="Cancelled cheque"
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <div className="flex flex-col items-center gap-1.5 text-primary">
            <FileText size={22} />
            <span className="text-[11px] font-semibold">PDF · click to open</span>
          </div>
        )}

        <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-black/65 px-1.5 py-1 text-[9px] font-semibold text-white opacity-0 transition-opacity group-hover/c:opacity-100">
          <Maximize2 size={10} />
          Enlarge
        </span>
      </button>
    );
  })();

  return (
    <div className="flex w-full min-w-0 flex-col lg:flex-[7_1_0%]">
      <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-tertiary">
        Cancelled Cheque
      </p>
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  );
}

/** One payment method — details on the left, cheque preview alongside. */
function BankCard({
  account,
  onEnlarge,
  onApprove,
  onReject,
  actionsBusy,
}: {
  account: BankAccount;
  onEnlarge: (preview: { url: string; mime: string }) => void;
  onApprove: (account: BankAccount) => void;
  onReject: (account: BankAccount) => void;
  actionsBusy: boolean;
}) {
  const isUpi = account.type === "upi";
  const status = STATUS_MAP[account.status];
  const StatusIcon = status.icon;

  return (
    <div className="relative overflow-hidden rounded-xl border border-border-light bg-background-elevated">
      {/* Status rail */}
      <span className={`absolute inset-y-0 left-0 w-[3px] ${status.rail}`} />

      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-border-light py-3 pl-5 pr-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-bg text-primary">
            {isUpi ? <Smartphone size={17} /> : <Landmark size={17} />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="truncate text-sm font-semibold text-foreground">
                {isUpi ? "UPI" : account.bankName || "Bank Account"}
              </p>
              {account.isPrimary && (
                <span
                  title="Primary payout method"
                  className="inline-flex items-center gap-0.5 rounded bg-blue-50 px-1.5 py-0.5 text-[9px] font-bold text-blue-600"
                >
                  <Star size={9} className="fill-blue-600" />
                  Primary
                </span>
              )}
            </div>
            <p className="text-[11px] text-muted">
              {isUpi ? "UPI Payment" : "Bank Transfer"} · Added{" "}
              {formatDateTime(account.createdAt)}
            </p>
          </div>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${status.chip}`}
        >
          <StatusIcon size={11} />
          {status.label}
        </span>
      </div>

      {/* Body — details list on the left, cheque alongside at matching height */}
      <div className="flex flex-col gap-5 py-4 pl-5 pr-4 lg:flex-row lg:items-stretch">
        {/* 30 / 70 split — the cheque is the thing being read, the fields just
            need to be checkable against it. */}
        <div className="flex min-w-0 flex-col lg:flex-[3_1_0%]">
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-tertiary">
            {isUpi ? "UPI Details" : "Account Details"}
          </p>
          <div className="flex flex-1 flex-col divide-y divide-border-light/70 overflow-hidden rounded-xl border border-border-light">
          <Field label="Account Holder" value={account.accountHolderName} />

          {isUpi ? (
            <Field
              label="UPI ID"
              value={account.upiId || "—"}
              copyValue={account.upiId}
              badge={
                account.upiVerified ? (
                  <ShieldCheck size={13} className="shrink-0 text-green-500" />
                ) : undefined
              }
            />
          ) : (
            <>
              <Field
                label="Account Number"
                value={groupAccountNumber(account.accountNumber)}
                mono
                copyValue={account.accountNumber}
              />
              <Field
                label="IFSC Code"
                value={account.ifscCode || "—"}
                mono
                copyValue={account.ifscCode}
              />
              <Field
                label="Account Type"
                value={
                  account.accountType
                    ? account.accountType.charAt(0).toUpperCase() + account.accountType.slice(1)
                    : "—"
                }
              />
              <Field label="Branch" value={account.branchName || "—"} />
            </>
          )}
          </div>
        </div>

        {!isUpi && <ChequePreview account={account} onEnlarge={onEnlarge} />}
      </div>

      {/* Rejection reason */}
      {account.status === "rejected" && account.rejectionReason && (
        <div className="mx-4 mb-4 ml-5 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
          <p className="text-xs text-red-600">
            <span className="font-semibold">Rejection reason:</span> {account.rejectionReason}
          </p>
        </div>
      )}

      {/* Actions */}
      {account.status === "pending" && (
        <div className="flex items-center justify-end gap-2 border-t border-border-light bg-surface-muted/40 py-2.5 pl-5 pr-4">
          <button
            onClick={() => onReject(account)}
            disabled={actionsBusy}
            className="rounded-lg bg-red-50 px-3.5 py-1.5 text-xs font-bold text-red-600 transition-colors hover:bg-red-100 disabled:opacity-50"
          >
            Reject
          </button>
          <button
            onClick={() => onApprove(account)}
            disabled={actionsBusy}
            className="rounded-lg bg-green-600 px-3.5 py-1.5 text-xs font-bold text-white transition-colors hover:bg-green-700 disabled:opacity-50"
          >
            Approve
          </button>
        </div>
      )}
    </div>
  );
}

export function BankAccountsPanel({ userId }: BankAccountsPanelProps) {
  const { data: accounts, isLoading } = useAdminBankAccounts(userId);
  const approveMutation = useApproveBankAccount(userId);
  const rejectMutation = useRejectBankAccount(userId);

  const [rejectModal, setRejectModal] = useState<{ id: string; name: string } | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // Enlarged cheque. The object URL belongs to the card's ChequePreview, so we
  // only borrow it here — never revoke it on close.
  const [chequePreview, setChequePreview] = useState<{ url: string; mime: string } | null>(null);

  const handleApprove = async (account: BankAccount) => {
    try {
      await approveMutation.mutateAsync(account.id);
      toast.success("Bank account approved");
    } catch (err: any) {
      toast.error(err.message || "Failed to approve");
    }
  };

  const handleReject = async () => {
    if (!rejectModal || !rejectReason.trim()) return;
    try {
      await rejectMutation.mutateAsync({ id: rejectModal.id, reason: rejectReason.trim() });
      toast.success("Bank account rejected");
      setRejectModal(null);
      setRejectReason("");
    } catch (err: any) {
      toast.error(err.message || "Failed to reject");
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Spin />
      </div>
    );
  }

  if (!accounts || accounts.length === 0) {
    return (
      <div className="py-16">
        <Empty description="No bank accounts added by this user" />
      </div>
    );
  }

  const pendingCount = accounts.filter((a) => a.status === "pending").length;

  return (
    <div className="pt-1">
      {/* Tab summary */}
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold text-foreground">Payment Methods</h3>
        <span className="text-[11px] text-tertiary">
          {accounts.length} added
          {pendingCount > 0 && (
            <>
              {" · "}
              <span className="font-semibold text-amber-600">{pendingCount} awaiting review</span>
            </>
          )}
        </span>
      </div>

      <div className="flex flex-col gap-4">
        {accounts.map((account) => (
          <BankCard
            key={account.id}
            account={account}
            onEnlarge={setChequePreview}
            onApprove={handleApprove}
            onReject={(a) =>
              setRejectModal({
                id: a.id,
                name:
                  a.type === "upi"
                    ? a.upiId || "UPI"
                    : `${a.bankName ? `${a.bankName} · ` : ""}${a.accountNumber || ""}`,
              })
            }
            actionsBusy={approveMutation.isPending || rejectMutation.isPending}
          />
        ))}
      </div>

      {/* Enlarged cancelled cheque */}
      <DocumentPreviewModal
        open={!!chequePreview}
        onClose={() => setChequePreview(null)}
        url={chequePreview?.url || ""}
        mime={chequePreview?.mime}
        title="Cancelled Cheque"
      />

      {/* Reject modal */}
      <Modal
        title={`Reject account ${rejectModal?.name || ""}`}
        open={!!rejectModal}
        onCancel={() => {
          setRejectModal(null);
          setRejectReason("");
        }}
        onOk={handleReject}
        okText="Reject"
        okButtonProps={{
          danger: true,
          disabled: !rejectReason.trim() || rejectMutation.isPending,
          loading: rejectMutation.isPending,
        }}
      >
        <div className="py-2">
          <label className="block text-xs font-medium text-foreground mb-1.5">
            Rejection reason
          </label>
          <Input.TextArea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Enter the reason for rejection"
            rows={3}
          />
        </div>
      </Modal>
    </div>
  );
}
