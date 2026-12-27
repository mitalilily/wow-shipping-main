import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  useQuery,
  useQueryClient,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { api } from "@/lib/api";
import { setWorkspaceSeller } from "./booking/api";
import { InternationalOrderPage } from "./booking/InternationalOrderPage";
import { CourierResponses } from "./CourierResponses";
export default function InternationalBookingPage() {
  const parentCache = useQueryClient();
  useEffect(
    () => () => {
      void parentCache.invalidateQueries({
        queryKey: ["international-order-table"],
      });
      void parentCache.invalidateQueries({ queryKey: ["admin-booking-owner"] });
    },
    [parentCache],
  );
  const [params] = useSearchParams();
  const id = params.get("shipment") || undefined;
  const [seller, setSeller] = useState(params.get("sellerId") || "");
  const data = useQuery({
    queryKey: ["international-booking-admin"],
    queryFn: async () => (await api.get("/international")).data,
  });
  const detail = useQuery({
    queryKey: ["admin-booking-owner", id],
    enabled: !!id,
    queryFn: async () => (await api.get(`/international/orders/${id}`)).data,
  });
  const owner = id
    ? detail.data?.userId ||
      data.data?.orders?.find((o: any) => o.id === id)?.user_id
    : seller;
  const cache = useMemo(() => new QueryClient({
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
  }), [owner]);
  if (detail.error)
    return (
      <p role="alert">
        Unable to load this shipment. Return to International Orders and retry.
      </p>
    );
  if (data.error)
    return <p role="alert">Unable to load sellers. Refresh and retry.</p>;
  if (data.isLoading || (id && detail.isLoading))
    return <p role="status">Loading booking workspace…</p>;
  if (!owner)
    return (
      <section className="wow-international wow-section">
        <label className="wow-field">
          <span>Book for seller</span>
          <select value={seller} onChange={(e) => setSeller(e.target.value)}>
            <option value="">Select seller</option>
            {data.data.sellers.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.seller_code} · {s.name || s.email}
              </option>
            ))}
          </select>
        </label>
      </section>
    );
  setWorkspaceSeller(owner);
  return (
    <>
      <div className="wow-notice">
        Booking for {data.data.sellers.find((s: any) => s.id === owner)?.seller_code || "selected seller"}.
        {" "}<Link to={`/users-management/${owner}?tab=kyc&kycType=international`}>KYC & documents</Link>
        {!id && <button className="wow-text-button" type="button" onClick={() => setSeller("")}>Change seller</button>}
      </div>
      <QueryClientProvider client={cache}>
        <InternationalOrderPage key={owner + String(id)} />
      </QueryClientProvider>
      {id && <CourierResponses key={id} orderId={id} checkShipmozo={detail.data?.carrier === "shipmozo" && detail.data?.status === "booking_pending"} />}
    </>
  );
}
