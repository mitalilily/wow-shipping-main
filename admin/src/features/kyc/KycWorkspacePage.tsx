import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useUser, useUsers } from "@/features/users/queries";
import { KycReviewPanel } from "./components/KycReviewPanel";

const errorText = (error: any) => error?.response?.data?.error || error?.message || "Could not complete this action";

export default function KycWorkspacePage() {
  const [params, setParams] = useSearchParams();
  const type = params.get("type") === "international" ? "international" : "domestic";
  const [sellerId, setSellerId] = useState(params.get("sellerId") || "");
  const [search, setSearch] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => { setSellerId(params.get("sellerId") || ""); }, [params]);
  const qc = useQueryClient();
  const users = useUsers({ search, page: 1, limit: 50 });
  const domesticPending = useUsers({ kycStatus: "pending", page: 1, limit: 50 });
  const internationalPending = useQuery({
    queryKey: ["international-kyc-overview"],
    queryFn: async () => (await api.get("/international")).data,
    enabled: type === "international",
  });
  const selectedSeller = useUser(sellerId);
  const international = useQuery({
    queryKey: ["international-kyc", sellerId],
    queryFn: async () => (await api.get(`/international/sellers/${sellerId}`)).data,
    enabled: !!sellerId && type === "international",
  });
  const profile = useMemo(() => international.data?.profiles?.find((p: any) => p.section === "kyc"), [international.data]);
  const review = useMutation({
    mutationFn: async (status: "approved" | "rejected") => (await api.put(`/international/sellers/${sellerId}/review/kyc`, { status, note: note.trim(), revision: profile.revision })).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["international-kyc", sellerId] });
      qc.invalidateQueries({ queryKey: ["international-kyc-overview"] });
      setNote("");
    },
  });
  const openDocument = async (doc: any) => {
    try {
      const { data } = await api.get(`/international/documents/${doc.id}`, { responseType: "blob" });
      const url = URL.createObjectURL(data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = doc.name;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { alert(errorText(error)); }
  };

  return <div className="wow-international wow-kyc-workspace">
    <div className="wow-section">
      <h1>KYC & Documents</h1>
      <p className="wow-description">Choose a seller, then review their identity and shipping documents.</p>
      <nav className="wow-kyc-switch" aria-label="KYC type">
        <button type="button" className={type === "domestic" ? "active" : ""} aria-current={type === "domestic" ? "page" : undefined} onClick={() => setParams({ type: "domestic", ...(sellerId ? { sellerId } : {}) })}>Domestic</button>
        <button type="button" className={type === "international" ? "active" : ""} aria-current={type === "international" ? "page" : undefined} onClick={() => setParams({ type: "international", ...(sellerId ? { sellerId } : {}) })}>International</button>
      </nav>
      <div className="wow-field-grid wow-kyc-chooser">
        <label className="wow-field"><span>Find seller</span><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, email or seller ID" /></label>
        <label className="wow-field"><span>Seller</span><select value={sellerId} onChange={e => { const id = e.target.value; setSellerId(id); setParams({ type, ...(id ? { sellerId: id } : {}) }); }}>
          <option value="">Select a seller</option>
          {selectedSeller.data?.user && !users.data?.users.some(user => user.id === sellerId) && <option value={sellerId}>{selectedSeller.data.user.sellerCode || selectedSeller.data.user.name || selectedSeller.data.user.email}</option>}
          {users.data?.users.map(user => <option key={user.id} value={user.id}>{user.sellerCode || user.name || user.email} · {user.businessName || user.name || user.email}</option>)}
        </select></label>
      </div>
      {users.isLoading && <p role="status">Loading sellers…</p>}
      {users.error && <p role="alert">{errorText(users.error)}</p>}
    </div>
    <div className="wow-section">
      <h2>Awaiting review</h2>
      <div className="wow-table-scroll"><table className="wow-table"><thead><tr><th>Seller</th><th>Company</th><th>Submitted</th><th>Review</th></tr></thead><tbody>
        {type === "domestic" ? domesticPending.data?.users.map(user => <tr key={user.id}><td>{user.name || user.email || user.sellerCode}</td><td>{user.businessName || "—"}</td><td>Domestic KYC</td><td><button className="wow-secondary" type="button" onClick={() => { setSellerId(user.id); setParams({ type, sellerId: user.id }); }}>Review</button></td></tr>) : internationalPending.data?.profiles.filter((item: any) => item.section === "kyc" && item.status === "pending").map((item: any) => { const user = internationalPending.data?.sellers.find((seller: any) => seller.id === item.user_id); return <tr key={item.user_id}><td>{user?.name || user?.email || user?.seller_code || item.user_id}</td><td>{user?.seller_code || "—"}</td><td>{new Date(item.updated_at).toLocaleString()}</td><td><button className="wow-secondary" type="button" onClick={() => { setSellerId(item.user_id); setParams({ type, sellerId: item.user_id }); }}>Review</button></td></tr>; })}
      </tbody></table></div>
      {type === "domestic" && !domesticPending.isLoading && !domesticPending.data?.users.length && <p>No domestic KYC requests awaiting review.</p>}
      {type === "international" && !internationalPending.isLoading && !internationalPending.data?.profiles.some((item: any) => item.section === "kyc" && item.status === "pending") && <p>No international KYC requests awaiting review.</p>}
    </div>
    {sellerId && (type === "domestic" ? <KycReviewPanel userId={sellerId} /> : <div className="wow-section wow-kyc-review">
      {international.isLoading && <p role="status">Loading international KYC…</p>}
      {international.error && <p role="alert">{errorText(international.error)}</p>}
      {!international.isLoading && !international.error && <>
        <div className="wow-row"><h2>International KYC</h2><span className="wow-status">{profile?.status || "Not submitted"}</span></div>
        {profile ? <>
          <div className="wow-kyc-facts">
            {[["Legal name", profile.data?.companyName], ["Organisation", profile.data?.organisationType], ["Contact", profile.data?.contactName], ["Email", profile.data?.contactEmail], ["Phone", profile.data?.contactPhone], ["IEC", profile.data?.iec], ["GSTIN", profile.data?.gstin], ["AD code", profile.data?.adCode]].filter(([, value]) => value).map(([label, value]) => <div key={label}><small>{label}</small><strong>{value}</strong></div>)}
          </div>
          {profile.status === "pending" && <div className="wow-kyc-review-actions">
            <label className="wow-field"><span>Review note (required when rejecting)</span><textarea value={note} onChange={e => setNote(e.target.value)} maxLength={1000} /></label>
            <div className="wow-form-actions"><button type="button" className="wow-secondary" disabled={review.isPending || !note.trim()} onClick={() => review.mutate("rejected")}>Reject</button><button type="button" className="wow-primary" disabled={review.isPending} onClick={() => review.mutate("approved")}>Approve</button></div>
          </div>}
        </> : <p>No international KYC submitted yet.</p>}
        <h3>Documents</h3>
        <div className="wow-upload-list">{international.data?.documents?.map((doc: any) => <button key={doc.id} className="wow-document" type="button" onClick={() => openDocument(doc)}><strong>{String(doc.kind).replace(/([A-Z])/g, " $1")}</strong><span>{doc.name}</span><small>Download for review</small></button>)}</div>
        {!international.data?.documents?.length && <p>No international documents uploaded.</p>}
        {review.error && <p role="alert">{errorText(review.error)}</p>}
      </>}
    </div>)}
  </div>;
}
