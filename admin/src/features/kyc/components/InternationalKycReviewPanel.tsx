import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, message, Popconfirm, Tag } from "antd";
import { ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";

const errorText = (error: any) => error?.response?.data?.error || error?.message || "Could not complete this action";

export function InternationalKycReviewPanel({ userId }: { userId: string }) {
  const [note, setNote] = useState("");
  const queryClient = useQueryClient();
  const international = useQuery({
    queryKey: ["international-kyc", userId],
    queryFn: async () => (await api.get(`/international/sellers/${userId}`)).data,
  });
  const profile = international.data?.profiles?.find((item: any) => item.section === "kyc");
  const review = useMutation({
    mutationFn: async (status: "approved" | "rejected") =>
      (await api.put(`/international/sellers/${userId}/review/kyc`, {
        status,
        note: note.trim(),
        revision: profile.revision,
      })).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["international-kyc", userId] });
      setNote("");
      message.success("International KYC review saved");
    },
    onError: (error) => message.error(errorText(error)),
  });
  const download = async (doc: any) => {
    try {
      const { data } = await api.get(`/international/documents/${doc.id}`, { responseType: "blob" });
      const url = URL.createObjectURL(data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = doc.name;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      message.error(errorText(error));
    }
  };

  if (international.isLoading) return <p role="status">Loading international KYC…</p>;
  if (international.error) return <p role="alert">{errorText(international.error)}</p>;

  return <div className="bg-background-elevated border border-border-light rounded-xl overflow-hidden">
    <div className="px-4 sm:px-5 py-4 border-b border-border-light flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5">
        <span className="w-8 h-8 rounded-lg bg-primary-bg flex items-center justify-center"><ShieldCheck size={16} className="text-primary" /></span>
        <h3 className="text-sm font-semibold text-foreground">International KYC</h3>
      </div>
      <Tag color={profile?.status === "approved" ? "success" : profile?.status === "rejected" ? "error" : profile?.status === "pending" ? "warning" : "default"}>
        {profile?.status || "Not submitted"}
      </Tag>
    </div>
    {profile && <div className="px-4 sm:px-5 py-4 border-b border-border-light">
      <div className="wow-kyc-facts">
        {[["Legal name", profile.data?.companyName], ["Organisation", profile.data?.organisationType], ["Contact", profile.data?.contactName], ["Email", profile.data?.contactEmail], ["Phone", profile.data?.contactPhone], ["IEC", profile.data?.iec], ["GSTIN", profile.data?.gstin], ["AD code", profile.data?.adCode]].filter(([, value]) => value).map(([label, value]) => <div key={label}><small>{label}</small><strong>{value}</strong></div>)}
      </div>
      {profile.status === "pending" && <div className="wow-kyc-review-actions">
        <label className="block text-sm font-medium mb-2" htmlFor="international-kyc-note">Review note (required when rejecting)</label>
        <Input.TextArea id="international-kyc-note" value={note} onChange={event => setNote(event.target.value)} maxLength={1000} rows={3} />
        <div className="flex justify-end gap-2 mt-3">
          <Popconfirm title="Reject international KYC?" onConfirm={() => review.mutate("rejected")} okText="Reject" okButtonProps={{ danger: true }} disabled={!note.trim()}>
            <Button danger disabled={review.isPending || !note.trim()}>Reject</Button>
          </Popconfirm>
          <Popconfirm title="Approve international KYC and its documents?" onConfirm={() => review.mutate("approved")} okText="Approve">
            <Button type="primary" loading={review.isPending}>Approve</Button>
          </Popconfirm>
        </div>
      </div>}
    </div>}
    <div className="p-4 sm:p-5">
      <h4 className="text-xs font-semibold text-muted uppercase tracking-wider mb-3">Documents</h4>
      {international.data?.documents?.length ? <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {international.data.documents.map((doc: any) => <button key={doc.id} type="button" className="text-left rounded-lg border border-border-light p-4 hover:bg-surface-muted" onClick={() => void download(doc)}>
          <strong className="block text-sm text-foreground">{String(doc.kind).replace(/([A-Z])/g, " $1")}</strong>
          <span className="block text-sm text-muted break-all">{doc.name}</span>
          <small className="text-primary">Download for review</small>
        </button>)}
      </div> : <p className="text-sm text-muted">No international documents uploaded yet.</p>}
    </div>
  </div>;
}
