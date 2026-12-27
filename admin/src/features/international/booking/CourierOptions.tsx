// Shared booking flow mirrored from seller panel; keep API contracts aligned.
import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api } from "./api";
import { Section, Notice, errorMessage } from "./common";
export function CourierOptions({ form, setForm, id, onChoose, onError, autoQuote }: any) {
  const [selected, setSelected] = useState("");
  const requestedFor = useRef("");
  const quote = useMutation({
    mutationFn: async () => {
      const addresses = (await api.get("/pickup-addresses")).data.addresses;
      const pickup = addresses.find((p: any) => p.id === form.pickupAddressId);
      if (!pickup)
        throw Error(
          "Select an active pickup address before checking services.",
        );
      return (
        await api.post("/international/calculator", {
          country: form.country,
          originPostalCode: pickup.pincode,
          postalCode: form.postalCode,city:form.city,currency:form.preferences.currency,
          shipmentType: form.shipmentType,
          purpose: form.preferences.purpose,
          orderValue:
            form.shipmentType === "documents"
              ? Number(
                  form.shipmozo?.documentValue ||
                    form.skynet?.documentValue ||
                    0,
                )
              : form.products.reduce(
                  (s: number, p: any) =>
                    s + Number(p.price) * Number(p.quantity),
                  0,
                ),
          packages: form.packages,
        })
      ).data;
    },
    onError,
  });
  const choose = async (q: any) => {
    setSelected(`${q.carrier}-${q.id}`);
    setForm((f: any) => ({
      ...f,
      carrier: q.carrier,
      requestedCourierId: String(q.id),
      serviceCode: q.carrier==="m5c"?q.serviceCode:"",purchaseCourierId:q.carrier==="m5c"?q.id:"",purchaseName:q.name,
      shipmozo: { ...f.shipmozo },
      skynet: { ...f.skynet },
    }));
    onChoose();
  };
  useEffect(() => {
    if (autoQuote && id && requestedFor.current !== id) {
      requestedFor.current = id;
      quote.mutate();
    }
  }, [autoQuote, id]);
  return (
    <Section
      title="Available courier services"
      description="Check this destination and package before choosing a courier. Only services priced on your plan are shown."
    >
      {id && <button
        type="button"
        className="wow-primary"
        disabled={!id || quote.isPending}
        onClick={() => quote.mutate()}
      >
        {quote.isPending
          ? "Checking availability…"
          : "Check serviceability & compare rates"}
      </button>}
      {!id && (
        <p className="wow-description">
          Save your shipment details to compare live services.
        </p>
      )}
      {quote.error && <Notice error>{errorMessage(quote.error)}</Notice>}
      {quote.data?.warnings?.map((w: string) => (
        <Notice key={w}>{w}</Notice>
      ))}
      {quote.data && (
        <div className="wow-table-scroll">
          <table className="wow-table">
            <thead>
              <tr>
                <th>Courier service</th>
                <th>Shipping price</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {quote.data.quotes.map((q: any) => (
                <tr key={`${q.carrier}-${q.id}`}>
                  <td>{q.name}{q.quoteBasis && <small className="block wow-description">{q.quoteBasis}</small>}</td>
                  <td>INR {Number(q.total).toFixed(2)}</td>
                  <td>
                    <button
                      type="button"
                      className="wow-secondary"
                      onClick={() => choose(q)}
                    >
                      {selected === `${q.carrier}-${q.id}`
                        ? "Selected · continue below"
                        : "Select service"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!quote.data.quotes.length && (
            <p className="wow-empty">
              No priced services are available for these details. Check
              destination, package and plan pricing.
            </p>
          )}
        </div>
      )}
    <small className="block mt-3 text-slate-600">Foreign currency conversion - <a href="https://www.exchangerate-api.com" rel="noreferrer" target="_blank">Rates by ExchangeRate-API</a></small></Section>
  );
}
