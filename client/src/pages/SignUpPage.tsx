import { useState, useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { ShippingScene } from "@/components/common/ShippingScene";
import { useAuth } from "@/contexts/AuthContext";
import type { User } from "@/contexts/AuthContext";
import { AppLogo } from "@/components/common/AppLogo";
import { brand } from "@/config";
import {
  useSendOtp,
  useVerifyOtp,
  useLoginWithPassword,
} from "@/queries/useAuth";
import { IdentifierStep } from "@/components/auth/IdentifierStep";
import { OtpVerificationStep } from "@/components/auth/OtpVerificationStep";

// ── Constants ──

const RESEND_COOLDOWN = 30; // seconds

// Failed Shopify OAuth redirects back to /signup?error=<code>. Map each code the
// server can emit (see handleShopifyInstall/handleShopifyCallback) to a message.
const SHOPIFY_ERROR_MESSAGES: Record<string, string> = {
  shopify_unavailable:
    "Shopify sign-in isn't available right now. Please try another method.",
  shopify_invalid_shop:
    "That doesn't look like a valid Shopify store URL. Please try again.",
  shopify_state: "Your Shopify sign-in session expired. Please try again.",
  shopify_hmac:
    "We couldn't verify the response from Shopify. Please try again.",
  shopify_no_code: "Shopify didn't complete the sign-in. Please try again.",
  shopify_no_email: "We couldn't read your store owner email from Shopify.",
  shopify_failed:
    "Something went wrong signing in with Shopify. Please try again.",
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
  const [loginMethod, setLoginMethod] = useState<LoginMethod>(
    searchParams.get("method") === "password" ? "password" : "otp",
  );

  const sendOtpMutation = useSendOtp();
  const verifyOtpMutation = useVerifyOtp();
  const loginPasswordMutation = useLoginWithPassword();

  const loading =
    sendOtpMutation.isPending ||
    verifyOtpMutation.isPending ||
    loginPasswordMutation.isPending;
  const error =
    shopifyError ??
    sendOtpMutation.error?.message ??
    verifyOtpMutation.error?.message ??
    loginPasswordMutation.error?.message ??
    null;

  // Redirect if already logged in
  useEffect(() => {
    if (!user) return;
    navigate(user.onboardingComplete ? "/home" : "/onboarding", {
      replace: true,
    });
  }, [user, navigate]);

  // Read a Shopify OAuth error code off the URL, show it, then strip the param.
  useEffect(() => {
    const code = searchParams.get("error");
    if (!code) return;
    setShopifyError(
      SHOPIFY_ERROR_MESSAGES[code] ?? "Sign-in failed. Please try again.",
    );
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
    navigate(
      newUser || !resultUser.onboardingComplete ? "/onboarding" : "/home",
      {
        replace: true,
      },
    );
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
    try {
      await sendOtp();
    } catch {
      /* captured by mutation */
    }
  }

  async function handleOtpComplete(code: string) {
    resetMutations();
    try {
      const result = await verifyOtpMutation.mutateAsync({
        identifier: identifier.trim(),
        code,
      });
      afterLogin(result.user, result.isNewUser);
    } catch {
      /* captured by mutation */
    }
  }

  async function handleResend() {
    if (resendTimer > 0) return;
    try {
      await sendOtp();
    } catch {
      /* captured by mutation */
    }
  }

  // ── Password flow ──

  async function handlePasswordSubmit(password: string) {
    resetMutations();
    try {
      const result = await loginPasswordMutation.mutateAsync({
        identifier: identifier.trim(),
        password,
      });
      afterLogin(result.user);
    } catch {
      /* captured by mutation */
    }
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
    <div className="wow-auth">
      <aside className="wow-auth-story">
        <AppLogo size="lg" />
        <div className="wow-auth-copy">
          <p className="wow-eyebrow">YOUR WORLD. DELIVERED.</p>
          <h1>
            Big ambitions.
            <br />
            Borderless shipping.
          </h1>
          <p>
            From your first parcel to your next big market. Bring every shipment
            together with WOW Shippings.
          </p>
        </div>
        <ShippingScene />
        <div className="wow-auth-caption">
          <span>Domestic & International</span>
          <strong>One place. Every possibility.</strong>
        </div>
      </aside>
      <main className="wow-auth-main">
        <div className="wow-auth-mobile-logo">
          <AppLogo size="md" />
        </div>
        <div className="wow-auth-form">
          <span className="wow-eyebrow">SELLER WORKSPACE</span>{" "}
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
          <div className="wow-demo-entry">
            <p>Explore a fully populated shipping workspace</p>
            <Link to="/demo" className="wow-secondary">
              Explore Seller Demo
            </Link>
            <small>
              Sample orders, tracking, reports and finances. No payment.
            </small>
          </div>
        </div>
        <footer>
          &copy; {new Date().getFullYear()} {brand.name}
        </footer>
      </main>
    </div>
  );
}
