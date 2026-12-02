import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Star } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import type { User } from "@/contexts/AuthContext";
import { AppLogo } from "@/components/common/AppLogo";
import { brand } from "@/config";
import { useSendOtp, useVerifyOtp, useLoginWithPassword } from "@/queries/useAuth";
import { IdentifierStep } from "@/components/auth/IdentifierStep";
import { OtpVerificationStep } from "@/components/auth/OtpVerificationStep";

// ── Constants ──

const RESEND_COOLDOWN = 30; // seconds

// Failed Shopify OAuth redirects back to /signup?error=<code>. Map each code the
// server can emit (see handleShopifyInstall/handleShopifyCallback) to a message.
const SHOPIFY_ERROR_MESSAGES: Record<string, string> = {
  shopify_unavailable: "Shopify sign-in isn't available right now. Please try another method.",
  shopify_invalid_shop: "That doesn't look like a valid Shopify store URL. Please try again.",
  shopify_state: "Your Shopify sign-in session expired. Please try again.",
  shopify_hmac: "We couldn't verify the response from Shopify. Please try again.",
  shopify_no_code: "Shopify didn't complete the sign-in. Please try again.",
  shopify_no_email: "We couldn't read your store owner email from Shopify.",
  shopify_failed: "Something went wrong signing in with Shopify. Please try again.",
};

// ── Types ──

type LoginMethod = "otp" | "password";
type AuthStep = "identifier" | "otp";

// ── Main page ──

export function SignUpPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { login, user } = useAuth();

  // Surface a failed Shopify OAuth redirect (?error=<code>) as an inline message.
  const [shopifyError, setShopifyError] = useState<string | null>(null);

  // OTP flow state
  const [step, setStep] = useState<AuthStep>("identifier");
  const [identifier, setIdentifier] = useState("");
  const [isNewUser, setIsNewUser] = useState(false);
  const [resendTimer, setResendTimer] = useState(0);

  // Login method
  const [loginMethod, setLoginMethod] = useState<LoginMethod>("otp");

  const sendOtpMutation = useSendOtp();
  const verifyOtpMutation = useVerifyOtp();
  const loginPasswordMutation = useLoginWithPassword();

  const loading = sendOtpMutation.isPending || verifyOtpMutation.isPending || loginPasswordMutation.isPending;
  const error = shopifyError ?? sendOtpMutation.error?.message ?? verifyOtpMutation.error?.message ?? loginPasswordMutation.error?.message ?? null;

  // Redirect if already logged in
  useEffect(() => {
    if (!user) return;
    navigate(user.onboardingComplete ? "/home" : "/onboarding", { replace: true });
  }, [user, navigate]);

  // Read a Shopify OAuth error code off the URL, show it, then strip the param.
  useEffect(() => {
    const code = searchParams.get("error");
    if (!code) return;
    setShopifyError(SHOPIFY_ERROR_MESSAGES[code] ?? "Sign-in failed. Please try again.");
    searchParams.delete("error");
    setSearchParams(searchParams, { replace: true });
  }, [searchParams, setSearchParams]);

  // Resend countdown
  useEffect(() => {
    if (resendTimer <= 0) return;
    const id = setTimeout(() => setResendTimer((t) => t - 1), 1000);
    return () => clearTimeout(id);
  }, [resendTimer]);

  // ── Helpers ──

  function afterLogin(resultUser: User, newUser = false) {
    login(resultUser);
    navigate(newUser || !resultUser.onboardingComplete ? "/onboarding" : "/home", {
      replace: true,
    });
  }

  function resetMutations() {
    sendOtpMutation.reset();
    verifyOtpMutation.reset();
    loginPasswordMutation.reset();
    setShopifyError(null);
  }

  // ── OTP flow ──

  async function sendOtp() {
    resetMutations();
    const result = await sendOtpMutation.mutateAsync(identifier.trim());
    setIsNewUser(result.isNewUser);
    setStep("otp");
    setResendTimer(RESEND_COOLDOWN);
  }

  async function handleIdentifierSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!identifier.trim()) return;
    try { await sendOtp(); } catch { /* captured by mutation */ }
  }

  async function handleOtpComplete(code: string) {
    resetMutations();
    try {
      const result = await verifyOtpMutation.mutateAsync({ identifier: identifier.trim(), code });
      afterLogin(result.user, result.isNewUser);
    } catch { /* captured by mutation */ }
  }

  async function handleResend() {
    if (resendTimer > 0) return;
    try { await sendOtp(); } catch { /* captured by mutation */ }
  }

  // ── Password flow ──

  async function handlePasswordSubmit(password: string) {
    resetMutations();
    try {
      const result = await loginPasswordMutation.mutateAsync({ identifier: identifier.trim(), password });
      afterLogin(result.user);
    } catch { /* captured by mutation */ }
  }

  function switchLoginMethod(method: LoginMethod) {
    setLoginMethod(method);
    resetMutations();
  }

  function goBack() {
    setStep("identifier");
    resetMutations();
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
        style={{ background: "rgba(43,128,232,0.22)" }}
        animate={{ y: [0, 26, 0], opacity: [0.5, 0.8, 0.5] }}
        transition={{ duration: 10, repeat: Infinity, ease: "easeInOut" }}
      />
      <motion.div
        className="pointer-events-none absolute -bottom-24 -right-12 h-72 w-72 rounded-full blur-3xl"
        style={{ background: "var(--color-accent-bg)" }}
        animate={{ y: [0, -22, 0], opacity: [0.4, 0.75, 0.4] }}
        transition={{ duration: 12, repeat: Infinity, ease: "easeInOut" }}
      />

      {/* centered glass card */}
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 w-full max-w-md"
      >
        {/* glow ring */}
        <div className="pointer-events-none absolute -inset-2 rounded-[28px] blur-2xl opacity-50" style={{ background: "radial-gradient(60% 60% at 50% 0%, rgba(43,128,232,0.35), transparent 70%)" }} />

        <div className="relative rounded-3xl border border-white/15 bg-background-elevated shadow-2xl shadow-black/50 p-7 sm:p-9">
          <div className="flex justify-center mb-7">
            <AppLogo size="md" />
          </div>

          <AnimatePresence mode="wait">
            {step === "identifier" ? (
              <IdentifierStep
                loginMethod={loginMethod}
                identifier={identifier}
                loading={loading}
                error={error}
                onLoginMethodChange={switchLoginMethod}
                onIdentifierChange={setIdentifier}
                onOtpSubmit={handleIdentifierSubmit}
                onPasswordSubmit={handlePasswordSubmit}
                onGoogleSuccess={afterLogin}
              />
            ) : (
              <OtpVerificationStep
                identifier={identifier}
                isNewUser={isNewUser}
                loading={loading}
                error={error}
                resendTimer={resendTimer}
                onBack={goBack}
                onOtpComplete={handleOtpComplete}
                onResend={handleResend}
              />
            )}
          </AnimatePresence>
        </div>

        {/* trust line */}
        <div className="mt-5 flex items-center justify-center gap-2">
          <div className="flex gap-0.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Star key={i} className="w-3.5 h-3.5 fill-accent text-accent" />
            ))}
          </div>
          <span className="text-xs text-white/45">Trusted by 500+ Indian sellers</span>
        </div>
      </motion.div>

      <p className="relative z-10 mt-6 text-center text-[11px] text-white/30">
        © {new Date().getFullYear()} {brand.name}
      </p>
    </div>
  );
}
