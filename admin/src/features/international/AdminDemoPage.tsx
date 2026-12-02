import { useEffect, useState } from "react";
import axios from "axios";
import { Link } from "react-router-dom";
import { AppLogo } from "@/components/common/AppLogo";
import InternationalManagementPage from "./index";
const client = axios.create({
  baseURL: import.meta.env.DEV
    ? "/api"
    : import.meta.env.VITE_API_URL?.trim() || "/api",
  withCredentials: true,
  timeout: 60000,
});
let pending: Promise<void> | null = null;
function session() {
  if (!pending)
    pending = client
      .post("/demo/session")
      .then(({ data }) => {
        client.defaults.headers.common.Authorization = `Bearer ${data.accessToken}`;
      })
      .finally(() => {
        pending = null;
      });
  return pending;
}
client.interceptors.response.use(
  (r) => r,
  async (error) => {
    const request = error.config;
    if (
      error.response?.status === 401 &&
      !request._retry &&
      !request.url.includes("/demo/session")
    ) {
      request._retry = true;
      await session();
      request.headers.Authorization =
        client.defaults.headers.common.Authorization;
      return client(request);
    }
    throw error;
  },
);
export function AdminDemoPage() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let mounted = true;
    session()
      .then(() => {
        if (mounted) setReady(true);
      })
      .catch((e) => {
        if (mounted)
          setError(e?.response?.data?.error || "Unable to open the demo");
      });
    return () => {
      mounted = false;
    };
  }, []);
  return (
    <div
      className="wow-workspace"
      style={{ minHeight: "100vh", padding: "24px" }}
    >
      <div className="wow-row">
        <AppLogo />
        <Link to="/login">Back to Sign In</Link>
      </div>
      <div className="wow-notice wow-demo-banner">
        <strong>ADMIN DEMO</strong> Only this browser’s sample seller is
        visible. No live administrator privileges, courier requests or payments
        are enabled.
      </div>
      {error ? (
        <div role="alert" className="wow-notice wow-error">
          {error}
        </div>
      ) : ready ? (
        <InternationalManagementPage
          basePath="/demo/admin/international"
          client={client}
        />
      ) : (
        <p role="status">Preparing isolated demo operations…</p>
      )}
    </div>
  );
}
