import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { startSellerDemo } from "@/lib/demo";
import { useQueryClient } from "@tanstack/react-query";
export function DemoPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (started && user?.isDemo) navigate("/home", { replace: true });
  }, [started, user, navigate]);
  useEffect(() => {
    let mounted = true;
    queryClient
      .cancelQueries()
      .then(() => startSellerDemo())
      .then((user) => {
        if (mounted) {
          // Switching to the sample seller must not retain another account's data.
          // Keep the mounted AuthProvider's query object. Removing that active
          // query disconnects its observer from the subsequent login update.
          queryClient.removeQueries({
            predicate: (q) => q.queryKey[0] !== "auth",
          });
          login(user);
          setStarted(true);
        }
      })
      .catch((e) => {
        if (mounted)
          setError(
            e?.response?.data?.error ||
              "Unable to open the demo. Please try again.",
          );
      });
    return () => {
      mounted = false;
    };
  }, [login, navigate, queryClient]);
  return (
    <main className="wow-auth-main" style={{ minHeight: "100vh" }}>
      <h1>{error ? "Demo unavailable" : "Preparing your demo workspace…"}</h1>
      <p>
        {error ||
          "Creating an isolated sample seller. No courier or payment will be contacted."}
      </p>
      {error && <Link to="/signup">Back to Sign In</Link>}
    </main>
  );
}
