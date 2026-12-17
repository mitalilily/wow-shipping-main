import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

type CourierResponse = {
  id: string;
  carrier: string;
  operation: string;
  createdAt: string;
  body?: unknown;
  httpStatus?: number;
  requestId?: string;
  transportError?: string;
};

const stages: Record<string, string> = {
  authenticate: "Authenticate",
  internationalRates: "Get international rates",
  rates: "Get rates",
  countries: "Check destination",
  warehouses: "Find pickup warehouse",
  createWarehouse: "Create pickup warehouse",
  shipper: "Create shipper",
  internationalPush: "Create international order",
  assign: "Assign courier and get AWB",
  detail: "Check existing courier order",
  createDocket: "Book docket",
  tracking: "Check tracking",
  shipment: "Book shipment",
  csbv: "Book CSB-V shipment",
  services: "Check service catalogue",
  otp: "Request DHL OTP",
};

export function CourierResponses({ orderId, checkShipmozo = false }: {
  orderId: string;
  checkShipmozo?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const cache = useQueryClient();
  const path = `/international/orders/${orderId}`;
  const key = ["international-courier-responses", orderId];
  const history = useQuery({
    queryKey: key,
    enabled: open,
    queryFn: async () => (await api.get<{ responses: CourierResponse[] }>(path + "/courier-responses")).data.responses,
  });
  const check = useMutation({
    mutationFn: async () => (await api.post<{ providerOrderId: string; status: string; awb: string | null; confirmed: boolean }>(path + "/check-shipmozo")).data,
    onSettled: () => cache.invalidateQueries({ queryKey: key }),
  });
  const checkError = check.error as { response?: { data?: { error?: string } } } | null;

  return (
    <details className="wow-details wow-section" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Courier responses</summary>
      <div className="wow-section-body">
        <div className="flex flex-wrap gap-2">
          <button type="button" className="wow-secondary" disabled={history.isFetching} onClick={() => history.refetch()}>Refresh log</button>
          {checkShipmozo && (
            <button type="button" className="wow-secondary" disabled={check.isPending} onClick={() => check.mutate()}>
              {check.isPending ? "Checking Shipmozo…" : "Check existing Shipmozo order"}
            </button>
          )}
        </div>
        {check.data && (
          <p role="status">
            Shipmozo order {check.data.providerOrderId} · {check.data.status} · {check.data.awb ? `AWB ${check.data.awb}` : "Awaiting AWB"}
            {check.data.confirmed && " · Booking confirmed in WOW. Reload the shipment to see its updated status."}
          </p>
        )}
        {checkError && <p role="alert">{checkError.response?.data?.error || "Could not check Shipmozo"}</p>}
        {history.isLoading && <p role="status">Loading courier responses…</p>}
        {history.isError && <p role="alert">Could not load courier responses. Refresh the log to retry.</p>}
        {history.data?.length === 0 && <p>No courier responses have been recorded for this shipment yet.</p>}
        {history.data?.map(event => (
          <details key={event.id} className="wow-details">
            <summary>
              {stages[event.operation] || event.operation} · {event.carrier} · {event.httpStatus ? `HTTP ${event.httpStatus}` : "No HTTP status"} · {new Date(event.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
            </summary>
            {event.requestId && <p>Courier request ID {event.requestId}</p>}
            {event.transportError && <p>{event.transportError}</p>}
            {event.body != null && <pre className="my-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-100 p-3 text-slate-900" tabIndex={0} aria-label="Courier response">{JSON.stringify(event.body, null, 2)}</pre>}
          </details>
        ))}
      </div>
    </details>
  );
}
