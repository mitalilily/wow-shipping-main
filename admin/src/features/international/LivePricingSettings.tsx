import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export function LivePricingSettings() {
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const settings = useQuery({
    queryKey: ["international-live-pricing"],
    queryFn: async () => (await api.get("/international/pricing")).data,
  });
  useEffect(() => {
    if (settings.data)
      setValues(
        Object.fromEntries(
          settings.data.providers.map((p: any) => [
            p.carrier,
            p.percent === null ? "" : String(p.percent),
          ]),
        ),
      );
  }, [settings.data]);
  const save = useMutation({
    mutationFn: async (carrier: string) =>
      api.put(`/international/pricing/${carrier}`, {
        percent: Number(values[carrier]),
      }),
    onSuccess: () => {
      setNotice(
        "Markup saved. Existing quotes must be refreshed before booking.",
      );
      qc.invalidateQueries({ queryKey: ["international-live-pricing"] });
    },
  });
  const error = settings.error || save.error;
  return (
    <section className="wow-section" aria-label="Live international pricing">
      <h2>Live international pricing</h2>
      <p>
        Set your percentage on each courier’s returned INR quote total. No
        markup is preselected. Enter 0 explicitly to sell at the quoted cost.
        This setting applies to all sellers using that provider.
      </p>
      {settings.isLoading && <p>Loading pricing settings…</p>}
      {error && (
        <p role="alert">
          {(error as any)?.response?.data?.error ||
            "Unable to load or save pricing. Retry."}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <div className="wow-field-grid">
        {settings.data?.providers.map((provider: any) => (
          <div key={provider.carrier}>
            <label className="wow-field">
              <span>
                {provider.carrier === "shipmozo" ? "Shipmozo" : "SkyNet"} markup
                (%)
              </span>
              <input
                type="number"
                min="0"
                max="1000"
                step="0.01"
                value={values[provider.carrier] ?? ""}
                placeholder="Not configured"
                onChange={(e) => {
                  setValues((v) => ({
                    ...v,
                    [provider.carrier]: e.target.value,
                  }));
                  setNotice("");
                }}
              />
            </label>
            <p>
              {provider.percent === null
                ? "Selling quotes and booking blocked until you configure pricing."
                : `Current markup: ${provider.percent}%`}
            </p>
            <button
              type="button"
              className="wow-primary"
              disabled={
                save.isPending ||
                !values[provider.carrier]?.trim() ||
                !Number.isFinite(Number(values[provider.carrier]))
              }
              onClick={() => save.mutate(provider.carrier)}
            >
              Save {provider.carrier === "shipmozo" ? "Shipmozo" : "SkyNet"}{" "}
              pricing
            </button>
          </div>
        ))}
      </div>
      <p>
        Only the final shipping price is sent to sellers. Cost and markup are
        visible in shipment review. Booking reserves the accepted price from the
        seller’s INR wallet; pending or cancelled shipments require billing
        reconciliation.
      </p>
    </section>
  );
}
