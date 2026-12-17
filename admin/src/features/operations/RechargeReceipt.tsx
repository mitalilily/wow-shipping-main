import { useEffect, useState } from "react";
import { Alert, Button } from "antd";
import { Download, ReceiptText } from "lucide-react";
import { api } from "@/lib/api";

export function RechargeReceipt({ requestId, available }: { requestId: string; available: boolean }) {
  const [proof, setProof] = useState<{ url: string; mime: string }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => () => {
    if (proof) URL.revokeObjectURL(proof.url);
  }, [proof]);

  if (!available) return <Alert className="mb-4" type="info" message="This older request was submitted without an attachment." />;
  return (
    <div className="mb-4 rounded-lg border border-border-light p-3">
      <div className="flex items-center justify-between gap-2">
        <strong>Payment receipt</strong>
        {proof ? (
          <Button href={proof.url} download={`payment-receipt.${proof.mime === "application/pdf" ? "pdf" : proof.mime === "image/png" ? "png" : "jpg"}`}
            icon={<Download size={15} />}>Download receipt</Button>
        ) : (
          <Button loading={loading} icon={<ReceiptText size={15} />} onClick={async () => {
            setLoading(true);
            setError(false);
            try {
              const { data } = await api.get<Blob>(`/operations/recharges/${requestId}/receipt`, { responseType: "blob" });
              setProof({ url: URL.createObjectURL(data), mime: data.type });
            } catch {
              setError(true);
            } finally {
              setLoading(false);
            }
          }}>Open receipt</Button>
        )}
      </div>
      {proof?.mime.startsWith("image/") && <img src={proof.url} alt="Seller's payment receipt" className="mt-3 max-h-[55vh] max-w-full rounded object-contain" />}
      {proof?.mime === "application/pdf" && <p className="mt-2 text-sm text-muted">Download the PDF to review the receipt.</p>}
      {error && <Alert className="mt-2" type="error" message="Unable to load the receipt. Try opening it again." />}
    </div>
  );
}
