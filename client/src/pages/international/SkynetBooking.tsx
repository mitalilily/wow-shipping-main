import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { errorMessage, Field, Notice, Section } from "./common";
export function SkynetBooking({
  form,
  setForm,
  id,
  booked,
  pending,
  clearance,
}: {
  form: any;
  setForm: (value: any) => void;
  id?: string;
  booked: boolean;
  pending: boolean;
  clearance?: any;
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
        a.download = "SkyNet-label.pdf";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return;
      }
      if (kind === "tracking")
        return (await api.get(`/international/skynet/orders/${id}/tracking`))
          .data;
      return (
        await api.post(
          `/international/skynet/orders/${id}/${kind}`,
          kind === "rates"
            ? { expectedData: form }
            : {
                expectedData: form,
                quoteId: rates?.id,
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
        setConfirmed(false);
      } else setResult(data);
      if (kind === "book") {
        qc.invalidateQueries({ queryKey: ["international-orders"] });
        qc.invalidateQueries({ queryKey: ["international-order", id] });
      }
    },
    onError: (_err, kind) => {
      if (kind === "book")
        qc.invalidateQueries({ queryKey: ["international-order", id] });
    },
  });
  if (pending)
    return (
      <Section title="SkyNet booking reconciliation">
        <Notice>
          This tracking number has been submitted to SkyNet. Your account
          manager must reconcile the result before any retry.
        </Notice>
      </Section>
    );
  return (
    <Section
      title="SkyNet international service"
      description="Save the shipment, get live rates, choose a service and save again. Admin reviews the exporter and clearance pack before you confirm booking."
    >
      {action.error && <Notice error>{errorMessage(action.error)}</Notice>}
      {!booked && (
        <>
          <div className="wow-field-grid">
            <Field
              label="SkyNet origin hub code"
              hint="Use the carrier-assigned rating origin, for example DEL. This is separate from your pickup pincode."
            >
              <input
                value={settings.originCode || ""}
                maxLength={20}
                onChange={(e) => set("originCode", e.target.value)}
              />
            </Field>
            <Field
              label="Allocated SkyNet tracking number"
              hint="Enter an unused tracking number allocated by SkyNet. This becomes the label number; do not invent a number."
            >
              <input
                value={settings.trackingNo || ""}
                maxLength={40}
                onChange={(e) => set("trackingNo", e.target.value)}
              />
            </Field>
            <Field label="SkyNet delivery terms">
              <select
                value={settings.termsOfTrade || ""}
                onChange={(e) => set("termsOfTrade", e.target.value)}
              >
                <option value="">Select delivery terms</option>
                <option value="DDU">DDU · duties unpaid</option>
                <option value="DDP">DDP · duties paid</option>
              </select>
            </Field>
            {form.shipmentType !== "documents" && (
              <Field
                label="SkyNet invoice type ID"
                hint="Use the free-form invoice type ID confirmed by SkyNet for this shipment. This is distinct from the customs route."
              >
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={settings.invoiceTypeId ?? ""}
                  onChange={(e) => set("invoiceTypeId", e.target.value)}
                />
              </Field>
            )}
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
                  hint="Confirm SkyNet’s accepted value; enter explicit zero only if allowed."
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
          {form.shipmentType !== "documents" &&
            form.products.map((p: any, i: number) => (
              <div className="wow-field-grid" key={i}>
                {(
                  [
                    ["unitWeight", "Unit weight (kg)"],
                    ["igstPaid", "Invoice line IGST amount"],
                  ] as const
                ).map(([key, label]) => (
                  <Field
                    key={key}
                    label={`${p.name || `Item ${i + 1}`} · ${label}`}
                  >
                    <input
                      type="number"
                      min={key === "unitWeight" ? "0.000001" : "0"}
                      step="any"
                      value={p[key] ?? ""}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          products: form.products.map((v: any, n: number) =>
                            n === i ? { ...v, [key]: e.target.value } : v,
                          ),
                        })
                      }
                    />
                  </Field>
                ))}
              </div>
            ))}
          <button
            type="button"
            className="wow-secondary"
            disabled={!id || action.isPending}
            onClick={() => action.mutate("rates")}
          >
            {action.isPending && action.variables === "rates"
              ? "Loading rates…"
              : "Get live SkyNet rates"}
          </button>
          {!id && (
            <Notice>Save this order as a draft to request live rates.</Notice>
          )}
          {rates && (
            <>
              <Notice>
                {rates.message} Quotes expire after 15 minutes. Amounts are in
                INR.
              </Notice>
              {!rates.rates.length && (
                <Notice>
                  No SkyNet rates are available for these shipment details.
                </Notice>
              )}
              <div className="wow-table-scroll">
                <table>
                  <caption className="text-left">SkyNet account rates</caption>
                  <thead>
                    <tr>
                      <th>Select</th>
                      <th>Service</th>
                      <th>Freight</th>
                      <th>Fuel / other</th>
                      <th>Tax</th>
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
                          {r.note && <p>{r.note}</p>}
                        </td>
                        <td>{r.rate.toFixed(2)}</td>
                        <td>{(r.fuel + r.other).toFixed(2)}</td>
                        <td>{(r.igst + r.cgst + r.sgst).toFixed(2)}</td>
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
              Saved service selection: <strong>{form.serviceCode}</strong>. Save
              changes before requesting admin review or booking.
            </p>
          )}
          <Notice>
            Clearance review:{" "}
            {clearance?.current
              ? clearance.status
              : "Awaiting review of the current shipment"}
            .{" "}
            {clearance?.note ||
              "Your account manager reviews carrier acceptance and any required manual customs filing."}
          </Notice>
          {/DHL/i.test(form.serviceCode || "") && (
            <Field label="DHL OTP obtained through SkyNet">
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
              checked={sharing}
              onChange={(e) => setSharing(e.target.checked)}
            />{" "}
            I authorise sharing the exporter identity documents with SkyNet
            using temporary protected links.
          </label>
          <label className="wow-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />{" "}
            I confirm live booking
            {selected
              ? ` at the quoted account rate of INR ${selected.total.toFixed(2)}`
              : ""}
            , provider account billing and possible final carrier adjustments.
          </label>
          <button
            type="button"
            className="wow-primary"
            disabled={
              !id ||
              action.isPending ||
              !selected ||
              !sharing ||
              !confirmed ||
              !clearance?.current ||
              clearance.status !== "approved"
            }
            onClick={() => action.mutate("book")}
          >
            Book with SkyNet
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
            Download SkyNet label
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
            <Notice>SkyNet has not returned tracking scans yet.</Notice>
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
