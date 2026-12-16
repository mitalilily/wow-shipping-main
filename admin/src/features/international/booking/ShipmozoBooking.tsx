// Shared booking flow mirrored from seller panel; keep API contracts aligned.
import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { Field, Notice, Section, errorMessage } from "./common";
export function ShipmozoBooking({
  form,
  setForm,
  id,
  booked,
  pending,
  onError,
  autoQuote,
}: {
  form: any;
  setForm: (value: any) => void;
  id?: string;
  booked: boolean;
  pending: boolean;
  onError?: (error: unknown) => void;
  autoQuote?: boolean;
}) {
  const qc = useQueryClient();
  const [quote, setQuote] = useState<any>(),
    [courierId, setCourierId] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [result, setResult] = useState<any>();
  const quotedOffer = quote?.offers.find((offer: any) => String(offer.id) === courierId);
  const formSnapshot = JSON.stringify(form);
  const staleQuote = quote && quote.formSnapshot !== formSnapshot;
  const shortfall =
    typeof quote?.walletBalance === "number" && quotedOffer
      ? quotedOffer.total - quote.walletBalance
      : 0;
  const formatINR = (amount: number) =>
    new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(amount);
  const values = form.shipmozo || {};
  const change = (key: string, value: string) => {
    setForm({ ...form, shipmozo: { ...values, [key]: value } });
    setQuote(undefined);
    setConfirmed(false);
  };
  useEffect(() => {
    const filing =
      form.shipmentType === "documents"
        ? "DCSB4"
        : form.customsRoute === "CSB-V"
          ? "CSB5"
          : form.customsRoute === "CSB-IV"
            ? "SCSB4"
            : "";
    const derived: any = {};
    if (filing && values.shipmentPurpose !== filing)
      derived.shipmentPurpose = filing;
    if (
      ["DDP", "DAP"].includes(form.preferences?.incoterm) ||
      ["sender", "recipient"].includes(form.dutyPayer)
    ) {
      const terms =
        form.preferences.incoterm === "DDP" ||
        (form.preferences.incoterm !== "DAP" && form.dutyPayer === "sender")
          ? "DDP"
          : "DDU";
      if (values.incoterms !== terms) derived.incoterms = terms;
    }
    if (
      ["FOB", "CIF"].includes(form.preferences?.incoterm) &&
      values.invoiceTerms !== form.preferences.incoterm
    )
      derived.invoiceTerms = form.preferences.incoterm;
    if (form.preferences?.igst === "C" && values.exportType !== "NA")
      derived.exportType = "NA";
    if (Object.keys(derived).length)
      setForm((f: any) => ({ ...f, shipmozo: { ...f.shipmozo, ...derived } }));
  }, [
    form.shipmentType,
    form.customsRoute,
    form.preferences?.incoterm,
    form.preferences?.igst,
    form.dutyPayer,
    values.shipmentPurpose,
    values.incoterms,
    values.invoiceTerms,
    values.exportType,
    setForm,
  ]);
  const automaticallyQuoted = useRef("");
  const action = useMutation({
    mutationFn: async (kind: string) => {
      if (kind === "label") {
        const r = await api.get(`/international/shipmozo/orders/${id}/label`, {
          responseType: "blob",
        });
        const url = URL.createObjectURL(r.data);
        const a = document.createElement("a");
        a.href = url;
        a.download = "shipping-label.pdf";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return;
      }
      if (kind === "tracking")
        return (await api.get(`/international/shipmozo/orders/${id}/tracking`))
          .data;
      if (kind === "quote")
        await api.put(`/international/bookings/${id}`, {
          data: form,
          submit: false,
        });
      if (kind === "book" && staleQuote)
        throw new Error("Shipment details changed. Load a fresh quote before booking.");
      const response = (
        await api.post(
          `/international/shipmozo/orders/${id}/${kind}`,
          kind === "book"
            ? {
                quoteId: quote?.quoteId,
                courierId,
                acceptedTotal: quotedOffer?.total,
                expectedData: form,
                confirmLive: confirmed,
              }
            : {},
        )
      ).data;
      return kind === "quote" ? { ...response, formSnapshot } : response;
    },
    onError: (error) => onError?.(error),
    onSuccess: (data, kind) => {
      if (kind === "quote") {
        setQuote(data);
        setCourierId(
          data.offers?.some(
            (o: any) => String(o.id) === String(form.requestedCourierId),
          )
            ? String(form.requestedCourierId)
            : "",
        );
        setConfirmed(false);
        return;
      }
      setResult(data);
      qc.invalidateQueries({ queryKey: ["international-order", id] });
      qc.invalidateQueries({ queryKey: ["international-orders"] });
    },
  });
  useEffect(() => {
    if (
      autoQuote &&
      id &&
      automaticallyQuoted.current !== id &&
      !booked &&
      !pending
    ) {
      automaticallyQuoted.current = id;
      action.mutate("quote");
    }
  }, [autoQuote, id, booked, pending]);
  return (
    <Section
      title="International courier booking"
      description="Save your shipment to load live offers, select a courier and confirm booking."
    >
      {action.error && <Notice error>{errorMessage(action.error)}</Notice>}
      {pending && (
        <Notice>
          This shipment has been submitted. Confirmation needs reconciliation
          before another booking can be created.
        </Notice>
      )}
      <fieldset
        disabled={booked || pending || action.isPending}
        className="grid grid-cols-1 md:grid-cols-2 gap-4"
      >
        {form.shipmentType === "documents" && (
          <Field label="Document declaration value">
            <input
              type="number"
              min="0"
              value={values.documentValue ?? ""}
              onChange={(e) => change("documentValue", e.target.value)}
            />
          </Field>
        )}
        {values.shipmentPurpose === "CSB5" && (
          <>
            <Field label="Invoice terms">
              <select
                value={values.invoiceTerms || ""}
                onChange={(e) => change("invoiceTerms", e.target.value)}
              >
                <option value="">Select terms</option>
                <option>FOB</option>
                <option>CIF</option>
              </select>
            </Field>
            <Field label="Export type">
              <select
                value={values.exportType || ""}
                onChange={(e) => change("exportType", e.target.value)}
              >
                <option value="">Select export type</option>
                <option value="NA">Payment of duties</option>
                <option value="BOND">Bond</option>
                <option value="UT">LUT / undertaking</option>
              </select>
            </Field>
            {["BOND", "UT"].includes(values.exportType) && (
              <Field label="LUT / bond issue date">
                <input
                  type="date"
                  value={values.lutIssueDate || ""}
                  onChange={(e) => change("lutIssueDate", e.target.value)}
                />
              </Field>
            )}
          </>
        )}
        <Field label="GST e-waybill, when applicable" optional>
          <input
            inputMode="numeric"
            maxLength={12}
            value={values.ewaybill || ""}
            onChange={(e) => change("ewaybill", e.target.value)}
          />
        </Field>
      </fieldset>
      {!booked && !pending && (
        <div className="space-y-3">
          <button
            type="button"
            className="btn-secondary"
            disabled={!id || action.isPending}
            onClick={() => action.mutate("quote")}
          >
            Load live courier offers
          </button>
          {staleQuote && <Notice>Shipment details changed. Load a fresh quote before booking.</Notice>}
          {quote && !staleQuote && (
            <>
              <Field label="Courier service">
                <select
                  value={courierId}
                  onChange={(e) => {
                    setCourierId(e.target.value);
                    setConfirmed(false);
                  }}
                >
                  <option value="">Select courier</option>
                  {quote.offers.map((r: any) => (
                    <option key={r.id} value={r.id}>
                      {r.name} · INR {r.total}
                    </option>
                  ))}
                </select>
              </Field>
              <Notice>
                {quote.billing}. Offers expire at{" "}
                {new Date(quote.expiresAt).toLocaleTimeString()}.
              </Notice>
              {shortfall > 0.004 && (
                <Notice error>
                  Shipping costs {formatINR(quotedOffer.total)}. The wallet has {formatINR(quote.walletBalance)}.
                  Add {formatINR(shortfall)} and reload courier offers.
                </Notice>
              )}
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                I authorise this live shipment and reservation of the displayed
                shipping price from my WOW wallet.
              </label>
              <button
                type="button"
                className="btn-primary"
                disabled={!confirmed || !courierId || shortfall > 0.004 || action.isPending}
                onClick={() => action.mutate("book")}
              >
                Book shipment
              </button>
            </>
          )}
        </div>
      )}
      {booked && (
        <div className="flex flex-wrap gap-3">
          {["label", "tracking", "pickup", "cancel"].map((kind) => (
            <button
              key={kind}
              type="button"
              className="btn-secondary"
              disabled={action.isPending}
              onClick={() => action.mutate(kind)}
            >
              {kind === "label"
                ? "Download label"
                : kind === "tracking"
                  ? "Track shipment"
                  : kind === "pickup"
                    ? "Schedule pickup"
                    : "Cancel shipment"}
            </button>
          ))}
        </div>
      )}
      {result && (
        <Notice>
          {result.awb
            ? `Shipment booked · ${result.awb}`
            : result.tracking
              ? `Courier status: ${result.tracking.current_status || "Awaiting scan"}`
              : "Courier action completed"}
        </Notice>
      )}
    </Section>
  );
}
