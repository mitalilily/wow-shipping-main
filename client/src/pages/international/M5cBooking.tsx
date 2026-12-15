import { useState, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { errorMessage, Field, Notice, Section } from "./common";
export function M5cBooking({
  form,
  setForm,
  id,
  booked,
  pending,
  clearance,
}: {
  form: any;
  setForm: (f: any) => void;
  id?: string;
  booked: boolean;
  pending: boolean;
  clearance?: any;
}) {
  const qc = useQueryClient();
  const [otp, setOtp] = useState("");
  const [shipperKyc, setShipperKyc] = useState<any>();
  const [confirmed, setConfirmed] = useState(false);
  const [result, setResult] = useState<any>();
  const [quote, setQuote] = useState<any>();
  useEffect(() => {
    setQuote(undefined);
    setConfirmed(false);
  }, [form]);
  const services = useQuery({
    queryKey: ["m5c-services", form.country, form.shipmentType, form.packages],
    queryFn: async () =>
      (
        await api.get("/international/m5c/services", {
          params: {
            country: form.country,
            shipmentType: form.shipmentType,
            packages: JSON.stringify(form.packages),
          },
        })
      ).data.services,
  });
  const action = useMutation({
    mutationFn: async (kind: string) => {
      if (kind === "label") {
        const r = await api.get(`/international/m5c/orders/${id}/label`, {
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
        return (await api.get(`/international/m5c/orders/${id}/tracking`)).data;
      return (
        await api.post(
          `/international/m5c/orders/${id}/${kind}`,
          kind === "book"
            ? {
                expectedData: form,
                confirmLive: confirmed,
                otp,
                shipperKyc,
                quoteId: quote?.quoteId,
                acceptedTotal: quote?.total,
              }
            : kind === "quote"
              ? { expectedData: form }
              : { confirmSend: true },
        )
      ).data;
    },
    onSuccess: (r, kind) => {
      if (kind === "quote") {
        setQuote(r);
        setConfirmed(false);
        return;
      } else setResult(r);
      qc.invalidateQueries({ queryKey: ["international-orders"] });
      qc.invalidateQueries({ queryKey: ["international-order", id] });
    },
  });
  if (pending)
    return (
      <Section title="courier submission pending">
        <Notice>
          This reference has been submitted. Check its status with courier
          before any retry; it is locked to prevent duplicate shipments.
        </Notice>
      </Section>
    );
  return (
    <Section
      title="International courier service"
      description="Choose your account’s live service, save the order, then submit it to courier."
    >
      {services.error && <Notice error>{errorMessage(services.error)}</Notice>}
      {action.error && <Notice error>{errorMessage(action.error)}</Notice>}
      {!booked && id && (
        <Notice>
          Clearance review:{" "}
          {clearance?.current
            ? clearance.status
            : "Awaiting review of current shipment"}
          .{" "}
          {clearance?.note ||
            "Your account manager must review the exporter, documents and carrier acceptance before live booking."}
        </Notice>
      )}
      {!booked && (
        <>
          <Field label="Service">
            <select
              value={form.serviceCode || ""}
              onChange={(e) =>
                setForm({ ...form, serviceCode: e.target.value })
              }
            >
              <option value="">Select service</option>
              {services.data?.map((s: any) => (
                <option key={s.code} value={s.code}>
                  {s.code} · {s.name} · {s.sector}
                </option>
              ))}
            </select>
          </Field>
          {services.data?.length === 0 && (
            <Notice>
              No priced services are available for this destination, shipment
              type and weight on your plan. Complete package details or ask your
              account manager to configure rates.
            </Notice>
          )}
          {form.customsRoute === "CSB-V" && (
            <Field label="Export type confirmed by courier">
              <input
                value={form.exportType || ""}
                onChange={(e) =>
                  setForm({ ...form, exportType: e.target.value })
                }
              />
            </Field>
          )}
          {form.customsRoute === "CSB-V" &&
            form.products.map((product: any, index: number) => (
              <div className="wow-field-grid" key={index}>
                {["igstPaid", "cess"].map((key) => (
                  <Field
                    key={key}
                    label={`${product.name || `Product ${index + 1}`} - ${key === "igstPaid" ? "IGST paid" : "Cess"}`}
                  >
                    <input
                      type="number"
                      min="0"
                      value={product[key] ?? ""}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          products: form.products.map((p: any, i: number) =>
                            i === index ? { ...p, [key]: e.target.value } : p,
                          ),
                        })
                      }
                    />
                  </Field>
                ))}
              </div>
            ))}
          <Field
            label="Shipper KYC attachment (for DHL when required)"
            optional
          >
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) {
                  setShipperKyc(undefined);
                  return;
                }
                if (file.size > 3 * 1024 * 1024) {
                  e.target.value = "";
                  return;
                }
                const reader = new FileReader();
                reader.onload = () =>
                  setShipperKyc({
                    data: String(reader.result).split(",")[1],
                    name: file.name,
                    mime: file.type,
                  });
                reader.readAsDataURL(file);
              }}
            />
          </Field>
          <Notice>
            Save changes with Add Order before booking. courier charges the
            configured provider account. The API has no quote endpoint; no WOW
            wallet amount is calculated or debited here.
          </Notice>
          {id && (
            <>
              <Field label="DHL OTP (when required)" optional>
                <input
                  autoComplete="one-time-code"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                />
              </Field>
              <button
                className="wow-secondary"
                type="button"
                disabled={action.isPending}
                onClick={() => {
                  if (
                    window.confirm(
                      "Send a DHL OTP to the sender’s registered phone?",
                    )
                  )
                    action.mutate("otp");
                }}
              >
                Request DHL OTP
              </button>
              <button
                type="button"
                className="wow-secondary"
                disabled={action.isPending}
                onClick={() => action.mutate("quote")}
              >
                Load plan price
              </button>
              {quote && (
                <Notice>
                  Shipping price: INR {quote.total.toFixed(2)} - {quote.message}{" "}
                  Expires {new Date(quote.expiresAt).toLocaleTimeString()}.
                </Notice>
              )}
              <label className="block my-4">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />{" "}
                I confirm the displayed shipping price and its reservation from
                my WOW wallet.
              </label>
              <button
                type="button"
                className="wow-primary"
                disabled={
                  !quote ||
                  !confirmed ||
                  action.isPending ||
                  clearance?.status !== "approved" ||
                  !clearance?.current
                }
                onClick={() => action.mutate("book")}
              >
                {action.isPending ? "Submitting…" : "Book shipment"}
              </button>
            </>
          )}
        </>
      )}
      {booked && (
        <div className="flex gap-3">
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
            Refresh courier tracking
          </button>
        </div>
      )}
      {result?.awb && <Notice>Booked · AWB {result.awb}</Notice>}
      {result?.requested && <Notice>DHL OTP requested.</Notice>}
      {result?.trackDetails?.map((t: any) => (
        <Notice key={t.Awbno}>
          {t.Awbno} · {t.Status} · {t.Destination}
        </Notice>
      ))}
      {result?.Event?.map((e: any, i: number) => (
        <p key={i}>
          {e.EventDate} {e.EventTime} · {e.EventDescription} · {e.Location}
        </p>
      ))}
    </Section>
  );
}
