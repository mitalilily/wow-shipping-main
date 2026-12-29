import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Info, Package, RefreshCw, Truck } from "lucide-react";
import { api } from "./api";
import CourierBrandLogo from "@/components/common/CourierBrandLogo";
import { Section, Notice, errorMessage } from "./common";

const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export function CourierOptions({ form, setForm, id, onChoose, onError, autoQuote }: any) {
  const [selected, setSelected] = useState("");
  const requestedFor = useRef("");
  const quote = useMutation({
    mutationFn: async () => {
      const addresses = (await api.get("/pickup-addresses")).data.addresses;
      const pickup = addresses.find((p: any) => p.id === form.pickupAddressId);
      if (!pickup) throw Error("Select an active pickup address before checking services.");
      const result = (await api.post("/international/calculator", {
        country: form.country,
        originPostalCode: pickup.pincode,
        postalCode: form.postalCode,
        city: form.city,
        currency: form.preferences.currency,
        shipmentType: form.shipmentType,
        purpose: form.preferences.purpose,
        orderValue: form.shipmentType === "documents"
          ? Number(form.shipmozo?.documentValue || form.skynet?.documentValue || 0)
          : form.products.reduce((sum: number, product: any) => sum + Number(product.price) * Number(product.quantity), 0),
        packages: form.packages,
      })).data;
      return { ...result, originPostalCode: pickup.pincode };
    },
    onError,
  });

  const choose = (service: any) => {
    setSelected(`${service.carrier}-${service.id}`);
    setForm((current: any) => ({
      ...current,
      carrier: service.carrier,
      requestedCourierId: String(service.id),
      serviceCode: service.carrier === "m5c" ? service.serviceCode : "",
      purchaseCourierId: service.carrier === "m5c" ? service.id : "",
      purchaseName: service.name,
      shipmozo: { ...current.shipmozo },
      skynet: { ...current.skynet },
    }));
    onChoose();
  };

  useEffect(() => {
    if (autoQuote && id && requestedFor.current !== id) {
      requestedFor.current = id;
      quote.mutate();
    }
  }, [autoQuote, id]);

  const quotes = quote.data?.quotes || [];
  const cheapest = Math.min(...quotes.filter((service: any) => service.bookable !== false).map((service: any) => Number(service.total)));
  const weight = (form.packages || []).reduce((sum: number, pack: any) => sum + Number(pack.weight || 0) * Number(pack.quantity || 1), 0);

  return (
    <Section title="Select Courier Partner" description="Compare available services and choose the courier for this shipment.">
      <div className="wow-courier-choices">
        <div className="wow-courier-summary">
          <span><Truck size={15} /> <strong>{quotes.length} option{quotes.length === 1 ? "" : "s"}</strong></span>
          <span>{quote.data?.originPostalCode || "Pickup"} → {[form.city, form.country, form.postalCode].filter(Boolean).join(" ")}</span>
          {weight > 0 && <span><Package size={15} /> {weight.toLocaleString("en-IN")} kg</span>}
          <button type="button" onClick={() => quote.mutate()} disabled={!id || quote.isPending}>
            <RefreshCw size={15} /> {quote.isPending ? "Checking…" : quotes.length ? "Refresh" : "Check rates"}
          </button>
        </div>
        {!id && <p className="wow-description">Save shipment details to compare courier services.</p>}
        {quote.error && <Notice error>{errorMessage(quote.error)}</Notice>}
        {quote.data?.warnings?.map((warning: string) => <Notice key={warning}>{warning}</Notice>)}
        {quote.data && <div className="wow-courier-list" role="radiogroup" aria-label="Available courier services">
          {quotes.map((service: any) => {
            const key = `${service.carrier}-${service.id}`;
            const active = selected === key;
            const unavailable = service.bookable === false;
            return <div key={key} className={`wow-courier-option${active ? " is-selected" : ""}`}>
              <button type="button" role="radio" aria-checked={active} disabled={unavailable} onClick={() => choose(service)}>
                <span className="wow-courier-radio" aria-hidden="true" />
                <CourierBrandLogo name={service.name} logoUrl={service.logo} size="md" />
                <strong className="wow-courier-name" title={service.name}>{service.name}</strong>
                {Number(service.total) === cheapest && !unavailable && <span className="wow-courier-cheapest">Cheapest</span>}
                {service.quoteBasis && <span className="wow-courier-info" title={service.quoteBasis} aria-label={service.quoteBasis}><Info size={15} /></span>}
                <span className="wow-courier-price"><strong>{currency.format(Number(service.total))}</strong><small>{unavailable ? "Estimate only" : "Prepaid"}</small></span>
              </button>
              {active && <div className="wow-courier-breakdown">
                <div className="wow-courier-breakdown-heading"><strong>Rate breakdown</strong>{service.chargeableWeight && <span>Chargeable: {service.chargeableWeight} kg</span>}</div>
                <div><span>Shipping price</span><span>{currency.format(Number(service.total))}</span></div>
                <div className="wow-courier-total"><strong>Total</strong><strong>{currency.format(Number(service.total))}</strong></div>
                {service.quoteBasis && <p>{service.quoteBasis}</p>}
              </div>}
            </div>;
          })}
          {!quotes.length && <p className="wow-empty">No priced services are available for this route. Check the destination, package and plan pricing.</p>}
        </div>}
      </div>
      <small className="block mt-3 text-slate-600">Foreign currency conversion - <a href="https://www.exchangerate-api.com" rel="noreferrer" target="_blank">Rates by ExchangeRate-API</a></small>
    </Section>
  );
}
