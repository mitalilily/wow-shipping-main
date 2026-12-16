import {useSearchParams,Link} from "react-router-dom";
import { providerLogos } from "@/lib/providerLogos";
import { ShipmentReview, ReviewValues } from "./ShipmentReview";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";
import { api } from "@/lib/api";

const names: Record<string, string> = {
  skynet: "SkyNet Worldwide Express",
  m5c: "M5C International",
  shipmozo: "Shipmozo International",
  aramex: "Aramex",
  dhl: "DHL Express",
  fedex: "FedEx",
};
const message = (e: any) =>
  e?.response?.data?.error || e?.message || "Unable to complete this action";
export default function InternationalManagementPage({
  basePath = "/international",
  client = api,
}: {
  basePath?: string;
  client?: AxiosInstance;
}) {
  const qc = useQueryClient();
  const [orderReview, setOrderReview] = useState<string | null>(null);
  const [params] = useSearchParams();
  const [seller, setSeller] = useState(params.get("sellerId") || "");
  const [notice, setNotice] = useState("");
  const [carriers, setCarriers] = useState<string[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [rate, setRate] = useState({
    carrier: "aramex",
    country: "US",
    service: "Express",
    baseWeight: ".5",
    basePrice: "",
    stepWeight: ".5",
    stepPrice: "",
    maxWeight: "30",
    transitDays: "",
  });
  const overview = useQuery({
    queryKey: [basePath],
    queryFn: async () => (await client.get(basePath)).data,
  });
  const detail = useQuery({
    queryKey: [basePath, seller],
    queryFn: async () =>
      (await client.get(`${basePath}/sellers/${seller}`)).data,
    enabled: !!seller,
  });
  useEffect(() => {
    if (basePath.startsWith("/demo") && !seller && overview.data?.sellers[0])
      setSeller(overview.data.sellers[0].id);
  }, [basePath, overview.data, seller]);
  const sample = useMutation({
    mutationFn: () => client.post("/demo/sample-kyc"),
    onSuccess: () => qc.invalidateQueries({ queryKey: [basePath] }),
  });
  useEffect(() => {
    if (detail.data) setCarriers(detail.data.carriers);
  }, [detail.data]);
  const mutation = useMutation({
    mutationFn: ({ url, data }: { url: string; data: any }) =>
      client.put(url, data),
    onSuccess: () => {
      setNotice("Changes saved.");
      qc.invalidateQueries({ queryKey: [basePath] });
    },
  });
  const saveRate = useMutation({
    mutationFn: () => client.post(`${basePath}/sellers/${seller}/rates`, rate),
    onSuccess: () => {
      setNotice("Rate card saved.");
      qc.invalidateQueries({ queryKey: [basePath, seller] });
    },
  });
  const download = async (doc: any) => {
    try {
      const { data } = await client.get(`${basePath}/documents/${doc.id}`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(data);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setNotice(message(e));
    }
  };
  return (
    <div className="wow-international">
      <h1>International KYC & Documents</h1><nav className="wow-tabs"><Link to="/users-management?tab=pending_kyc">Domestic KYC</Link><Link to="/orders/international">Orders</Link><Link to="/international/bookings/create">Book shipment</Link><Link to="/international/tracking">Tracking</Link></nav>
      <p className="wow-description">
        Assign couriers, review seller compliance and maintain international
        rate cards.
      </p>
      {(overview.error || detail.error || mutation.error || saveRate.error) && (
        <div role="alert" className="wow-notice wow-error">
          {message(
            overview.error || detail.error || mutation.error || saveRate.error,
          )}
        </div>
      )}
      {notice && (
        <div role="status" className="wow-notice">
          {notice}
        </div>
      )}
      {basePath.startsWith("/demo") && (
        <div className="wow-notice wow-demo-banner">
          <button
            type="button"
            className="wow-secondary"
            disabled={sample.isPending}
            onClick={() => sample.mutate()}
          >
            {sample.isPending ? "Preparing…" : "Prepare Sample KYC for Review"}
          </button>
          <p>
            Use this sample submission to try approval and rejection without
            uploading identity documents.
          </p>
          {sample.error && <p role="alert">{message(sample.error)}</p>}
        </div>
      )}
      <section className="wow-section"><h2>Exporter KYC submissions</h2><p className="wow-description">Select a seller to review their uploaded identity, tax and authorisation documents below. Standard domestic KYC is in Seller Onboarding → KYC.</p><div className="wow-table-scroll"><table className="wow-table"><thead><tr><th>Seller</th><th>Status</th><th>Last updated</th><th>Review</th></tr></thead><tbody>{overview.data?.profiles.filter((p:any)=>p.section==='kyc').map((p:any)=><tr key={p.user_id}><td>{overview.data.sellers.find((s:any)=>s.id===p.user_id)?.seller_code||p.user_id}</td><td>{p.status}</td><td>{new Date(p.updated_at).toLocaleString()}</td><td><button type="button" className="wow-secondary" onClick={()=>setSeller(p.user_id)}>View KYC & documents</button></td></tr>)}</tbody></table>{!overview.data?.profiles.some((p:any)=>p.section==='kyc')&&<p>No exporter KYC submitted yet. Uploaded documents can still be viewed by selecting the seller.</p>}</div></section>
      <section className="wow-section">
        <label className="wow-field">
          <span>Seller</span>
          <select
            value={seller}
            onChange={(e) => {
              setSeller(e.target.value);
              setNotice("");
            }}
          >
            <option value="">Select a seller</option>
            {overview.data?.sellers.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.seller_code || s.name || s.email}
              </option>
            ))}
          </select>
        </label>
        {overview.isLoading && <p>Loading sellers…</p>}
      </section>
      {seller && detail.data && (
        <>
          <section className="wow-section">
            <h2>Assigned Courier Partners</h2>
            <div className="wow-carrier-grid">
              {Object.keys(names).map((id) => (
                <label className="wow-carrier-button" key={id}>
                  <img
                    className="wow-carrier-logo"
                    src={providerLogos[id] || `/brand/${id}.svg`}
                    alt={names[id]}
                  />
                  <span>
                    <input
                      type="checkbox"
                      checked={carriers.includes(id)}
                      onChange={(e) =>
                        setCarriers(
                          e.target.checked
                            ? [...carriers, id]
                            : carriers.filter((c) => c !== id),
                        )
                      }
                    />{" "}
                    Assigned
                  </span>
                </label>
              ))}
            </div>
            <button
              className="wow-primary"
              type="button"
              disabled={mutation.isPending}
              onClick={() =>
                mutation.mutate({
                  url: `${basePath}/sellers/${seller}/carriers`,
                  data: { carriers },
                })
              }
            >
              Save Assignment
            </button>
            <p className="wow-description">
              Assignment controls seller visibility. Live booking requires a
              separate carrier integration.
            </p>
          </section>
          {["kyc", "bank"].map((section) => {
            const profile = detail.data.profiles.find(
              (p: any) => p.section === section,
            );
            return (
              <section className="wow-section" key={section}>
                <h2>
                  {section === "kyc"
                    ? "International KYC"
                    : "International Bank Account"}
                </h2>
                {profile ? (
                  <>
                    <span className="wow-status">{profile.status}</span>
                    <ReviewValues data={profile.data} />
                    {profile.status === "pending" && (
                      <>
                        <label className="wow-field">
                          <span>Review Note / Rejection Reason</span>
                          <textarea
                            value={notes[section] || ""}
                            maxLength={1000}
                            onChange={(e) =>
                              setNotes({ ...notes, [section]: e.target.value })
                            }
                          />
                        </label>
                        <div className="wow-form-actions">
                          {["rejected", "approved"].map((status) => (
                            <button
                              key={status}
                              className={
                                status === "approved"
                                  ? "wow-primary"
                                  : "wow-secondary"
                              }
                              type="button"
                              disabled={mutation.isPending}
                              onClick={() =>
                                mutation.mutate({
                                  url: `${basePath}/sellers/${seller}/review/${section}`,
                                  data: {
                                    status,
                                    note: notes[section] || "",
                                    revision: profile.revision,
                                  },
                                })
                              }
                            >
                              {status === "approved" ? "Approve" : "Reject"}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <p>No submission yet.</p>
                )}
              </section>
            );
          })}
          <section className="wow-section">
            <h2>Compliance Documents</h2>
            <div className="wow-upload-list">
              {detail.data.documents.map((d: any) => (
                <button
                  key={d.id}
                  type="button"
                  className="wow-document"
                  onClick={() => download(d)}
                >
                  <strong>{d.kind}</strong>
                  <span>{d.name}</span>
                  <small>Download for review</small>
                </button>
              ))}
            </div>
            {!detail.data.documents.length && <p>No documents uploaded.</p>}
          </section>
          {basePath.startsWith("/demo") && (
            <section className="wow-section">
              <h2>International Rate Card</h2>
              <p className="wow-description">
                Enter your agreed freight rates in INR. No sample rates are
                preloaded.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  saveRate.mutate();
                }}
              >
                <div className="wow-field-grid">
                  <label className="wow-field">
                    <span>Courier</span>
                    <select
                      value={rate.carrier}
                      onChange={(e) =>
                        setRate({ ...rate, carrier: e.target.value })
                      }
                    >
                      {Object.entries(names).map(([id, name]) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {[
                    ["country", "Destination ISO Country Code"],
                    ["service", "Service Name"],
                    ["baseWeight", "Base Weight (kg)"],
                    ["basePrice", "Base Freight (INR)"],
                    ["stepWeight", "Weight Increment (kg)"],
                    ["stepPrice", "Additional Freight per Increment (INR)"],
                    ["maxWeight", "Maximum Weight (kg)"],
                    ["transitDays", "Transit Time"],
                  ].map(([key, label]) => (
                    <label className="wow-field" key={key}>
                      <span>{label}</span>
                      <input
                        value={rate[key as keyof typeof rate]}
                        required={key !== "transitDays"}
                        type={
                          ["country", "service", "transitDays"].includes(key)
                            ? "text"
                            : "number"
                        }
                        step="any"
                        min="0"
                        maxLength={100}
                        onChange={(e) =>
                          setRate({
                            ...rate,
                            [key]:
                              key === "country"
                                ? e.target.value.toUpperCase()
                                : e.target.value,
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
                <div className="wow-form-actions" style={{ marginTop: 20 }}>
                  <button className="wow-primary" disabled={saveRate.isPending}>
                    Save Rate
                  </button>
                </div>
              </form>
              <div className="wow-table-scroll">
                <table className="wow-table">
                  <thead>
                    <tr>
                      <th>Courier</th>
                      <th>Country</th>
                      <th>Service</th>
                      <th>Base</th>
                      <th>Increment</th>
                      <th>Max Weight</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.data.rates.map((r: any) => (
                      <tr key={r.id}>
                        <td>{names[r.carrier]}</td>
                        <td>{r.country}</td>
                        <td>{r.service}</td>
                        <td>
                          ₹{r.base_price} / {r.base_weight} kg
                        </td>
                        <td>
                          ₹{r.step_price} / {r.step_weight} kg
                        </td>
                        <td>{r.max_weight} kg</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
      {orderReview && (
        <ShipmentReview
          key={orderReview}
          id={orderReview}
          basePath={basePath}
          client={client}
          onClose={() => setOrderReview(null)}
        />
      )}
      <section className="wow-section">
        <h2>International Orders</h2>
        <div className="wow-table-scroll">
          <table className="wow-table">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Seller</th>
                <th>Courier</th>
                <th>Status</th>
                <th>AWB</th>
              </tr>
            </thead>
            <tbody>
              {overview.data?.orders
                .filter((o: any) => !seller || o.user_id === seller)
                .map((o: any) => (
                  <tr key={o.id}>
                    <td>
                      <button
                        type="button"
                        className="wow-text-button"
                        onClick={() => setOrderReview(o.id)}
                      >
                        {o.reference} · Review details
                      </button>
                    </td>
                    <td>
                      {overview.data.sellers.find(
                        (s: any) => s.id === o.user_id,
                      )?.seller_code || o.user_id}
                    </td>
                    <td>{names[o.carrier]}</td>
                    <td>{o.status}</td>
                    <td>{o.awb || "Unbooked"}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          {!overview.data?.orders.length && (
            <div className="wow-empty">No international orders yet.</div>
          )}
        </div>
      </section>
    </div>
  );
}
