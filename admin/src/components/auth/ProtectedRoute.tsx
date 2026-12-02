import { Link, Navigate } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import FullPageLoader from "@/components/common/FullPageLoader";

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();

  if (loading) return <FullPageLoader />;

  if (!user) return <Navigate to="/login" replace />;

  return <>{children}</>;
}

/**
 * Gates a route to superadmins only. Renders its children if the current user
 * has `role: "superadmin"`, otherwise redirects to the dashboard.
 */
export function SuperadminRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, isSuperadmin } = useAuth();

  if (loading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" replace />;
  if (!isSuperadmin) return <Navigate to="/" replace />;

  return <>{children}</>;
}

/**
 * Gates a route on a staff-admin permission (see server/src/config/adminPermissions.ts).
 * Superadmins always pass. Without this a staff admin who types or bookmarks a
 * URL would mount the page and fire requests the API answers with 403.
 */
export function PermissionRoute({
  permission,
  children,
}: {
  permission: string;
  children: React.ReactNode;
}) {
  const { user, loading, can } = useAuth();

  if (loading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" replace />;
  if (!can(permission)) return <NoAccess />;

  return <>{children}</>;
}

function NoAccess() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/10">
        <ShieldAlert className="h-7 w-7 text-red-500" />
      </div>
      <h2 className="text-lg font-bold text-foreground">You don't have access to this page</h2>
      <p className="mt-2 max-w-sm text-sm text-muted">
        Your account doesn't include this permission. Ask a superadmin to grant it
        from Team Members.
      </p>
      <Link
        to="/"
        className="mt-6 rounded-xl border border-border-light px-4 py-2.5 text-sm font-semibold text-foreground no-underline transition-colors hover:bg-surface-muted"
      >
        Back to dashboard
      </Link>
    </div>
  );
}
