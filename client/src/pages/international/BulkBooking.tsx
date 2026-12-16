import { useEffect, useState, useRef } from "react";
export function BulkBooking({ orders, request, onClose }: any) {
  const [items, setItems] = useState<any[]>(
      orders.map((order: any) => ({
        order,
        loading: true,
        offers: [],
        selected: "",
        error: "",
      })),
    ),
    [busy, setBusy] = useState(false),
    [confirmed, setConfirmed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const once = useRef(false);
  const msg = (e: any) =>
    e?.response?.data?.error || e.message || "Unable to complete booking";
  const update = (id: string, fields: any) =>
    setItems((list) =>
      list.map((x) => (x.order.id === id ? { ...x, ...fields } : x)),
    );
  useEffect(() => {
    dialog.current?.showModal();
    if (once.current) return;
    once.current = true;
    (async () => {
      for (const order of orders) {
        try {
          if (!["draft", "ready"].includes(order.status))
            throw Error("Only unbooked drafts can be submitted.");
          if (["unassigned","m5c"].includes(order.carrier)) {
            const data = (
              await request(order, `/international/orders/${order.id}`, "put", {
                data: order.data,
                submit: false,
              })
            ).data.data;
            const addresses = (await request(order, "/pickup-addresses")).data
              .addresses;
            const pickup = addresses.find(
              (p: any) => p.id === data.pickupAddressId,
            );
            if (!pickup)
              throw Error("Select an active pickup address in this draft.");
            const result = (
              await request(order, "/international/calculator", "post", {
                country: data.country,
                originPostalCode: pickup.pincode,
                postalCode: data.postalCode,city:data.city,currency:data.preferences.currency,
                shipmentType: data.shipmentType,
                purpose: data.preferences.purpose,
                orderValue: data.products.reduce(
                  (n: number, p: any) =>
                    n + Number(p.price) * Number(p.quantity),
                  0,
                ),
                packages: data.packages,
              })
            ).data;
            update(order.id, {
              loading: false,
              preview: true,
              data,
              offers: result.quotes.map((q: any) => ({
                ...q,
                remoteId: q.id,
                id: q.carrier + "::" + q.id,
              })),
            });
            continue;
          }
          if (!["shipmozo", "skynet"].includes(order.carrier))
            throw Error(
              "This courier has no available live quote/booking workflow.",
            );
          let data = {
            ...order.data,
            preferences: { ...order.data.preferences },
            shipmozo: { ...order.data.shipmozo },
            skynet: { ...order.data.skynet },
          };
          if (order.carrier === "shipmozo" && !data.shipmozo.stateId) {
            const countries = (await request(order, "/shipmozo/countries")).data
              .countries;
            const country = countries.find((c: any) =>
              [c.iso_code, c.country_code].some(
                (v) => String(v).toUpperCase() === data.country,
              ),
            );
            if (!country) throw Error("Destination country unavailable");
            const states = (
              await request(order, `/shipmozo/states/${country.id}`)
            ).data.states;
            const state = states.find((s: any) =>
              [s.name, s.code, s.state_code].some(
                (v) =>
                  v && String(v).toLowerCase() === data.state?.toLowerCase(),
              ),
            );
            if (!state)
              throw Error(
                "Open this draft and select a valid destination state.",
              );
            data.shipmozo.stateId = String(state.id);
          }
          data = (
            await request(order, `/international/orders/${order.id}`, "put", {
              data,
              submit: false,
            })
          ).data.data;
          const quote = (
            await request(
              order,
              `/international/${order.carrier}/orders/${order.id}/${order.carrier === "shipmozo" ? "quote" : "rates"}`,
              "post",
              { expectedData: data },
            )
          ).data;
          const offers =
            order.carrier === "shipmozo"
              ? quote.offers
              : quote.rates.filter((r: any) => r.bookable);
          update(order.id, { loading: false, data, quote, offers });
        } catch (e) {
          update(order.id, { loading: false, error: msg(e) });
        }
      }
    })();
  }, []);
  const ready = items.filter((x) => x.selected && !x.error && !x.done),
    total = ready.reduce(
      (s, x) =>
        s +
        Number(
          x.offers.find((q: any) => String(q.id) === x.selected)?.total || 0,
        ),
      0,
    );
  async function book() {
    if (!confirmed || !ready.length) return;
    setBusy(true);
    // Sequential, one request per selected order. Never automatically retry an uncertain purchase.
    for (const item of ready) {
      const o = item.order,
        offer = item.offers.find((r: any) => String(r.id) === item.selected);
      try {
        let data = item.data,
          carrier = o.carrier,
          quote = item.quote,
          chosenOffer = offer;
        if (item.preview) {
          carrier = offer.carrier;
          data = {
            ...data,
            carrier,
            ...(carrier==="m5c"?{purchaseCourierId:offer.remoteId,serviceCode:offer.serviceCode}:{}),
            shipmozo: { ...data.shipmozo },
            skynet: { ...data.skynet },
          };
          if (carrier === "shipmozo" && !data.shipmozo.stateId) {
            const countries = (await request(o, "/shipmozo/countries")).data
              .countries;
            const country = countries.find((c: any) =>
              [c.iso_code, c.country_code].some(
                (v) => String(v).toUpperCase() === data.country,
              ),
            );
            if (!country) throw Error("Destination country unavailable");
            const states = (await request(o, `/shipmozo/states/${country.id}`))
              .data.states;
            const state = states.find((s: any) =>
              [s.name, s.code, s.state_code].some(
                (v) =>
                  v &&
                  String(v).toLowerCase() === String(data.state).toLowerCase(),
              ),
            );
            if (!state)
              throw Error(
                "Open this draft and select a valid destination state.",
              );
            data.shipmozo.stateId = String(state.id);
          }
          data = (
            await request(o, `/international/orders/${o.id}`, "put", {
              data,
              submit: false,
            })
          ).data.data;
          quote = (
            await request(
              o,
              `/international/${carrier}/orders/${o.id}/${carrier === "skynet" ? "rates" : "quote"}`,
              "post",
              { expectedData: data },
            )
          ).data;
          chosenOffer = carrier==="m5c"?quote:(
            carrier === "shipmozo" ? quote.offers : quote.rates
          ).find((q: any) =>
            carrier === "shipmozo"
              ? String(q.id) === String(offer.remoteId)
              : q.serviceCode === offer.serviceCode,
          );
          if (!chosenOffer || Number(chosenOffer.total) !== Number(offer.total))
            throw Error(
              "Live price changed. Close this review and request fresh rates before booking.",
            );
        }
        if (carrier === "skynet") {
          data = {
            ...data,
            serviceCode: chosenOffer.serviceCode,
            skynet: { ...data.skynet, rateId: chosenOffer.id },
          };
          data = (
            await request(o, `/international/orders/${o.id}`, "put", {
              data,
              submit: false,
            })
          ).data.data;
        }
        const body =
          carrier !== "skynet"
            ? {
                expectedData: data,
                quoteId: quote.quoteId,
                courierId: chosenOffer.id,
                acceptedTotal: offer.total,
                confirmLive: true,
              }
            : {
                expectedData: data,
                quoteId: quote.id,
                acceptedTotal: offer.total,
                confirmLive: true,
                confirmKycSharing: true,
              };
        const r = await request(
          o,
          `/international/${carrier}/orders/${o.id}/book`,
          "post",
          body,
        );
        update(o.id, {
          done: true,
          result: r.data.awb
            ? `Booked · ${r.data.awb}`
            : "Submitted; check confirmation before retrying.",
        });
      } catch (e) {
        update(o.id, { error: msg(e) });
      }
    }
    setBusy(false);
    setConfirmed(false);
  }
  return (
    <dialog
      ref={dialog}
      className="wow-native-dialog"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy && !items.some((x) => x.loading)) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-booking-title"
        className="wow-bulk-dialog"
      >
        <div className="wow-row">
          <h2 id="bulk-booking-title">Review selected bookings</h2>
          <button
            className="wow-secondary"
            disabled={busy || items.some((x) => x.loading)}
            onClick={onClose}
          >
            Close
          </button>
        </div>
        <p>
          Choose one live service for each eligible draft. Exporter KYC,
          documents, wallet balance and current prices are checked before
          submission. Up to 20 orders per batch.
        </p>
        <div className="wow-table-scroll">
          <table className="wow-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Courier / shipping price</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {items.map((x) => (
                <tr key={x.order.id}>
                  <td>{x.order.data?.orderId || x.order.reference}</td>
                  <td>
                    {x.loading ? (
                      "Fetching live rates…"
                    ) : (
                      <select
                        aria-label={`Courier for ${x.order.reference}`}
                        disabled={busy || x.done || !!x.error}
                        value={x.selected}
                        onChange={(e) => {
                          update(x.order.id, { selected: e.target.value });
                          setConfirmed(false);
                        }}
                      >
                        <option value="">
                          {x.offers.length
                            ? "Choose courier"
                            : "No services available"}
                        </option>
                        {x.offers.map((q: any) => (
                          <option key={q.id} value={String(q.id)}>
                            {q.name} · INR {Number(q.total).toFixed(2)}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td>
                    {x.error ? (
                      <span role="alert">
                        {x.error} Open the draft to fix it.
                      </span>
                    ) : (
                      x.result || "Not submitted"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <label className="wow-check">
          <input
            type="checkbox"
            disabled={busy || !ready.length}
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          I authorise {ready.length} live booking(s), INR {total.toFixed(2)} in
          wallet charges, and sharing required exporter documents. Final courier
          adjustments and duties may apply.
        </label>
        <button
          className="wow-primary"
          disabled={
            busy || !confirmed || !ready.length || items.some((x) => x.loading)
          }
          onClick={book}
        >
          {busy
            ? "Submitting bookings…"
            : `Book ${ready.length} selected shipment(s)`}
        </button>
      </section>
    </dialog>
  );
}
