import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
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
  const values = form.shipmozo || {};
  const change = (key: string, value: string) => {
    setForm({ ...form, shipmozo: { ...values, [key]: value } });
    setQuote(undefined);
    setConfirmed(false);
  };
  const countries = useQuery({
    queryKey: ["shipmozo-countries"],
    queryFn: async () => (await api.get("/shipmozo/countries")).data.countries,
  });
  const country = countries.data?.find((c: any) =>
    [c.iso_code, c.country_code].some(
      (code) =>
        String(code).toUpperCase() === String(form.country).toUpperCase(),
    ),
  );
  const states = useQuery({
    queryKey: ["shipmozo-states", country?.id],
    queryFn: async () =>
      (await api.get(`/shipmozo/states/${country.id}`)).data.states,
    enabled: !!country?.id,
  });
  useEffect(() => {
    const filing = form.shipmentType === "documents" ? "DCSB4" : form.customsRoute === "CSB-V" ? "CSB5" : form.customsRoute === "CSB-IV" ? "SCSB4" : "";
    const derived: any = {};
    if (filing && values.shipmentPurpose !== filing) derived.shipmentPurpose = filing;
    if (["DDP", "DAP"].includes(form.preferences?.incoterm)) {
      const terms = form.preferences.incoterm === "DDP" ? "DDP" : "DDU";
      if (values.incoterms !== terms) derived.incoterms = terms;
    }
    if (["FOB", "CIF"].includes(form.preferences?.incoterm) && values.invoiceTerms !== form.preferences.incoterm) derived.invoiceTerms = form.preferences.incoterm;
    if (form.preferences?.igst === "C" && values.exportType !== "NA") derived.exportType = "NA";
    if (Object.keys(derived).length) setForm((f: any) => ({ ...f, shipmozo: { ...f.shipmozo, ...derived } }));
  }, [form.shipmentType, form.customsRoute, form.preferences?.incoterm, form.preferences?.igst, values.shipmentPurpose, values.incoterms, values.invoiceTerms, values.exportType, setForm]);
  useEffect(() => {
    if (values.stateId || !states.data || !form.state) return;
    const match = states.data.find((s: any) => [s.name, s.code, s.state_code].some(v => v && String(v).toLowerCase() === form.state.toLowerCase()));
    if (match) setForm((f: any) => ({ ...f, shipmozo: { ...f.shipmozo, stateId: String(match.id) } }));
  }, [states.data, form.state, values.stateId, setForm]);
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
      if (kind === "quote") await api.put(`/international/orders/${id}`, { data: form, submit: true });
      return (
        await api.post(
          `/international/shipmozo/orders/${id}/${kind}`,
          kind === "book"
            ? {
                quoteId: quote?.quoteId,
                courierId,
                acceptedTotal: quote?.offers.find(
                  (offer: any) => offer.id === courierId,
                )?.total,
                expectedData: form,
                confirmLive: confirmed,
              }
            : {},
        )
      ).data;
    },
    onError: (error) => onError?.(error),
    onSuccess: (data, kind) => {
      if (kind === "quote") {
        setQuote(data);
        setCourierId("");
        setConfirmed(false);
      } else setResult(data);
      qc.invalidateQueries({ queryKey: ["international-order", id] });
      qc.invalidateQueries({ queryKey: ["international-orders"] });
    },
  });
  useEffect(() => {
    if (autoQuote && id && automaticallyQuoted.current !== id && !booked && !pending) {
      automaticallyQuoted.current = id;
      action.mutate("quote");
    }
  }, [autoQuote, id, booked, pending]);
  return (
    <Section
      title="International courier booking"
      description="Save your shipment to load live offers, select a courier and confirm booking."
    >
      {(action.error || countries.error || states.error) && (
        <Notice error>
          {errorMessage(action.error || countries.error || states.error)}
        </Notice>
      )}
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
        <Field label="Destination state">
          <select
            value={values.stateId || ""}
            onChange={(e) => change("stateId", e.target.value)}
          >
            <option value="">Select courier state</option>
            {states.data?.map((s: any) => (
              <option key={s.id} value={String(s.id)}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Customs filing">
          <select
            value={values.shipmentPurpose || ""}
            onChange={(e) => change("shipmentPurpose", e.target.value)}
          >
            <option value="">Select approved filing</option>
            {(form.shipmentType === "documents"
              ? ["DCSB4"]
              : ["SCSB4", "CSB5"]
            ).map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </Field>
        <Field label="Delivery terms">
          <select
            value={values.incoterms || ""}
            onChange={(e) => change("incoterms", e.target.value)}
          >
            <option value="">Select terms</option>
            <option>DDU</option>
            <option>DDP</option>
          </select>
        </Field>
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
          {quote && (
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
                disabled={
                  !confirmed ||
                  !courierId ||
                  action.isPending
                }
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
