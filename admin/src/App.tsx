import { lazy, Suspense } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import AdminLayout from "@/components/layout/AdminLayout";
import {
  ProtectedRoute,
  SuperadminRoute,
  PermissionRoute,
} from "@/components/auth/ProtectedRoute";
import ComingSoon from "@/components/common/ComingSoon";
const BookingWorkspace = lazy(() => import("@/features/orders/BookingWorkspace").then(module => ({ default: module.BookingWorkspace })));
const LegacyBookingRedirect = lazy(() => import("@/features/orders/BookingWorkspace").then(module => ({ default: module.LegacyBookingRedirect })));
const LegacyOrderTool = lazy(() => import("@/features/orders/BookingWorkspace").then(module => ({ default: module.LegacyOrderTool })));
const InternationalTrackingRedirect = lazy(() => import("@/features/order-tracking/TrackingWorkspace").then(module => ({ default: module.InternationalTrackingRedirect })));
const TrackingWorkspace = lazy(() => import("@/features/order-tracking/TrackingWorkspace").then(module => ({ default: module.TrackingWorkspace })));
const InternationalOrdersPage = lazy(() => import("@/features/international/InternationalOrdersPage"));
const InternationalPricingPage = lazy(() => import("@/features/international-pricing"));
const LoginPage = lazy(() => import("@/features/auth/LoginPage"));
const DashboardPage = lazy(() => import("@/features/dashboard"));
const OrdersPage = lazy(() => import("@/features/orders"));
const OrderDetailPage = lazy(() => import("@/features/orders/components/OrderDetailPage"));
const ServiceProvidersPage = lazy(() => import("@/features/service-providers"));
const CouriersPage = lazy(() => import("@/features/couriers"));
const CourierBrandsPage = lazy(() => import("@/features/courier-brands"));
const UsersPage = lazy(() => import("@/features/users"));
const UserDetailPage = lazy(() => import("@/features/users/components/UserDetailPage"));
const ServiceabilityPage = lazy(() => import("@/features/serviceability"));
const DomesticPricingPage = lazy(() => import("@/features/domestic-pricing"));
const PlansPage = lazy(() => import("@/features/plans"));
const WalletsPage = lazy(() => import("@/features/wallets"));
const NdrPage = lazy(() => import("@/features/ndr"));
const RtoPage = lazy(() => import("@/features/rto"));
const CodRemittancePage = lazy(() => import("@/features/cod-remittance"));
const BillingInvoicesPage = lazy(() => import("@/features/billing-invoices"));
const RateCalculatorPage = lazy(() => import("@/features/rate-calculator"));
const ReportsPage = lazy(() => import("@/features/reports"));
const BlogsListPage = lazy(() => import("@/features/blogs").then(module => ({ default: module.BlogsListPage })));
const BlogEditorPage = lazy(() => import("@/features/blogs").then(module => ({ default: module.BlogEditorPage })));
const SupportTicketsPage = lazy(() => import("@/features/support-tickets"));
const SupportTicketDetailPage = lazy(() => import("@/features/support-tickets/components/SupportTicketDetailPage"));
const NotificationSettingsPage = lazy(() => import("@/features/notification-settings"));
const NotificationsInboxPage = lazy(() => import("@/features/notifications"));
const AccountSettingsPage = lazy(() => import("@/features/account"));
const AdminStaffPage = lazy(() => import("@/features/admin-staff"));
const AdminStaffCreatePage = lazy(() => import("@/features/admin-staff/CreatePage"));
const AdminStaffDetailPage = lazy(() => import("@/features/admin-staff/DetailPage"));
const ActivityLogPage = lazy(() => import("@/features/activity-log"));
const WeightDiscrepanciesPage = lazy(() => import("@/features/weight-management/DiscrepanciesPage"));
const WeightFreezesPage = lazy(() => import("@/features/weight-management/FreezesPage"));
const CreditBillingPage = lazy(() => import("@/features/credit-billing"));
const WebhookDeliveriesPage = lazy(() => import("@/features/webhooks"));
const OperationsPage = lazy(() => import("@/features/operations"));
const OperationalSettingsPage = lazy(() => import("@/features/operations/SettingsPage"));
const RolesPage = lazy(() => import("@/features/admin-staff/RolesPage"));
const InternationalManagementPage = lazy(() => import("@/features/international"));

export default function App() {
  return (
    <Suspense fallback={<div role="status" className="p-6 text-sm">Loading page...</div>}>
      <Routes>
      {/* Auth */}
      <Route path="/demo" element={<Navigate to="/login" replace />} />
      <Route path="/login" element={<LoginPage />} />

      {/* Protected admin routes */}
      <Route
        element={
          <ProtectedRoute>
            <AdminLayout />
          </ProtectedRoute>
        }
      >
        {/* Dashboard */}
        <Route index element={<DashboardPage />} />
        <Route
          path="recipients"
          element={<OperationsPage key="recipients" resource="recipients" />}
        />
        <Route
          path="operational-settings"
          element={
            <SuperadminRoute>
              <OperationalSettingsPage />
            </SuperadminRoute>
          }
        />
        <Route
          path="warehouses"
          element={<OperationsPage key="warehouses" resource="warehouses" />}
        />
        <Route
          path="pickup-requests"
          element={<OperationsPage key="pickups" resource="pickups" />}
        />
        <Route
          path="contact-enquiries"
          element={
            <SuperadminRoute>
              <OperationsPage key="enquiries" resource="enquiries" />
            </SuperadminRoute>
          }
        />
        <Route
          path="recharge-requests"
          element={
            <PermissionRoute permission="wallet.view">
              <OperationsPage key="recharges" resource="recharges" />
            </PermissionRoute>
          }
        />

        {/* Orders & Reports */}
        <Route path="orders" element={<OrdersPage />} />
        <Route path="international/bookings" element={<Navigate to="/orders/international" replace />} />
        <Route path="international/bookings/create" element={<LegacyBookingRedirect />} />
        <Route path="international/bookings/:id" element={<LegacyBookingRedirect />} />
        <Route path="orders/international" element={<SuperadminRoute><InternationalOrdersPage /></SuperadminRoute>} />
        <Route path="international/bulk-upload" element={<LegacyOrderTool international panel="upload" />} />
        <Route path="orders/create" element={<BookingWorkspace />} />
        <Route path="orders/bulk-create" element={<LegacyOrderTool panel="upload" />} />
        <Route path="orders/:id" element={<OrderDetailPage />} />
        <Route
          path="reports"
          element={
            <PermissionRoute permission="report.preview">
              <ReportsPage />
            </PermissionRoute>
          }
        />

        {/* Operations */}
        <Route path="ops/ndr" element={<NdrPage />} />
        <Route path="ops/rto" element={<RtoPage />} />

        {/* Management */}
        <Route path="users-management" element={<UsersPage />} />
        <Route path="users-management/:id" element={<UserDetailPage />} />
        <Route
          path="plans"
          element={
            <SuperadminRoute>
              <PlansPage />
            </SuperadminRoute>
          }
        />

        {/* Team members (staff admins & their permissions) — superadmin only */}
        <Route
          path="team-members"
          element={
            <SuperadminRoute>
              <AdminStaffPage />
            </SuperadminRoute>
          }
        />
        <Route
          path="staff-roles"
          element={
            <SuperadminRoute>
              <RolesPage />
            </SuperadminRoute>
          }
        />
        <Route
          path="team-members/new"
          element={
            <SuperadminRoute>
              <AdminStaffCreatePage />
            </SuperadminRoute>
          }
        />
        <Route
          path="team-members/:id"
          element={
            <SuperadminRoute>
              <AdminStaffDetailPage />
            </SuperadminRoute>
          }
        />

        {/* Insights */}
        <Route
          path="activity-log"
          element={
            <SuperadminRoute>
              <ActivityLogPage />
            </SuperadminRoute>
          }
        />
        <Route
          path="webhooks"
          element={
            <SuperadminRoute>
              <WebhookDeliveriesPage />
            </SuperadminRoute>
          }
        />

        {/* Shipping Management — superadmin only */}
        <Route
          path="international"
          element={
            <SuperadminRoute>
              <InternationalManagementPage />
            </SuperadminRoute>
          }
        />
        <Route path="settings/kyc" element={<Navigate to="/users-management" replace />} />
        <Route
          path="couriers"
          element={
            <SuperadminRoute>
              <CouriersPage />
            </SuperadminRoute>
          }
        />
        <Route
          path="courier-brands"
          element={
            <SuperadminRoute>
              <CourierBrandsPage />
            </SuperadminRoute>
          }
        />
        <Route
          path="service-providers"
          element={
            <SuperadminRoute>
              <ServiceProvidersPage />
            </SuperadminRoute>
          }
        />
        <Route
          path="serviceability"
          element={
            <SuperadminRoute>
              <ServiceabilityPage />
            </SuperadminRoute>
          }
        />
        <Route
          path="pricing/domestic"
          element={
            <SuperadminRoute>
              <DomesticPricingPage />
            </SuperadminRoute>
          }
        />
        <Route path="pricing/b2c" element={<Navigate to="/pricing/domestic" replace />} />
        <Route
          path="pricing/international"
          element={
            <SuperadminRoute>
              <InternationalPricingPage />
            </SuperadminRoute>
          }
        />
        <Route
          path="pricing/b2b"
          element={
            <SuperadminRoute>
              <Navigate to="/pricing/domestic" replace />
            </SuperadminRoute>
          }
        />

        {/* Billing — each gated on the same permission the API enforces */}
        <Route
          path="billing-invoices"
          element={
            <PermissionRoute permission="invoice.view">
              <BillingInvoicesPage />
            </PermissionRoute>
          }
        />
        <Route
          path="cod-remittance"
          element={
            <PermissionRoute permission="codremittance.view">
              <CodRemittancePage />
            </PermissionRoute>
          }
        />
        <Route
          path="credit-billing"
          element={
            <PermissionRoute permission="codremittance.view">
              <CreditBillingPage />
            </PermissionRoute>
          }
        />
        <Route
          path="wallet"
          element={
            <PermissionRoute permission="wallet.view">
              <WalletsPage />
            </PermissionRoute>
          }
        />

        {/* Reconciliation */}
        <Route
          path="weight-management"
          element={<Navigate to="/weight-discrepancies" replace />}
        />
        <Route
          path="weight-discrepancies"
          element={
            <PermissionRoute permission="weight.view">
              <WeightDiscrepanciesPage />
            </PermissionRoute>
          }
        />
        <Route
          path="weight-freezes"
          element={
            <PermissionRoute permission="weight.view">
              <WeightFreezesPage />
            </PermissionRoute>
          }
        />

        {/* Tools */}
        <Route path="rate-calculator" element={<RateCalculatorPage />} />
        <Route path="international/tracking" element={<InternationalTrackingRedirect />} />
        <Route path="order-tracking" element={<TrackingWorkspace />} />
        <Route
          path="api-integration"
          element={<ComingSoon title="API Integration" />}
        />

        {/* Blogs — superadmin only */}
        <Route
          path="blogs"
          element={
            <SuperadminRoute>
              <BlogsListPage />
            </SuperadminRoute>
          }
        />
        <Route
          path="create-blog"
          element={
            <SuperadminRoute>
              <BlogEditorPage />
            </SuperadminRoute>
          }
        />
        <Route
          path="blogs/:id/edit"
          element={
            <SuperadminRoute>
              <BlogEditorPage />
            </SuperadminRoute>
          }
        />

        {/* Support */}
        <Route path="support-tickets" element={<SupportTicketsPage />} />
        <Route
          path="support-tickets/:id"
          element={<SupportTicketDetailPage />}
        />
        <Route path="support" element={<SupportTicketsPage />} />

        {/* Settings — available to every admin */}
        <Route path="account" element={<AccountSettingsPage />} />
        <Route path="notifications" element={<NotificationsInboxPage />} />
        <Route
          path="notifications/settings"
          element={<NotificationSettingsPage />}
        />
      </Route>
      </Routes>
    </Suspense>
  );
}
