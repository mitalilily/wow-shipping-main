import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { Mail, Lock, Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";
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
      const result = await loginMutation.mutateAsync({ email: email.trim(), password });
      login(result.user);
      navigate("/", { replace: true });
    } catch {
      /* error captured by mutation */
    }
  }

  return (
    <div
      className="relative min-h-screen flex flex-col items-center justify-center px-5 py-10 overflow-hidden"
      style={{
        background:
          "linear-gradient(155deg, var(--color-hero-dark) 0%, var(--color-hero-gradient-end) 58%, var(--color-hero-dark) 100%)",
      }}
    >
      {/* faint grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.04]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(120,170,255,1) 1px,transparent 1px),linear-gradient(90deg,rgba(120,170,255,1) 1px,transparent 1px)",
          backgroundSize: "52px 52px",
        }}
      />
      {/* animated glow blobs */}
      <motion.div
        className="pointer-events-none absolute -top-24 -left-16 h-80 w-80 rounded-full blur-3xl"
        style={{ background: "rgba(43,128,232,0.20)" }}
        animate={{ y: [0, 26, 0], opacity: [0.45, 0.75, 0.45] }}
        transition={{ duration: 10, repeat: Infinity, ease: "easeInOut" }}
      />
      <motion.div
        className="pointer-events-none absolute -bottom-24 -right-12 h-72 w-72 rounded-full blur-3xl"
        style={{ background: "var(--color-accent-bg)" }}
        animate={{ y: [0, -22, 0], opacity: [0.4, 0.7, 0.4] }}
        transition={{ duration: 12, repeat: Infinity, ease: "easeInOut" }}
      />

      {/* logo top */}
      <div className="relative z-10 mb-7">
        <AppLogo size="md" textClassName="text-white" />
      </div>

      {/* centered glass card */}
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 w-full max-w-md"
      >
        {/* glow ring */}
        <div
          className="pointer-events-none absolute -inset-2 rounded-[28px] blur-2xl opacity-50"
          style={{ background: "radial-gradient(60% 60% at 50% 0%, rgba(43,128,232,0.35), transparent 70%)" }}
        />

        <div className="relative rounded-3xl border border-white/15 bg-background-elevated shadow-2xl shadow-black/50 p-7 sm:p-9">
          {/* header */}
          <div className="mb-7">
            <div className="w-12 h-12 rounded-2xl grid place-items-center bg-primary text-white mb-5 shadow-lg shadow-primary/20">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 mb-3 border border-border-light bg-surface-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              <span className="text-[10px] font-bold uppercase tracking-wide text-muted">Admin Console</span>
            </div>
            <h2 className="text-2xl sm:text-[28px] font-bold text-foreground mb-1.5">Welcome back</h2>
            <p className="text-sm text-muted">Sign in to the {brand.name} admin console</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Email */}
            <div>
              <label className="block text-xs font-semibold text-foreground mb-1.5">Email</label>
              <div
                className={`flex items-center h-12 rounded-xl border-2 transition-all duration-200 ${
                  focusedField === "email"
                    ? "border-primary bg-primary/[0.03] shadow-md shadow-primary/10"
                    : "border-border-light bg-background hover:border-primary/20"
                }`}
              >
                <span className={`flex items-center justify-center w-10 h-full transition-colors ${focusedField === "email" ? "text-primary" : "text-muted"}`}>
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
              <label className="block text-xs font-semibold text-foreground mb-1.5">Password</label>
              <div
                className={`flex items-center h-12 rounded-xl border-2 transition-all duration-200 ${
                  focusedField === "password"
                    ? "border-primary bg-primary/[0.03] shadow-md shadow-primary/10"
                    : "border-border-light bg-background hover:border-primary/20"
                }`}
              >
                <span className={`flex items-center justify-center w-10 h-full transition-colors ${focusedField === "password" ? "text-primary" : "text-muted"}`}>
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
                  tabIndex={-1}
                  className="px-3 text-muted hover:text-foreground transition-colors"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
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
        </div>

        {/* footer */}
        <p className="mt-5 flex items-center justify-center gap-1.5 text-xs text-white/40">
          <Lock className="w-3.5 h-3.5" />
          Authorized personnel only · {brand.name}
        </p>
      </motion.div>
    </div>
  );
}
