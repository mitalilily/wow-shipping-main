// Shared booking flow mirrored from seller panel; keep API contracts aligned.
import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { errorMessage, Field, Notice, Section } from "./common";
export function SkynetBooking({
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
  const [rates, setRates] = useState<any>();
  const [confirmed, setConfirmed] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [otp, setOtp] = useState("");
  const [result, setResult] = useState<any>();
  const settings = form.skynet || {};
  const set = (key: string, value: string) =>
    setForm({ ...form, skynet: { ...settings, [key]: value } });
  useEffect(() => {
    setConfirmed(false);
    setSharing(false);
  }, [form]);
  const selected = rates?.rates.find(
    (r: any) => r.id === settings.rateId && r.serviceCode === form.serviceCode,
  );
  const action = useMutation({
    mutationFn: async (kind: string) => {
      if (kind === "label") {
        const { data } = await api.get(
          `/international/skynet/orders/${id}/label`,
          { responseType: "blob" },
        );
        const url = URL.createObjectURL(data);
        const a = document.createElement("a");
        a.href = url;
        a.download = "shipping-label.pdf";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return;
      }
      if (kind === "tracking")
        return (await api.get(`/international/skynet/orders/${id}/tracking`))
          .data;
      await api.put(`/international/bookings/${id}`, {
        data: form,
        submit: false,
      });
      return (
        await api.post(
          `/international/skynet/orders/${id}/${kind}`,
          kind === "rates"
            ? { expectedData: form }
            : {
                expectedData: form,
                quoteId: rates?.id,
                acceptedTotal: selected?.total,
                confirmLive: confirmed,
                confirmKycSharing: sharing,
                otp,
              },
        )
      ).data;
    },
    onSuccess: (data, kind) => {
      if (kind === "rates") {
        setRates(data);
        const match = data.rates?.find(
          (r: any) => String(r.id) === String(form.requestedCourierId),
        );
        if (match)
          setForm((f: any) => ({
            ...f,
            serviceCode: match.serviceCode,
            skynet: { ...f.skynet, rateId: match.id },
          }));
        setConfirmed(false);
      } else setResult(data);
      if (kind === "book") {
        qc.invalidateQueries({ queryKey: ["international-orders"] });
        qc.invalidateQueries({ queryKey: ["international-order", id] });
      }
    },
    onError: (error, kind) => {
      onError?.(error);
      if (kind === "book")
        qc.invalidateQueries({ queryKey: ["international-order", id] });
    },
  });
  const automaticallyQuoted = useRef("");
  useEffect(() => {
    if (
      autoQuote &&
      id &&
      automaticallyQuoted.current !== id &&
      !booked &&
      !pending
    ) {
      automaticallyQuoted.current = id;
      action.mutate("rates");
    }
  }, [autoQuote, id, booked, pending]);
  if (pending)
    return (
      <Section title="courier booking reconciliation">
        <Notice>
          This tracking number has been submitted to courier. Your account
          manager must reconcile the result before any retry.
        </Notice>
      </Section>
    );
  return (
    <Section
      title="International courier booking"
      description="Save shipment details, compare live offers, then confirm your courier and shipping price."
    >
      {action.error && <Notice error>{errorMessage(action.error)}</Notice>}
      {!booked && (
        <>
          <div className="wow-field-grid">
            {form.shipmentType === "documents" && (
              <>
                <Field label="Document invoice/reference number">
                  <input
                    value={form.invoiceNumber || ""}
                    onChange={(e) =>
                      setForm({ ...form, invoiceNumber: e.target.value })
                    }
                  />
                </Field>
                <Field label="Document invoice/reference date">
                  <input
                    type="date"
                    value={form.invoiceDate || ""}
                    onChange={(e) =>
                      setForm({ ...form, invoiceDate: e.target.value })
                    }
                  />
                </Field>
                <Field
                  label={`Document declaration value (${form.preferences.currency})`}
                  hint="Confirm courier’s accepted value; enter explicit zero only if allowed."
                >
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={settings.documentValue ?? ""}
                    onChange={(e) => set("documentValue", e.target.value)}
                  />
                </Field>
              </>
            )}
          </div>
          <button
            type="button"
            className="wow-secondary"
            disabled={!id || action.isPending}
            onClick={() => action.mutate("rates")}
          >
            {action.isPending && action.variables === "rates"
              ? "Loading rates…"
              : "Get live courier rates"}
          </button>
          {!id && (
            <Notice>Save this order as a draft to request live rates.</Notice>
          )}
          {rates && (
            <>
              <Notice>
                {rates.message} This quote uses actual weight and destination country; postal-code coverage, volumetric weight and surcharges are subject to courier confirmation. Quotes expire after 15 minutes. Amounts are in
                INR.
              </Notice>
              {!rates.rates.length && (
                <Notice>
                  No courier rates are available for these shipment details.
                </Notice>
              )}
              <div className="wow-table-scroll">
                <table>
                  <caption className="text-left">
                    courier shipping prices
                  </caption>
                  <thead>
                    <tr>
                      <th>Select</th>
                      <th>Service</th>

                      <th>Total (INR)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rates.rates.map((r: any) => (
                      <tr key={r.id}>
                        <td>
                          <input
                            type="radio"
                            name="skynet-rate"
                            aria-label={`Select ${r.name}`}
                            checked={
                              settings.rateId === r.id &&
                              form.serviceCode === r.serviceCode
                            }
                            disabled={!r.bookable}
                            onChange={() =>
                              setForm({
                                ...form,
                                serviceCode: r.serviceCode,
                                skynet: { ...settings, rateId: r.id },
                              })
                            }
                          />
                        </td>
                        <td>
                          {r.name}
                          {!r.bookable && (
                            <small> · API booking unavailable</small>
                          )}
                        </td>
                        <td>{r.total.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {form.serviceCode && (
            <p>
              Selected service:{" "}
              <strong>{selected?.name || form.serviceCode}</strong>.
            </p>
          )}
          {/DHL/i.test(form.serviceCode || "") && (
            <Field label="DHL OTP obtained through courier">
              <input
                value={otp}
                autoComplete="one-time-code"
                maxLength={10}
                onChange={(e) => setOtp(e.target.value)}
              />
            </Field>
          )}
          <label className="wow-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => {
                setConfirmed(e.target.checked);
                setSharing(e.target.checked);
              }}
            />{" "}
            I confirm live booking
            {selected
              ? ` at the shipping price of INR ${selected.total.toFixed(2)}`
              : ""}
            , reserved from my WOW wallet, and authorise sharing the required
            exporter documents with the courier. Final adjustments and duties
            may apply.
          </label>
          <button
            type="button"
            className="wow-primary"
            disabled={
              !id || action.isPending || !selected || !sharing || !confirmed
            }
            onClick={() => action.mutate("book")}
          >
            Book shipment
          </button>
        </>
      )}
      {booked && (
        <div className="wow-form-actions">
          <button
            type="button"
            className="wow-primary"
            disabled={action.isPending}
            onClick={() => action.mutate("label")}
          >
            Download carrier label
          </button>
          <button
            type="button"
            className="wow-secondary"
            disabled={action.isPending}
            onClick={() => action.mutate("tracking")}
          >
            Refresh tracking
          </button>
        </div>
      )}
      {result?.awb && (
        <Notice>
          {result.message} Tracking number: {result.awb}
        </Notice>
      )}
      {result?.events && (
        <>
          <p>{result.status}</p>
          {!result.available && (
            <Notice>courier has not returned tracking scans yet.</Notice>
          )}
          <ol>
            {result.events.map((e: any, i: number) => (
              <li key={i}>
                <strong>{e.title}</strong> · {e.description} · {e.occurred_at}
              </li>
            ))}
          </ol>
        </>
      )}
    </Section>
  );
}
