import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Order } from "@/lib/ordersTypes";
export function ShipmozoOperations({ order }: { order: Order }) {
  const [open, setOpen] = useState(false),
    [result, setResult] = useState<any>(),
    [quote, setQuote] = useState<any>(),
    [confirmed, setConfirmed] = useState(false);
  const [form, setForm] = useState({
    request: "REFUND",
    reasonId: "",
    qc: false,
    comment: "",
    courierId: "",
  });
  const reasons = useQuery({
    queryKey: ["shipmozo-return-reasons"],
    queryFn: async () =>
      (await api.get("/shipmozo/return-reasons")).data.reasons,
    enabled: open,
  });
  const action = useMutation({
    mutationFn: async (kind: string) => {
      if (kind === "manifest") {
        const r = await api.post(
          `/shipmozo/orders/${order.id}/manifest`,
          {},
          { responseType: "blob" },
        );
        const url = URL.createObjectURL(r.data);
        const a = document.createElement("a");
        a.href = url;
        a.download = `manifest-${order.awb}.pdf`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return;
      }
      if (kind === "detail")
        return (await api.get(`/shipmozo/orders/${order.id}/detail`)).data;
      return (
        await api.post(`/shipmozo/orders/${order.id}/${kind}`, {
          ...form,
          confirmLive: confirmed,
        })
      ).data;
    },
    onSuccess: (data, kind) => {
      if (kind === "return-quote") {
        setQuote(data);
        setConfirmed(false);
      } else setResult(data);
    },
  });
  const error: any = action.error || reasons.error;
  const change = (key: string, value: any) => {
    setForm({ ...form, [key]: value });
    setQuote(undefined);
    setConfirmed(false);
  };
  return (
    <section className="rounded-2xl bg-background-elevated border border-border-light p-5 space-y-4">
      <h2 className="font-semibold text-foreground">
        Carrier documents &amp; customer return
      </h2>
      {error && (
        <p role="alert" className="text-error text-sm">
          {error.response?.data?.error || error.message}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className="btn-secondary"
          disabled={action.isPending}
          onClick={() => action.mutate("detail")}
        >
          Refresh carrier details
        </button>
        {order.awb && (
          <button
            type="button"
            className="btn-secondary"
            disabled={action.isPending}
            onClick={() => action.mutate("manifest")}
          >
            Carrier manifest
          </button>
        )}
        {order.status === "delivered" &&
          order.metadata?.shipmentDirection !== "RETURN" && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setOpen(!open)}
            >
              Request customer return
            </button>
          )}
      </div>
      {result?.detail && (
        <p className="text-sm text-muted">
          Carrier order status:{" "}
          {result.detail.order_status || "Details refreshed"}
        </p>
      )}
      {result?.orderId && (
        <p className="text-sm text-success">
          Return booked · {result.awb}.{" "}
          <Link to={`/orders/${result.orderId}`}>View return shipment</Link>
        </p>
      )}
      {open && !result?.orderId && (
        <div className="space-y-4 border-t border-border-light pt-4">
          <p className="text-sm text-muted">
            The original customer is the pickup contact; the goods return to
            your original warehouse. All products and the parcel details from
            this delivered shipment are included. Product refunds and exchanges
            remain your responsibility.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="text-sm">
              Return reason
              <select
                className="w-full"
                value={form.reasonId}
                onChange={(e) => change("reasonId", e.target.value)}
              >
                <option value="">Select reason</option>
                {reasons.data?.map((r: any) => (
                  <option key={r.id} value={r.id}>
                    {r.name || r.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              Request
              <select
                className="w-full"
                value={form.request}
                onChange={(e) => change("request", e.target.value)}
              >
                <option>REFUND</option>
                <option>EXCHANGE</option>
              </select>
            </label>
            <label className="text-sm">
              Reason comment
              <input
                className="w-full"
                maxLength={500}
                value={form.comment}
                onChange={(e) => change("comment", e.target.value)}
              />
            </label>
            <label className="text-sm flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.qc}
                onChange={(e) => change("qc", e.target.checked)}
              />
              Request courier quality check
            </label>
          </div>
          <button
            type="button"
            className="btn-secondary"
            disabled={!form.reasonId || action.isPending}
            onClick={() => action.mutate("return-quote")}
          >
            Get return shipping rates
          </button>
          {quote && (
            <>
              <label className="block text-sm">
                Return courier
                <select
                  className="w-full"
                  value={form.courierId}
                  onChange={(e) => {
                    setForm({ ...form, courierId: e.target.value });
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
              </label>
              {!quote.offers.length && (
                <p className="text-sm text-muted">
                  No return courier has an applicable rate on your current plan.
                  Contact support.
                </p>
              )}
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                I authorise the return pickup and selected shipping charge to my
                wallet/credit account.
              </label>
              <button
                type="button"
                className="btn-primary"
                disabled={!confirmed || !form.courierId || action.isPending}
                onClick={() => action.mutate("return")}
              >
                Book return shipment
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
