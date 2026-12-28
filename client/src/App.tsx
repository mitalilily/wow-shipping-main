import { Routes, Route, Navigate } from "react-router-dom";
import { AppLayout } from "./components/common";
import { ProtectedRoute } from "./components/auth/ProtectedRoute";
import { OnboardingRoute } from "./components/auth/OnboardingRoute";
import { DashboardLayout } from "./components/dashboard/DashboardLayout";
import { PlatformPage } from "./pages/landing/PlatformPage";
import { SalesChannelsPage } from "./pages/landing/SalesChannelsPage";
import { CourierPartnersPage } from "./pages/landing/CourierPartnersPage";
import { RateCalculatorPage } from "./pages/landing/RateCalculatorPage";
import { WeightEstimatorPage } from "./pages/landing/WeightEstimatorPage";
import { TrackShipmentPage } from "./pages/landing/TrackShipmentPage";
import { ConnectStoreGuidePage } from "./pages/landing/ConnectStoreGuidePage";
import { BlogsPage } from "./pages/landing/BlogsPage";
import { BlogDetailPage } from "./pages/landing/BlogDetailPage";
import { ContentPage } from "./pages/landing/ContentPage";
import { AboutPage } from "./pages/landing/AboutPage";
import { CareersPage } from "./pages/landing/CareersPage";
import { ContactPage } from "./pages/landing/ContactPage";
import { PartnersPage } from "./pages/landing/PartnersPage";
import { PrivacyPage } from "./pages/landing/PrivacyPage";
import { SignUpPage } from "./pages/SignUpPage";
import { AdminViewPage } from "./pages/AdminViewPage";
import { SellerHomePage } from "./pages/SellerHomePage";
import { DashboardPage } from "./pages/DashboardPage";
import { OnboardingPage } from "./pages/OnboardingPage";
import { CreateOrderPage } from "./pages/CreateOrderPage";
import { ShipDraftsPage } from "./pages/ShipDraftsPage";
import { OrdersPage } from "./pages/OrdersPage";
import BulkB2CPage from "./pages/BulkUpload/BulkB2CPage";
import BulkB2BPage from "./pages/BulkUpload/BulkB2BPage";
import { OrderDetailPage } from "./pages/OrderDetailPage";
import { SettingsPage } from "./pages/settings/SettingsPage";
import PickupAddressesPage from "./pages/settings/pickup-addresses";
import LabelConfigurationPage from "./pages/settings/label-configuration";
import KycPage from "./pages/settings/kyc";
import CompanyProfilePage from "./pages/settings/company-profile";
import BankDetailsPage from "./pages/settings/bank-details";
import BillingPreferencesPage from "./pages/settings/billing-preferences";
import UserManagementPage from "./pages/settings/user-management";
import IntegrationsPage from "./pages/settings/integrations";
import ChangePasswordPage from "./pages/settings/change-password";
import { WalletPage } from "./pages/WalletPage";
import { NdrPage } from "./pages/NdrPage";
import { RtoPage } from "./pages/RtoPage";
import { CodRemittancePage } from "./pages/CodRemittancePage";
import { RateCardPage } from "./pages/tools/RateCardPage";
import { RateCalculatorPage as SellerRateCalculatorPage } from "./pages/tools/RateCalculatorPage";
import { OrderTrackingPage } from "./pages/tools/OrderTrackingPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import NotificationPreferencesPage from "./pages/settings/notifications";
import { SupportListPage } from "./pages/support/SupportListPage";
import { SupportDetailPage } from "./pages/support/SupportDetailPage";
import WeightDiscrepanciesPage from "./pages/WeightDiscrepanciesPage";
import WeightFreezesPage from "./pages/WeightFreezesPage";
import WebhooksPage from "./pages/settings/webhooks";
import CourierPriorityPage from "./pages/settings/courier-priority";
import { ApiDocsPage } from "./pages/ApiDocsPage";
import { InternationalOrderPage } from "./pages/international/InternationalOrderPage";
import { InternationalOrdersPage } from "./pages/international/InternationalOrdersPage";
import { InternationalSettingsPage } from "./pages/international/InternationalSettingsPage";
import {
  InternationalRateCalculatorPage,
  InternationalTrackingPage,
} from "./pages/international/InternationalToolsPage";
import { OperationsToolsPage } from "./pages/tools/OperationsToolsPage";
import RecipientsPage from "./pages/settings/RecipientsPage";
import PackageDefaultsPage from "./pages/settings/PackageDefaultsPage";
function App() {
  return (
    <Routes>
      {/* Auth */}
      <Route path="/demo" element={<Navigate to="/signup" replace />} />
      <Route path="/signup" element={<SignUpPage />} />
      <Route path="/admin-view" element={<AdminViewPage />} />
      <Route path="/developers/api" element={<ApiDocsPage />} />
      <Route path="/api/docs" element={<Navigate to="/developers/api" replace />} />
      <Route
        path="/onboarding"
        element={
          <OnboardingRoute>
            <OnboardingPage />
          </OnboardingRoute>
        }
      />

      {/* Open the seller app directly; the former landing page was removed. */}
      <Route path="/" element={<Navigate to="/home" replace />} />

      {/* Public resources and company pages */}
      <Route path="/" element={<AppLayout />}>
        <Route path="platform" element={<PlatformPage />} />
        <Route
          path="integrations/sales-channels"
          element={<SalesChannelsPage />}
        />
        <Route
          path="integrations/courier-partners"
          element={<CourierPartnersPage />}
        />
        <Route
          path="resources/rate-calculator"
          element={<RateCalculatorPage />}
        />
        <Route
          path="resources/weight-estimator"
          element={<WeightEstimatorPage />}
        />
        <Route path="track" element={<TrackShipmentPage />} />
        {/* Public on purpose — sellers read it with their store admin open, and
            support pastes the link into tickets. */}
        <Route
          path="guides/connect-store"
          element={<ConnectStoreGuidePage />}
        />
        <Route path="blogs" element={<BlogsPage />} />
        <Route path="blogs/:slug" element={<BlogDetailPage />} />
        {/* Company + Legal footer pages */}
        <Route path="about" element={<AboutPage />} />
        <Route path="careers" element={<CareersPage />} />
        <Route path="contact" element={<ContactPage />} />
        <Route path="partners" element={<PartnersPage />} />
        <Route path="privacy" element={<PrivacyPage />} />
        {/* Legal pages still on placeholder copy until client provides final content */}
        <Route path="terms" element={<ContentPage slug="terms" />} />
        <Route path="refund" element={<ContentPage slug="refund" />} />
        <Route path="cookies" element={<ContentPage slug="cookies" />} />
      </Route>

      {/* Protected app — no /dashboard prefix */}
      <Route
        element={
          <ProtectedRoute>
            <DashboardLayout />
          </ProtectedRoute>
        }
      >
        <Route path="/home" element={<SellerHomePage />} />
        <Route path="/settings/recipients" element={<RecipientsPage />} />
        <Route path="/settings/weight-dimensions" element={<PackageDefaultsPage />} />
        <Route path="/analytics" element={<DashboardPage />} />
        {/*
          All four are the same component, so without a `key` React keeps one
          instance alive across them — the b2c page would open holding the b2b
          page's filters, pagination and row selection while the URL carried
          none of it. Keyed, each is its own page and starts from its own URL.
        */}
        <Route path="/orders" element={<OrdersPage key="all" />} />
        <Route
          path="/orders/draft"
          element={<OrdersPage key="draft" type="draft" />}
        />
        <Route
          path="/orders/b2b"
          element={<OrdersPage key="b2b" type="b2b" />}
        />
        <Route
          path="/orders/b2c"
          element={<OrdersPage key="b2c" type="b2c" />}
        />
        <Route
          path="/international/orders"
          element={<InternationalOrdersPage />}
        />
        <Route path="/international/orders/bulk-upload" element={<Navigate to="/international/orders?upload=1" replace />} />
        <Route
          path="/international/orders/create"
          element={<InternationalOrderPage />}
        />
        <Route
          path="/international/orders/:id"
          element={<InternationalOrderPage />}
        />
        <Route
          path="/settings/international/:section"
          element={<InternationalSettingsPage />}
        />
        <Route path="/settings/international/kyc" element={<Navigate to="/settings/kyc?type=international" replace />} />
        <Route
          path="/settings/international"
          element={<Navigate to="/settings/international/kyc" replace />}
        />
        <Route
          path="/tools/international-rate-calculator"
          element={<InternationalRateCalculatorPage />}
        />
        <Route
          path="/tools/international-tracking"
          element={<InternationalTrackingPage />}
        />
        <Route path="/orders/create" element={<CreateOrderPage />} />
        <Route
          path="/orders/:id/edit"
          element={<Navigate to="/orders" replace />}
        />
        <Route path="/orders/ship-drafts" element={<ShipDraftsPage />} />
        <Route path="/orders/b2c/bulk-upload" element={<BulkB2CPage />} />
        <Route path="/orders/b2b/bulk-upload" element={<BulkB2BPage />} />
        <Route
          path="/orders/bulk-upload"
          element={<Navigate to="/orders/b2c/bulk-upload" replace />}
        />
        <Route path="/orders/:id" element={<OrderDetailPage />} />
        <Route path="/operations" element={<ComingSoon title="Operations" />} />
        <Route path="/operations/ndr" element={<NdrPage />} />
        <Route path="/operations/rto" element={<RtoPage />} />
        <Route path="/wallet" element={<WalletPage />} />
        <Route path="/cod-remittance" element={<CodRemittancePage />} />
        <Route
          path="/weight-management"
          element={<Navigate to="/weight-discrepancies" replace />}
        />
        <Route
          path="/weight-discrepancies"
          element={<WeightDiscrepanciesPage />}
        />
        <Route path="/weight-freezes" element={<WeightFreezesPage />} />
        <Route path="/billings" element={<Navigate to="/home" replace />} />
        <Route
          path="/reconciliation"
          element={<ComingSoon title="Reconciliation" />}
        />
        <Route
          path="/tools"
          element={<Navigate to="/tools/rate-card" replace />}
        />
        <Route path="/tools/rate-card" element={<RateCardPage />} />
        <Route
          path="/tools/rate-calculator"
          element={<SellerRateCalculatorPage />}
        />
        <Route path="/tools/order-tracking" element={<OrderTrackingPage />} />
        <Route path="/reports" element={<Navigate to="/home" replace />} />
        <Route
          path="/tools/pincode-zone-mapping"
          element={<Navigate to="/home" replace />}
        />
        <Route
          path="/tools/bulk-action"
          element={<Navigate to="/home" replace />}
        />
        <Route path="/tools/activity-logs" element={<OperationsToolsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route
          path="/settings/:section"
          element={<Navigate to="/settings" replace />}
        />
        {/* Channels — the canonical home for store connections. The two
            /settings/* paths below stay live: old links, the Shopify OAuth
            return trip and the app-launch URL all still point at them. */}
        <Route path="/channels" element={<IntegrationsPage />} />
        <Route
          path="/settings/pickup-addresses"
          element={<PickupAddressesPage />}
        />
        <Route
          path="/settings/label-configuration"
          element={<LabelConfigurationPage />}
        />
        <Route path="/settings/kyc" element={<KycPage />} />
        <Route
          path="/settings/company-profile"
          element={<CompanyProfilePage />}
        />
        <Route path="/settings/bank-details" element={<BankDetailsPage />} />
        <Route
          path="/settings/billing-preferences"
          element={<BillingPreferencesPage />}
        />
        <Route
          path="/settings/change-password"
          element={<ChangePasswordPage />}
        />
        <Route
          path="/settings/user-management"
          element={<UserManagementPage />}
        />
        <Route
          path="/settings/invoice-preferences"
          element={<ComingSoon title="Invoice Preferences" />}
        />
        <Route path="/settings/integrations" element={<IntegrationsPage />} />
        <Route path="/settings/webhooks" element={<WebhooksPage />} />
        {/* Legacy label for the same thing — keep the old link working. */}
        <Route
          path="/settings/manage-channels"
          element={<IntegrationsPage />}
        />
        <Route
          path="/settings/courier-priority"
          element={<CourierPriorityPage />}
        />
        <Route path="/settings/courier-selection" element={<Navigate to="/tools/rate-card" replace />} />
        <Route
          path="/settings/api-integration"
          element={<Navigate to="/developers/api" replace />}
        />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route
          path="/settings/notifications"
          element={<NotificationPreferencesPage />}
        />
        <Route path="/support" element={<SupportListPage />} />
        <Route path="/support/:id" element={<SupportDetailPage />} />
      </Route>
    </Routes>
  );
}

function ComingSoon({ title }: { title: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <h2 className="text-xl font-bold text-foreground mb-2">{title}</h2>
      <p className="text-sm text-muted">This page is coming soon.</p>
    </div>
  );
}

export default App;
