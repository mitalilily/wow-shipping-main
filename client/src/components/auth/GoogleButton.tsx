import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Loader2 } from "lucide-react";
import { useGoogleLogin } from "@react-oauth/google";
import { toast } from "sonner";
import { useLoginWithGoogle } from "@/queries/useAuth";
import { ErrorBanner } from "./ErrorBanner";
import type { User } from "@/contexts/AuthContext";

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "";

interface GoogleButtonProps {
  onSuccess: (user: User, isNewUser?: boolean) => void;
  disabled: boolean;
  onLoadingChange?: (loading: boolean) => void;
}

export function GoogleButton({ onSuccess, disabled, onLoadingChange }: GoogleButtonProps) {
  const loginGoogleMutation = useLoginWithGoogle();
  const [popupError, setPopupError] = useState<string | null>(null);

  const trigger = useGoogleLogin({
    onSuccess: async (tokenResponse) => {
      setPopupError(null);
      try {
        const result = await loginGoogleMutation.mutateAsync({
          accessToken: tokenResponse.access_token,
        });
        onSuccess(result.user, result.isNewUser);
      } catch (err) {
        const msg = (err as Error)?.message ?? "Google sign-in failed. Please try again.";
        console.error("Error logging in with Google", err);
        toast.error(msg);
      }
    },
    onError: (error) => {
      // Fires when Google itself rejects the popup — most commonly because the
      // current origin isn't in the OAuth client's "Authorized JavaScript
      // origins" list, or the client ID is wrong. Surface it instead of failing
      // silently so the cause is visible.
      console.error("Error logging in with Google", error);
      const detail =
        (error as { error_description?: string; error?: string })?.error_description ??
        (error as { error?: string })?.error ??
        "Google sign-in couldn't start.";
      const msg = `${detail} — check that this site's URL is an authorized origin for the Google OAuth client.`;
      setPopupError(msg);
      toast.error(msg);
    },
  });

  const loading = loginGoogleMutation.isPending;
  const error = popupError ?? loginGoogleMutation.error?.message ?? null;

  const handleClick = () => {
    if (!GOOGLE_CLIENT_ID) {
      const msg = "Google sign-in isn't configured (missing VITE_GOOGLE_CLIENT_ID).";
      setPopupError(msg);
      toast.error(msg);
      return;
    }
    setPopupError(null);
    trigger();
  };

  useEffect(() => {
    onLoadingChange?.(loading);
  }, [loading, onLoadingChange]);

  return (
    <div>
      <motion.button
        type="button"
        disabled={disabled || loading}
        onClick={handleClick}
        whileHover={{ scale: disabled || loading ? 1 : 1.01 }}
        whileTap={{ scale: disabled || loading ? 1 : 0.99 }}
        className="w-full flex items-center justify-center gap-3 h-12 rounded-xl border border-border-light bg-white hover:bg-surface-muted/50 hover:border-border text-sm font-medium text-foreground transition-all disabled:opacity-60 disabled:cursor-not-allowed"
      >
        {loading ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <svg className="w-5 h-5" viewBox="0 0 24 24">
            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4" />
            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
          </svg>
        )}
        Continue with Google
      </motion.button>

      {error && <ErrorBanner message={error} />}
    </div>
  );
}
