import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api, setAccessToken } from "@/lib/api";
import { saveAdminViewToken, clearAdminViewToken } from "@/lib/adminView";
import { SESSION_QUERY_KEY } from "@/queries/useAuth";

export function AdminViewPage() {
  const started = useRef(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const ticket = window.location.hash.slice(1);
    window.history.replaceState(null, "", "/admin-view");
    if (!ticket) { setError("This seller view link is missing or already used."); return; }
    void (async () => {
      try {
        const { data } = await api.post<{ accessToken: string }>("/auth/admin-view/redeem", { ticket });
        saveAdminViewToken(data.accessToken);
        setAccessToken(data.accessToken);
        const session = await api.get("/auth/me");
        queryClient.setQueryData(SESSION_QUERY_KEY, session.data.user);
        navigate("/home", { replace: true });
      } catch (err) {
        clearAdminViewToken();
        setAccessToken(null);
        setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Could not open this seller view. Return to admin and try again.");
      }
    })();
  }, [navigate, queryClient]);

  return <main className="min-h-screen grid place-items-center bg-[#f5f7fc] p-6">
    <section className="max-w-md rounded-2xl border border-[#cad6e6] bg-white p-8 text-center shadow-sm">
      <h1 className="text-xl font-semibold text-[#18263c]">Enter seller panel</h1>
      <p role={error ? "alert" : "status"} className="mt-3 text-sm text-[#43536c]">
        {error || "Opening the seller panel securely…"}
      </p>
      {error && <button type="button" className="mt-5 rounded-lg border border-[#cad6e6] px-4 py-2 text-sm" onClick={() => window.close()}>Close tab</button>}
    </section>
  </main>;
}
