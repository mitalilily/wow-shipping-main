import { lazy, Suspense } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { AppLayout } from "./components/common";
import { ProtectedRoute } from "./components/auth/ProtectedRoute";
import { OnboardingRoute } from "./components/auth/OnboardingRoute";
import { DashboardLayout } from "./components/dashboard/DashboardLayout";
const PlatformPage = lazy(() => import("./pages/landing/PlatformPage").then(module => ({ default: module.PlatformPage })));
const SalesChannelsPage = lazy(() => import("./pages/landing/SalesChannelsPage").then(module => ({ default: module.SalesChannelsPage })));
const CourierPartnersPage = lazy(() => import("./pages/landing/CourierPartnersPage").then(module => ({ default: module.CourierPartnersPage })));
const RateCalculatorPage = lazy(() => import("./pages/landing/RateCalculatorPage").then(module => ({ default: module.RateCalculatorPage })));
const WeightEstimatorPage = lazy(() => import("./pages/landing/WeightEstimatorPage").then(module => ({ default: module.WeightEstimatorPage })));
const TrackShipmentPage = lazy(() => import("./pages/landing/TrackShipmentPage").then(module => ({ default: module.TrackShipmentPage })));
const ConnectStoreGuidePage = lazy(() => import("./pages/landing/ConnectStoreGuidePage").then(module => ({ default: module.ConnectStoreGuidePage })));
const BlogsPage = lazy(() => import("./pages/landing/BlogsPage").then(module => ({ default: module.BlogsPage })));
const BlogDetailPage = lazy(() => import("./pages/landing/BlogDetailPage").then(module => ({ default: module.BlogDetailPage })));
const ContentPage = lazy(() => import("./pages/landing/ContentPage").then(module => ({ default: module.ContentPage })));
const AboutPage = lazy(() => import("./pages/landing/AboutPage").then(module => ({ default: module.AboutPage })));
const CareersPage = lazy(() => import("./pages/landing/CareersPage").then(module => ({ default: module.CareersPage })));
const ContactPage = lazy(() => import("./pages/landing/ContactPage").then(module => ({ default: module.ContactPage })));
const PartnersPage = lazy(() => import("./pages/landing/PartnersPage").then(module => ({ default: module.PartnersPage })));
const PrivacyPage = lazy(() => import("./pages/landing/PrivacyPage").then(module => ({ default: module.PrivacyPage })));
const SignUpPage = lazy(() => import("./pages/SignUpPage").then(module => ({ default: module.SignUpPage })));
const AdminViewPage = lazy(() => import("./pages/AdminViewPage").then(module => ({ default: module.AdminViewPage })));
const SellerHomePage = lazy(() => import("./pages/SellerHomePage").then(module => ({ default: module.SellerHomePage })));
const DashboardPage = lazy(() => import("./pages/DashboardPage").then(module => ({ default: module.DashboardPage })));
const OnboardingPage = lazy(() => import("./pages/OnboardingPage").then(module => ({ default: module.OnboardingPage })));
const CreateOrderPage = lazy(() => import("./pages/CreateOrderPage").then(module => ({ default: module.CreateOrderPage })));
const ShipDraftsPage = lazy(() => import("./pages/ShipDraftsPage").then(module => ({ default: module.ShipDraftsPage })));
const OrdersPage = lazy(() => import("./pages/OrdersPage").then(module => ({ default: module.OrdersPage })));
const BulkB2CPage = lazy(() => import("./pages/BulkUpload/BulkB2CPage"));
const BulkB2BPage = lazy(() => import("./pages/BulkUpload/BulkB2BPage"));
const OrderDetailPage = lazy(() => import("./pages/OrderDetailPage").then(module => ({ default: module.OrderDetailPage })));
const SettingsPage = lazy(() => import("./pages/settings/SettingsPage").then(module => ({ default: module.SettingsPage })));
const PickupAddressesPage = lazy(() => import("./pages/settings/pickup-addresses"));
const LabelConfigurationPage = lazy(() => import("./pages/settings/label-configuration"));
const KycPage = lazy(() => import("./pages/settings/kyc"));
const CompanyProfilePage = lazy(() => import("./pages/settings/company-profile"));
const BankDetailsPage = lazy(() => import("./pages/settings/bank-details"));
const BillingPreferencesPage = lazy(() => import("./pages/settings/billing-preferences"));
const UserManagementPage = lazy(() => import("./pages/settings/user-management"));
const IntegrationsPage = lazy(() => import("./pages/settings/integrations"));
const ChangePasswordPage = lazy(() => import("./pages/settings/change-password"));
const WalletPage = lazy(() => import("./pages/WalletPage").then(module => ({ default: module.WalletPage })));
const NdrPage = lazy(() => import("./pages/NdrPage").then(module => ({ default: module.NdrPage })));
const RtoPage = lazy(() => import("./pages/RtoPage").then(module => ({ default: module.RtoPage })));
const CodRemittancePage = lazy(() => import("./pages/CodRemittancePage").then(module => ({ default: module.CodRemittancePage })));
const RateCardPage = lazy(() => import("./pages/tools/RateCardPage").then(module => ({ default: module.RateCardPage })));
const SellerRateCalculatorPage = lazy(() => import("./pages/tools/RateCalculatorPage").then(module => ({ default: module.RateCalculatorPage })));
const OrderTrackingPage = lazy(() => import("./pages/tools/OrderTrackingPage").then(module => ({ default: module.OrderTrackingPage })));
const NotificationsPage = lazy(() => import("./pages/NotificationsPage").then(module => ({ default: module.NotificationsPage })));
const NotificationPreferencesPage = lazy(() => import("./pages/settings/notifications"));
const SupportListPage = lazy(() => import("./pages/support/SupportListPage").then(module => ({ default: module.SupportListPage })));
const SupportDetailPage = lazy(() => import("./pages/support/SupportDetailPage").then(module => ({ default: module.SupportDetailPage })));
const WeightDiscrepanciesPage = lazy(() => import("./pages/WeightDiscrepanciesPage"));
const WeightFreezesPage = lazy(() => import("./pages/WeightFreezesPage"));
const WebhooksPage = lazy(() => import("./pages/settings/webhooks"));
const CourierPriorityPage = lazy(() => import("./pages/settings/courier-priority"));
const ApiDocsPage = lazy(() => import("./pages/ApiDocsPage").then(module => ({ default: module.ApiDocsPage })));
const InternationalOrderPage = lazy(() => import("./pages/international/InternationalOrderPage").then(module => ({ default: module.InternationalOrderPage })));
const InternationalOrdersPage = lazy(() => import("./pages/international/InternationalOrdersPage").then(module => ({ default: module.InternationalOrdersPage })));
const InternationalSettingsPage = lazy(() => import("./pages/international/InternationalSettingsPage").then(module => ({ default: module.InternationalSettingsPage })));
const InternationalRateCalculatorPage = lazy(() => import("./pages/international/InternationalToolsPage").then(module => ({ default: module.InternationalRateCalculatorPage })));
const InternationalTrackingPage = lazy(() => import("./pages/international/InternationalToolsPage").then(module => ({ default: module.InternationalTrackingPage })));
const OperationsToolsPage = lazy(() => import("./pages/tools/OperationsToolsPage").then(module => ({ default: module.OperationsToolsPage })));
const RecipientsPage = lazy(() => import("./pages/settings/RecipientsPage"));
const PackageDefaultsPage = lazy(() => import("./pages/settings/PackageDefaultsPage"));

function App() {
  return (
    <Suspense fallback={<div role="status" className="p-6 text-sm">Loading page...</div>}>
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
    </Suspense>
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
