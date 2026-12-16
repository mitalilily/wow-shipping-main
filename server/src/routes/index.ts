import { requireSuperadminAuth } from "../middleware/auth.js";
import { db as workspaceDb } from "../config/db.js";
import { users as workspaceUsers } from "../db/schema.js";
import { eq as workspaceEq } from "drizzle-orm";
import { internationalAudit as workspaceAudit } from "../services/international.js";
import { AppError as WorkspaceError } from "../utils/AppError.js";
import {
  adminGlobalPostcodesRouter,
  sellerGlobalPostcodesRouter,
} from "./globalPostcodes.js";
import { m5cSellerRouter } from "./m5cSeller.js";
import { skynetSellerRouter, skynetDocumentRouter } from "./skynetSeller.js";
import { shipmozoAdminRouter, shipmozoSellerRouter } from "./shipmozo.js";
import { shipmozoInternationalRouter } from "./shipmozoInternational.js";
import { skynetAdminRouter } from "./skynet.js";
import { m5cAdminRouter } from "./m5c.js";
import { Router } from "express";
import ratesRouter from "./rates.js";
import authRouter from "./auth.js";
import serviceProvidersRouter, {
  publicServiceProvidersRouter,
} from "./serviceProviders.js";
import couriersRouter from "./couriers.js";
import usersRouter from "./users.js";
import locationsRouter from "./locations.js";
import b2cZonesRouter from "./b2cZones.js";
import b2cPricingRouter from "./b2cPricing.js";
import adminAuthRouter from "./adminAuth.js";
import adminOrdersRouter from "./adminOrders.js";
import plansRouter from "./plans.js";
import pickupAddressesRouter from "./pickupAddresses.js";
import ordersRouter from "./orders.js";
import webhooksRouter from "./webhooks.js";
import { adminWalletRouter, customerWalletRouter } from "./wallets.js";
import labelSettingsRouter from "./labelSettings.js";
import kycRouter from "./kyc.js";
import adminKycRouter from "./adminKyc.js";
import courierWebhooksRouter from "./courierWebhooks.js";
import {
  customerCodRemittanceRouter,
  adminCodRemittanceRouter,
} from "./codRemittance.js";
import { customerInvoiceRouter, adminInvoiceRouter } from "./billingInvoice.js";
import profileRouter from "./profile.js";
import {
  customerBankAccountRouter,
  adminBankAccountRouter,
} from "./bankAccounts.js";
import dashboardRouter from "./dashboard.js";
import adminDashboardRouter from "./adminDashboard.js";
import b2bAdminRouter from "./b2bAdmin.js";
import reportsRouter from "./reports.js";
import adminReportsRouter from "./adminReports.js";
import { publicBlogsRouter, adminBlogsRouter } from "./blogs.js";
import teamMembersRouter from "./teamMembers.js";
import notificationsRouter from "./notifications.js";
import { sellerSupportRouter, adminSupportRouter } from "./supportTickets.js";
import adminNotificationsRouter from "./adminNotifications.js";
import adminStaffRouter from "./adminStaff.js";
import adminAuditLogsRouter from "./adminAuditLogs.js";
import adminRolePresetsRouter from "./adminRolePresets.js";
import publicToolsRouter from "./publicTools.js";
import storeIntegrationsRouter, {
  publicStoreIntegrationRouter,
} from "./storeIntegrations.js";
import storeWebhooksRouter from "./storeWebhooks.js";
import {
  sellerWeightManagementRouter,
  adminWeightManagementRouter,
} from "./weightManagement.js";
import creditBillingRouter from "./creditBilling.js";
import adminWebhooksRouter from "./adminWebhooks.js";
import apiDocsRouter from "./apiDocs.js";
import sellerCouriersRouter from "./sellerCouriers.js";
import courierPrioritiesRouter from "./courierPriorities.js";

import { brand } from "../config/brand.js";
import adminPortalRouter from "./adminPortal.js";
import {
  adminOperationsRouter,
  sellerOperationsRouter,
  publicEnquiryRouter,
} from "./operations.js";
import {
  adminOperationalSettingsRouter,
  sellerPackageDefaultsRouter,
} from "./operationalSettings.js";
import {
  internationalRouter,
  adminInternationalRouter,
  demoInternationalAdminRouter,
} from "./international.js";
import demoRouter from "./demo.js";
import { demoEnabled } from "../services/internationalDemo.js";
import { demoWorkspaceRouter } from "./demoWorkspace.js";

const router = Router();
if (demoEnabled()) router.use(demoWorkspaceRouter);

router.get("/health", (_req, res) => {
  res.json({ ok: true, service: brand.apiServiceName });
});

// Courier webhook receivers (no auth — couriers POST directly)
router.use("/courier-webhooks", courierWebhooksRouter);

// Storefront webhook receivers (no auth — WooCommerce/Shopify POST directly,
// authenticity is proven by the HMAC signature).
router.use("/store-webhooks", storeWebhooksRouter);

// Shopify OAuth callback (no auth — the merchant's browser lands here).
// Must precede the authenticated router so /integrations/:id can't shadow it.
router.use("/integrations", publicStoreIntegrationRouter);

router.use("/rates", ratesRouter);
router.use("/auth", authRouter);
router.use("/docs", apiDocsRouter);

// Public marketing-site tools — rate calculator + AWB tracking (no auth, IP rate-limited)
router.use("/public", publicToolsRouter);
router.use("/public/contact-enquiries", publicEnquiryRouter);

// Public blogs (no auth — marketing site reads these)
router.use("/blogs", publicBlogsRouter);

// Public service-provider logos (no auth — browser <img> renders directly)
router.use("/service-providers", publicServiceProvidersRouter);

// Customer routes (authenticated)
router.use("/dashboard", dashboardRouter);
router.use("/pickup-addresses", pickupAddressesRouter);
router.use("/operations", sellerOperationsRouter);
router.use("/package-defaults", sellerPackageDefaultsRouter);
router.use("/couriers", sellerCouriersRouter);
router.use("/courier-priorities", courierPrioritiesRouter);
router.use("/orders", ordersRouter);
router.use("/international/m5c", m5cSellerRouter);
router.use("/shipmozo", shipmozoSellerRouter);
router.use("/international/shipmozo", shipmozoInternationalRouter);
router.use("/admin/service-providers/shipmozo", shipmozoAdminRouter);
router.use("/international/skynet", skynetDocumentRouter, skynetSellerRouter);
router.use("/international", internationalRouter);
if (demoEnabled()) {
  router.use("/demo", demoRouter);
  router.use("/demo/admin/international", demoInternationalAdminRouter);
}
// Admin actions reuse the seller's live booking, pricing and wallet handlers.
// No impersonation token leaves the server; the authenticated admin stays actor.
const internationalWorkspace = Router({ mergeParams: true });
internationalWorkspace.use(requireSuperadminAuth, (req, res, next) => { void (async () => {
 const id = req.params.sellerId;
 if (!/^[a-f0-9-]{36}$/i.test(id)) throw new WorkspaceError(400,"Select a seller");
 const seller = await workspaceDb.query.users.findFirst({where:workspaceEq(workspaceUsers.id,id)});
 if (!seller?.isActive || seller.role !== "user" || seller.parentUserId) throw new WorkspaceError(404,"Active seller not found");
 const path=req.path;
 const read = req.method === "GET" && /^\/(international\/(orders(?:\/|$)|tracking$|(?:shipmozo|skynet|m5c)\/orders\/|documents(?:\/|$)|settings\/kyc$|order-defaults$|carriers$)|pickup-addresses(?:\/|$)|shipmozo\/(countries$|states\/)|global-postcodes(?:\/|$))/.test(path);
 const write = ["POST","PUT","DELETE"].includes(req.method) && /^\/international\/(orders(?:\/|$)|calculator$|(?:shipmozo|skynet|m5c)\/orders\/)/.test(path);
 const shipmentUpload = req.method === "POST" && path === "/international/documents";
 if (!read&&!write&&!shipmentUpload) throw new WorkspaceError(403,"This action is outside the booking workspace");
 res.locals.internationalAdminSeller=id;
 if(req.method!=="GET") await workspaceAudit(req.actorId!,id,`admin-workspace-${req.method.toLowerCase()}`,path);
 })().then(()=>next()).catch(next);
});
internationalWorkspace.use("/international/shipmozo",shipmozoInternationalRouter);
internationalWorkspace.use("/international/skynet",skynetSellerRouter);
internationalWorkspace.use("/international/m5c",m5cSellerRouter);
internationalWorkspace.use("/international",internationalRouter);
internationalWorkspace.use("/pickup-addresses",pickupAddressesRouter);
internationalWorkspace.use("/shipmozo",shipmozoSellerRouter);
internationalWorkspace.use("/global-postcodes",sellerGlobalPostcodesRouter);
router.use("/admin/international/sellers/:sellerId/workspace",internationalWorkspace);
router.use("/admin/international", adminInternationalRouter);
router.use("/webhooks", webhooksRouter);
router.use("/wallet", customerWalletRouter);
router.use("/label-settings", labelSettingsRouter);
router.use("/kyc", kycRouter);
router.use("/profile", profileRouter);
router.use("/bank-accounts", customerBankAccountRouter);
router.use("/team-members", teamMembersRouter);
router.use("/notifications", notificationsRouter);
router.use("/support-tickets", sellerSupportRouter);
router.use("/integrations", storeIntegrationsRouter);
router.use("/weight-management", sellerWeightManagementRouter);

// Admin routes
router.use("/admin/auth", adminAuthRouter);
router.use("/admin/operations", adminOperationsRouter);
router.use("/admin/operational-settings", adminOperationalSettingsRouter);
router.use("/admin/dashboard", adminDashboardRouter);
router.use("/admin/portal", adminPortalRouter);
router.use("/admin/service-providers/m5c", m5cAdminRouter);
router.use("/admin/service-providers/skynet", skynetAdminRouter);
router.use("/admin/service-providers", serviceProvidersRouter);
router.use("/admin/couriers", couriersRouter);
router.use("/admin/users", usersRouter);
router.use("/admin/locations", locationsRouter);
router.use("/admin/global-postcodes", adminGlobalPostcodesRouter);
router.use("/global-postcodes", sellerGlobalPostcodesRouter);
router.use("/admin/b2c-zones", b2cZonesRouter);
router.use("/admin/b2c-pricing", b2cPricingRouter);
router.use("/admin/orders", adminOrdersRouter);
router.use("/admin/plans", plansRouter);
router.use("/admin/wallets", adminWalletRouter);
router.use("/admin", adminKycRouter);
router.use("/admin/cod-remittance", adminCodRemittanceRouter);
router.use("/admin/credit-billing", creditBillingRouter);
router.use("/admin/billing-invoices", adminInvoiceRouter);
router.use("/admin/bank-accounts", adminBankAccountRouter);
router.use("/admin/b2b", b2bAdminRouter);
router.use("/admin/reports", adminReportsRouter);
router.use("/admin/blogs", adminBlogsRouter);
router.use("/admin/support-tickets", adminSupportRouter);
router.use("/admin/notifications", adminNotificationsRouter);
router.use("/admin/staff", adminStaffRouter);
router.use("/admin/role-presets", adminRolePresetsRouter);
router.use("/admin/audit-logs", adminAuditLogsRouter);
router.use("/admin/weight-management", adminWeightManagementRouter);
router.use("/admin/webhooks", adminWebhooksRouter);

// Customer COD & billing routes
router.use("/cod-remittance", customerCodRemittanceRouter);
router.use("/billing-invoices", customerInvoiceRouter);
router.use("/reports", reportsRouter);

export default router;
