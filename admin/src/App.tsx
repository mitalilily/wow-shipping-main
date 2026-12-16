import InternationalTrackingPage from "@/features/international/InternationalTrackingPage";
import InternationalBookingPage from "@/features/international/InternationalBookingPage";
import InternationalBulkUpload from "@/features/international/InternationalBulkUpload";
import InternationalOrdersPage from "@/features/international/InternationalOrdersPage";
import InternationalPricingPage from "@/features/international-pricing";
import { Routes, Route, Navigate } from "react-router-dom";
import AdminLayout from "@/components/layout/AdminLayout";
import {
  ProtectedRoute,
  SuperadminRoute,
  PermissionRoute,
} from "@/components/auth/ProtectedRoute";
import LoginPage from "@/features/auth/LoginPage";
import DashboardPage from "@/features/dashboard";
import ComingSoon from "@/components/common/ComingSoon";
import OrdersPage from "@/features/orders";
import OrderDetailPage from "@/features/orders/components/OrderDetailPage";
import ServiceProvidersPage from "@/features/service-providers";
import CouriersPage from "@/features/couriers";
import CourierBrandsPage from "@/features/courier-brands";
import UsersPage from "@/features/users";
import UserDetailPage from "@/features/users/components/UserDetailPage";
import ServiceabilityPage from "@/features/serviceability";
import B2cPricingPage from "@/features/b2c-pricing";
import B2bPricingPage from "@/features/b2b-pricing";
import PlansPage from "@/features/plans";
import WalletsPage from "@/features/wallets";
import NdrPage from "@/features/ndr";
import RtoPage from "@/features/rto";
import CodRemittancePage from "@/features/cod-remittance";
import BillingInvoicesPage from "@/features/billing-invoices";
import RateCalculatorPage from "@/features/rate-calculator";
import OrderTrackingPage from "@/features/order-tracking";
import ReportsPage from "@/features/reports";
import { BlogsListPage, BlogEditorPage } from "@/features/blogs";
import SupportTicketsPage from "@/features/support-tickets";
import SupportTicketDetailPage from "@/features/support-tickets/components/SupportTicketDetailPage";
import NotificationSettingsPage from "@/features/notification-settings";
import NotificationsInboxPage from "@/features/notifications";
import AccountSettingsPage from "@/features/account";
import AdminStaffPage from "@/features/admin-staff";
import AdminStaffCreatePage from "@/features/admin-staff/CreatePage";
import AdminStaffDetailPage from "@/features/admin-staff/DetailPage";
import ActivityLogPage from "@/features/activity-log";
import WeightDiscrepanciesPage from "@/features/weight-management/DiscrepanciesPage";
import WeightFreezesPage from "@/features/weight-management/FreezesPage";
import CreditBillingPage from "@/features/credit-billing";
import WebhookDeliveriesPage from "@/features/webhooks";
import OperationsPage from "@/features/operations";
import OperationalSettingsPage from "@/features/operations/SettingsPage";
import OrderWorkflowPage from "@/features/operations/OrderWorkflowPage";
import SingleBookingPage from "@/features/operations/SingleBookingPage";
import RolesPage from "@/features/admin-staff/RolesPage";

import InternationalManagementPage from "@/features/international";
export default function App() {
  return (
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
        <Route path="international/bookings/create" element={<SuperadminRoute><InternationalBookingPage /></SuperadminRoute>} />
        <Route path="international/bookings/:id" element={<SuperadminRoute><InternationalBookingPage /></SuperadminRoute>} />
        <Route path="orders/international" element={<SuperadminRoute><InternationalOrdersPage /></SuperadminRoute>} />
        <Route path="international/bulk-upload" element={<SuperadminRoute><InternationalBulkUpload admin /></SuperadminRoute>} />
        <Route
          path="orders/create"
          element={
            <PermissionRoute permission="order.update_status">
              <SingleBookingPage />
            </PermissionRoute>
          }
        />
        <Route
          path="orders/bulk-create"
          element={
            <PermissionRoute permission="order.update_status">
              <OrderWorkflowPage />
            </PermissionRoute>
          }
        />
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
          path="pricing/b2c"
          element={
            <SuperadminRoute>
              <B2cPricingPage />
            </SuperadminRoute>
          }
        />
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
              <B2bPricingPage />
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
        <Route path="international/tracking" element={<SuperadminRoute><InternationalTrackingPage /></SuperadminRoute>} />
        <Route path="order-tracking" element={<OrderTrackingPage />} />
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
  );
}
