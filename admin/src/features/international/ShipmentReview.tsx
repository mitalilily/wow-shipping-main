import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
const label = (key: string) =>
  (
    ({
      csbv: "CSB-V",
      gstin: "GSTIN",
      iec: "IEC",
      adCode: "AD code",
      documentIds: "Attached documents",
      complianceVersion: "Form version",
    }) as Record<string, string>
  )[key] ||
  key.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase());
export function ReviewValues({ data }: { data: any }) {
  return (
    <dl className="wow-field-grid">
      {Object.entries(data || {}).map(([key, value]) => (
        <div key={key}>
          <dt className="text-sm text-muted">{label(key)}</dt>
          <dd style={{ overflowWrap: "anywhere" }}>
            {Array.isArray(value) ? (
              value.map((v, i) => (
                <div key={i} className="border rounded-lg p-3 my-2">
                  {v && typeof v === "object" ? (
                    <ReviewValues data={v} />
                  ) : (
                    String(v)
                  )}
                </div>
              ))
            ) : value && typeof value === "object" ? (
              <ReviewValues data={value} />
            ) : typeof value === "boolean" ? (
              value ? (
                "Yes"
              ) : (
                "No"
              )
            ) : (
              String(value ?? "—")
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function ShipmentReview({
  id,
  basePath,
  client,
  onClose,
}: {
  id: string;
  basePath: string;
  client: any;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const detail = useQuery({
    queryKey: [basePath, "order", id],
    queryFn: async () => (await client.get(`${basePath}/orders/${id}`)).data,
  });
  const review = useMutation({
    mutationFn: (status: string) =>
      client.put(`${basePath}/orders/${id}/clearance`, {
        status,
        note,
        fingerprint: detail.data.fingerprint,
      }),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: [basePath, "order", id] }),
  });
  const reconcile = useMutation({
    mutationFn: () => client.post(`${basePath}/orders/${id}/reconcile-skynet`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [basePath] });
    },
  });
  const download = async (doc: any) => {
    try {
      const { data } = await client.get(`${basePath}/documents/${doc.id}`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(data);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setNote("Unable to download document. Reload and retry.");
    }
  };
  return (
    <section className="wow-section" aria-label="Shipment clearance review">
      <div className="wow-row">
        <h2>Shipment clearance review</h2>
        <button className="wow-secondary" onClick={onClose}>
          Close review
        </button>
      </div>
      {detail.isLoading && <p>Loading shipment…</p>}
      {(detail.error || review.error || reconcile.error) && (
        <p role="alert">
          {(detail.error || (review.error as any) || (reconcile.error as any))
            ?.response?.data?.error || "Unable to complete review"}
        </p>
      )}
      {detail.data && (
        <>
          <h3>
            {detail.data.reference} · {detail.data.status}
          </h3>
          {detail.data.pricing && (
            <section aria-label="Internal shipment pricing">
              <h3>Internal pricing � Admin only</h3>
              {detail.data.pricing.accepted ? (
                <p>
                  Courier cost: INR {detail.data.pricing.accepted.provider_cost}{" "}
                  � Selling price: INR{" "}
                  {detail.data.pricing.accepted.selling_price} � Markup:{" "}
                  {detail.data.pricing.accepted.markup_percent}% � Billing:{" "}
                  {detail.data.pricing.accepted.status}
                </p>
              ) : (
                <>
                  <p>
                    Current quote � expires{" "}
                    {new Date(detail.data.pricing.expiresAt).toLocaleString()}
                  </p>
                  {detail.data.pricing.offers?.map((offer: any) => (
                    <p key={offer.id}>
                      {offer.service} � Courier cost: INR{" "}
                      {offer.providerCost ?? "Unavailable"} � Seller price: INR{" "}
                      {offer.sellingPrice ?? "Unavailable"} � Markup:{" "}
                      {offer.markupPercent ?? "Unconfigured"}%
                    </p>
                  ))}
                </>
              )}
              <p>
                Pending submissions and cancellation refunds must be reconciled
                before any manual wallet adjustment. Do not retry an uncertain
                shipment.
              </p>
            </section>
          )}
          {!basePath.startsWith("/demo") &&
            detail.data.carrier === "skynet" &&
            detail.data.status === "booking_pending" && (
              <div className="wow-notice">
                <p>
                  Check the original tracking number with SkyNet. This action
                  only reconciles a confirmed shipment and never submits a new
                  booking.
                </p>
                <button
                  type="button"
                  className="wow-secondary"
                  disabled={reconcile.isPending}
                  onClick={() => reconcile.mutate()}
                >
                  {reconcile.isPending
                    ? "Checking SkyNet…"
                    : "Reconcile SkyNet booking"}
                </button>
              </div>
            )}
          <details open>
            <summary>Shipment information</summary>
            <ReviewValues data={detail.data.data} />
          </details>
          <details>
            <summary>Exporter identity & registrations</summary>
            <ReviewValues data={detail.data.exporter} />
          </details>
          <details>
            <summary>Pickup address & contact</summary>
            <ReviewValues data={detail.data.pickup} />
          </details>
          <h3>Shipment document pack</h3>
          {detail.data.documents.map((d: any) => (
            <button
              type="button"
              key={d.id}
              className="wow-secondary m-2"
              onClick={() => download(d)}
            >
              {label(d.kind)} · {d.name}
            </button>
          ))}
          {detail.data.review && (
            <div className="wow-notice">
              <ReviewValues data={detail.data.review} />
            </div>
          )}
          {!basePath.startsWith("/demo") &&
            ["draft", "ready"].includes(detail.data.status) && (
              <>
                <label className="wow-field">
                  <span>
                    Carrier clearance acceptance / rejection instructions
                  </span>
                  <textarea
                    minLength={10}
                    maxLength={2000}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Record the confirmed route, service eligibility, permits, duty payer and how documents/fields absent from the carrier API will be filed."
                  />
                </label>
                <p className="wow-description">
                  Approval certifies review of this exact shipment and exporter
                  revision. Updating either requires a new review. This is not a
                  customs release or permission to ship prohibited goods.
                </p>
                <div className="wow-form-actions">
                  {["approved", "rejected"].map((status) => (
                    <button
                      key={status}
                      className={
                        status === "approved" ? "wow-primary" : "wow-secondary"
                      }
                      disabled={review.isPending || note.trim().length < 10}
                      onClick={() => review.mutate(status)}
                    >
                      {status === "approved"
                        ? "Approve clearance pack"
                        : "Reject / request changes"}
                    </button>
                  ))}
                </div>
              </>
            )}
        </>
      )}
    </section>
  );
}
