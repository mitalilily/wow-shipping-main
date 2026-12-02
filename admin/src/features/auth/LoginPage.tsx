import { motion } from "framer-motion";
import { ShippingScene } from "@/components/common/ShippingScene";
import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Mail, Lock, Eye, EyeOff, Loader2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useLogin } from "@/features/auth/queries";
import { AppLogo } from "@/components/common/AppLogo";
import { brand } from "@/config";

export default function LoginPage() {
  const navigate = useNavigate();
  const { login, user } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [focusedField, setFocusedField] = useState<string | null>(null);

  const loginMutation = useLogin();
  const loading = loginMutation.isPending;
  const error = loginMutation.error?.message ?? null;

  // Redirect if already logged in
  useEffect(() => {
    if (user) navigate("/", { replace: true });
  }, [user, navigate]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return;

    loginMutation.reset();
    try {
      const result = await loginMutation.mutateAsync({
        email: email.trim(),
        password,
      });
      login(result.user);
      navigate("/", { replace: true });
    } catch {
      /* error captured by mutation */
    }
  }

  return (
    <div className="wow-auth">
      <aside className="wow-auth-story">
        <AppLogo size="lg" />
        <div className="wow-auth-copy">
          <p className="wow-eyebrow">THE WORLD KEEPS MOVING.</p>
          <h1>
            Keep every
            <br />
            shipment in sync.
          </h1>
          <p>
            Your operations, couriers and seller network, connected in one WOW
            Shippings workspace.
          </p>
        </div>
        <ShippingScene />
        <div className="wow-auth-caption">
          <span>Operations, connected.</span>
          <strong>Make every delivery count.</strong>
        </div>
      </aside>
      <main className="wow-auth-main">
        <div className="wow-auth-mobile-logo">
          <AppLogo />
        </div>
        <div className="wow-auth-form">
          <span className="wow-eyebrow">ADMIN CONSOLE</span>
          <h1>Welcome back.</h1>
          <p className="wow-description">
            Sign in to manage WOW Shippings.
          </p>{" "}
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Email */}
            <div>
              <label className="block text-xs font-semibold text-foreground mb-1.5">
                Email
              </label>
              <div
                className={`flex items-center h-12 rounded-xl border-2 transition-all duration-200 ${
                  focusedField === "email"
                    ? "border-primary bg-primary/[0.03] shadow-md shadow-primary/10"
                    : "border-border-light bg-background hover:border-primary/20"
                }`}
              >
                <span
                  className={`flex items-center justify-center w-10 h-full transition-colors ${focusedField === "email" ? "text-primary" : "text-muted"}`}
                >
                  <Mail className="w-4 h-4" />
                </span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onFocus={() => setFocusedField("email")}
                  onBlur={() => setFocusedField(null)}
                  placeholder={brand.supportEmail}
                  autoComplete="username"
                  autoFocus
                  required
                  className="flex-1 h-full pr-3 text-sm font-medium text-foreground bg-transparent border-none outline-none placeholder:text-tertiary"
                />
              </div>
            </div>

            {/* Password */}
            <div>
              <label className="block text-xs font-semibold text-foreground mb-1.5">
                Password
              </label>
              <div
                className={`flex items-center h-12 rounded-xl border-2 transition-all duration-200 ${
                  focusedField === "password"
                    ? "border-primary bg-primary/[0.03] shadow-md shadow-primary/10"
                    : "border-border-light bg-background hover:border-primary/20"
                }`}
              >
                <span
                  className={`flex items-center justify-center w-10 h-full transition-colors ${focusedField === "password" ? "text-primary" : "text-muted"}`}
                >
                  <Lock className="w-4 h-4" />
                </span>
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onFocus={() => setFocusedField("password")}
                  onBlur={() => setFocusedField(null)}
                  placeholder="Password"
                  autoComplete="current-password"
                  required
                  className="flex-1 h-full text-sm font-medium text-foreground bg-transparent border-none outline-none placeholder:text-tertiary"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="px-3 text-muted hover:text-foreground transition-colors"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Error */}
            {error && (
              <motion.p
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-xs text-danger font-medium bg-danger-bg rounded-lg px-3 py-2"
              >
                {error}
              </motion.p>
            )}

            {/* Submit */}
            <motion.button
              type="submit"
              disabled={loading}
              whileHover={{ scale: loading ? 1 : 1.01 }}
              whileTap={{ scale: loading ? 1 : 0.98 }}
              className="w-full inline-flex items-center justify-center gap-2 h-12 text-sm font-semibold text-white bg-gradient-to-r from-primary to-primary-hover rounded-xl transition-all shadow-lg shadow-primary/20 hover:shadow-primary/35 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Signing in...
                </>
              ) : (
                "Sign in"
              )}
            </motion.button>
          </form>
          <div className="wow-demo-entry"><p>Explore the international operations workflow</p><Link to="/demo" className="wow-secondary">Explore Admin Demo</Link><small>Isolated sample data. No live admin access.</small></div>
        </div>
        <footer>
          &copy; {new Date().getFullYear()} {brand.name}
        </footer>
      </main>
    </div>
  );
}
