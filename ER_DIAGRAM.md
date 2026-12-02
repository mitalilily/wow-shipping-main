# Entity-Relationship Diagram

## Collections Overview

```
┌──────────────────────┐       ┌──────────────────────┐       ┌──────────────────────┐
│        users         │       │   pickup_addresses   │       │      locations       │
├──────────────────────┤       ├──────────────────────┤       ├──────────────────────┤
│ _id          ObjectId│◄──────│ userId       ObjectId│       │ _id          ObjectId│
│ email         String │       │ nickname      String │       │ pincode       String │
│ phone         String │       │ contactName   String │       │ city          String │
│ name          String │       │ phone         String │       │ state         String │
│ firstName     String │       │ email         String │       │ tags        [String] │
│ lastName      String │       │ role          String │       │ isActive     Boolean │
│ role          String │       │ landmark      String │       │ createdAt       Date │
│ parentUserId  ObjectId│      │ addressLine1  String │       │ updatedAt       Date │
│ teamRole      String │       │ addressLine2  String │       └──────────────────────┘
│ assignedSellerIds    │
│   [ObjectId]         │  (admin only — scopes data visibility)
│ permissions [String] │  (admin only — gates actions)
│ designation   String │  (admin only — job title)
│ roleLabel     String │  (admin only — last-applied preset name)
│ pincode       String │
│ city          String │
│ state         String │       │ city          String │
│ businessName  String │       │ state         String │
│ website       String │       │ country       String │
│ supportEmail  String │       │ pincode       String │
│ contactNumber String │       │ gstNumber     String │
│ address       String │       │ isPrimary    Boolean │
│ sellsOn     [String] │       │ addressType   String │
│ monthlyShipmentVolume│       │ state         String │
│ integrationsOfInterest│      │ country       String │
│ lastLogin       Date │       │ pincode       String │
│ isActive     Boolean │       │ gstNumber     String │
│ onboardingComplete   │       │ isPrimary    Boolean │
│ isVerified   Boolean │       │ addressType   String │
│ plan          String │
│ createdAt       Date │       │ isSameAsRto  Boolean │
│ updatedAt       Date │       │ rtoAddress   Embedded│
└──────────────────────┘       │ latitude      Number │
                               │ longitude     Number │
                               │ isActive     Boolean │
                               │ createdAt       Date │
                               │ updatedAt       Date │
                               └──────────────────────┘

┌──────────────────────┐       ┌──────────────────────────┐       ┌──────────────────────┐
│      couriers        │       │      b2c_pricing         │       │      b2c_zones       │
├──────────────────────┤       ├──────────────────────────┤       ├──────────────────────┤
│ _id          ObjectId│◄──────│ courier         ObjectId │       │ _id          ObjectId│
│ name          String │       │ plan             String  │  ┌───►│ code          String │
│ serviceProvider      │       │ mode             String  │  │    │ name          String │
│ courierType   String │       │ otherCharges     Number  │  │    │ description   String │
│ businessType[String] │       │ weightSlabs    [Object]  │  │    │ isActive     Boolean │
│ isEnabled   Boolean  │       │   ├─ minWeight   Number  │  │    │ createdAt       Date │
│ logo          String │       │   └─ maxWeight   Number? │  │    │ updatedAt       Date │
│ metaData       Mixed │       │ zoneRates      [Object]  │──┘    └──────────────────────┘
│ createdAt       Date │       │   ├─ zone      ObjectId  │              ▲
│ updatedAt       Date │       │   └─ slabRates [Object]  │              │
└──────────────────────┘       │      ├─ forward   Number │              │
                               │      ├─ rto       Number │              │
                               │      ├─ codCharges Number│              │
                               │      └─ codPercent Number│              │
                               │ createdAt          Date  │              │
                               │ updatedAt          Date  │              │
                               └──────────────────────────┘              │
                                                                         │
┌──────────────────────┐       ┌──────────────────────┐                  │
│manual_courier_pincodes│      │ manual_courier_rates │                  │
├──────────────────────┤       ├──────────────────────┤                  │
│ _id          ObjectId│       │ _id          ObjectId│                  │
│ courier      ObjectId│──┐    │ courier      ObjectId│──┐               │
│ pincode       String │  │    │ zone         ObjectId│──┼───────────----┘
│ city          String │  │    │ mode          String │  │
│ state         String │  │    │ minWeight     Number │  │
│ isActive     Boolean │  │    │ maxWeight     Number │  │
│ importBatch   String │  │    │ forwardRate   Number │  │
│ createdAt       Date │  │    │ rtoRate       Number │  │
│ updatedAt       Date │  │    │ codCharges    Number │  │
└──────────────────────┘  │    │ codPercent    Number │  │
                          │    │ otherCharges  Number │  │
                          │    │ isActive     Boolean │  │
                          └────│ createdAt       Date │  │
                     ▲ couriers│ updatedAt       Date │  │
                               └──────────────────────┘  │
                                          ▲ couriers ────┘

┌──────────────────────┐       ┌──────────────────────┐
│       wallets        │       │ wallet_transactions  │
├──────────────────────┤       ├──────────────────────┤
│ _id          ObjectId│◄──────│ walletId     ObjectId│
│ userId       ObjectId│──┐    │ amount        Number │
│ balance       Number │  │    │ currency      String │
│ currency      String │  │    │ type          String │
│ createdAt       Date │  │    │ reason        String │
│ updatedAt       Date │  │    │ ref           String │
└──────────────────────┘  │    │ meta           Mixed │
              ▲ users ────┘    │ createdAt       Date │
                               └──────────────────────┘

┌──────────────────────┐       ┌──────────────────────┐
│       webhooks       │       │  webhook_deliveries  │
├──────────────────────┤       ├──────────────────────┤
│ _id          ObjectId│◄──────│ webhookId    ObjectId│
│ userId       ObjectId│──┐    │ userId       ObjectId│
│ url           String │  │    │ event         String │
│ secret        String │  │    │ url           String │
│ events      [String] │  │    │ payload        Mixed │
│ isActive     Boolean │  │    │ responseStatus Number│
│ description   String │  │    │ responseBody  String │
│ createdAt       Date │  │    │ attempts      Number │
│ updatedAt       Date │  │    │ status        String │
└──────────────────────┘  │    │ nextRetryAt     Date │
              ▲ users ────┘    │ error         String │
                               │ createdAt       Date │
                               │ updatedAt       Date │
                               └──────────────────────┘

┌──────────────────────┐       ┌──────────────────────┐
│    kyc_documents     │       │    label_settings    │
├──────────────────────┤
│ _id          ObjectId│
│ userId       ObjectId│──► users (unique 1:1)
│ businessStructure    │
│ companyType   String │
│ status        String │
│ selfie      Embedded │  ── { url, status,
│ panCard     Embedded │     rejectionReason,
│ aadhaar     Embedded │     mime }
│ cancelledCheque      │
│ boardResolution      │
│ partnershipDeed      │
│ llpAgreement         │
│ companyAddressProof  │
│ businessPan Embedded │
│ gstCertificate       │
│ gstin         String │
│ cin           String │
│ createdAt       Date │
│ updatedAt       Date │
└──────────────────────┘
├──────────────────────┤
│ _id          ObjectId│
│ userId       ObjectId│──► users
│ showLogo     Boolean │
│ logoUrl       String │
│ hideCustomerMobile   │
│ hideCustomerOrderBar │
│ hideGstNumber Boolean│
│ hidePickupAddress    │
│ hideRtoAddress       │
│ hideRtoName  Boolean │
│ hidePickupMobile     │
│ hideRtoMobile Boolean│
│ hidePickupName       │
│ hideHsn      Boolean │
│ hideSku      Boolean │
│ hideQty      Boolean │
│ hideTotalAmount      │
│ hideOrderAmount      │
│ hideProduct  Boolean │
│ createdAt       Date │
│ updatedAt       Date │
└──────────────────────┘

┌──────────────────────┐       ┌──────────────────────┐       ┌──────────────────────┐
│   tracking_events    │       │     ndr_events       │       │     rto_events       │
├──────────────────────┤       ├──────────────────────┤       ├──────────────────────┤
│ _id          ObjectId│       │ _id          ObjectId│       │ _id          ObjectId│
│ orderId      ObjectId│──►ord │ orderId      ObjectId│──►ord │ orderId      ObjectId│──►orders
│ userId       ObjectId│──►usr │ userId       ObjectId│──►usr │ userId       ObjectId│──►users
│ awb           String │       │ awb           String │       │ awb           String │
│ statusCode    String │       │ status        String │       │ status        String │
│ statusText    String │       │ reason        String │       │ phase         String │
│ location      String │       │ remarks       String │       │ reason        String │
│ remarks       String │       │ nextAction    String │       │ remarks       String │
│ source        String │       │ location      String │       │ rtoCharges    Number │
│ rawPayload     Mixed │       │ attemptDate     Date │       │ source        String │
│ courierEventCode     │       │ attemptCount  Number │       │ rawPayload     Mixed │
│ eventTimestamp  Date │       │ actionTaken   String │       │ createdAt       Date │
│ createdAt       Date │       │ actionTakenAt   Date │       └──────────────────────┘
└──────────────────────┘       │ actionResult  String │
                               │ source        String │
                               │ rawPayload     Mixed │
                               │ createdAt       Date │
                               └──────────────────────┘

┌──────────────────────┐
│    bank_accounts     │
├──────────────────────┤
│ _id          ObjectId│
│ userId       ObjectId│──► users
│ type          String │  (bank_account | upi)
│ accountHolderName    │
│ accountNumber String │
│ ifscCode      String │
│ bankName      String │
│ branchName    String │
│ accountType   String │
│ cancelledCheque      │  { url, mime }
│ upiId         String │
│ upiVerified  Boolean │
│ isPrimary    Boolean │
│ status        String │
│ rejectionReason      │
│ createdAt       Date │
│ updatedAt       Date │
└──────────────────────┘

┌──────────────────────┐       ┌──────────────────────┐       ┌──────────────────────┐
│   cod_remittances    │       │  billing_invoices    │       │ billing_preferences  │
├──────────────────────┤       ├──────────────────────┤       ├──────────────────────┤
│ _id          ObjectId│       │ _id          ObjectId│       │ _id          ObjectId│
│ userId       ObjectId│──►usr │ userId       ObjectId│──►usr │ userId       ObjectId│──►usr
│ orderId      ObjectId│──►ord │ invoiceNumber  String│       │ frequency     String │
│ orderType     String │       │ periodStart      Date│       │ autoGenerate Boolean │
│ orderNumber   String │       │ periodEnd        Date│       │ customFrequencyDays  │
│ awbNumber     String │       │ status        String │       │ createdAt       Date │
│ courierPartner String│       │ type          String │       │ updatedAt       Date │
│ codAmount     Number │       │ taxableValue  Number │       └──────────────────────┘
│ remittableAmount     │       │ cgst          Number │
│ status        String │       │ sgst          Number │
│ collectedAt     Date │       │ igst          Number │
│ creditedAt      Date │       │ gstRate       Number │
│ walletTransactionId  │──►txn │ totalAmount   Number │
│ utrNumber     String │       │ orderCount    Number │
│ notes         String │       │ orderNumbers [String]│
│ createdAt       Date │       │ remarks       String │
│ updatedAt       Date │       │ pdfUrl        String │
└──────────────────────┘       │ csvUrl        String │
                               │ createdAt       Date │
                               │ updatedAt       Date │
                               └──────────────────────┘
```

┌──────────────────────┐       ┌──────────────────────┐       ┌──────────────────────┐
│      b2b_zones       │       │    b2b_pincodes      │       │    b2b_zone_rates    │
├──────────────────────┤       ├──────────────────────┤       ├──────────────────────┤
│ _id          ObjectId│◄──────│ zone         ObjectId│       │ _id          ObjectId│
│ code          String │       │ pincode       String │       │ plan          String │
│ name          String │       │ city          String │  ┌───►│ originZone   ObjectId│──►b2b_zones
│ description   String │       │ state         String │  │    │ destinationZone      │──►b2b_zones
│ isActive     Boolean │       │ courier      ObjectId│──┤    │ courier      ObjectId│──►couriers
│ createdAt       Date │       │ serviceProvider      │  │    │ serviceProvider      │
│ updatedAt       Date │       │ flags       Embedded │  │    │ ratePerKg     Number │
└──────────────────────┘       │   isOda     Boolean  │  │    │ rtoRatePerKg  Number │
                               │   isRemote  Boolean  │  │    │ volumetricDivisor    │
                               │   isMall    Boolean  │  │    │ effectiveFrom   Date │
                               │   isSez     Boolean  │  │    │ effectiveTo     Date │
                               │   isCsd     Boolean  │  │    │ isActive     Boolean │
                               │   isAirport Boolean  │  │    │ createdAt       Date │
                               │   isHighSecurity     │  │    │ updatedAt       Date │
                               │ isActive     Boolean │  │    └──────────────────────┘
                               │ createdAt       Date │  │
                               │ updatedAt       Date │  │    ┌──────────────────────┐
                               └──────────────────────┘  │    │b2b_additional_charges│
                                          ▲ couriers ────┘    ├──────────────────────┤
                                                              │ plan          String │
                                                              │ courier      ObjectId│──►couriers
                                                              │ serviceProvider      │
                                                              │ awbCharges    Number │
                                                              │ minimumChargeableWt  │
                                                              │ minimumChargeableAmt │
                                                              │ codChargesFlat Number│
                                                              │ codPercent    Number │
                                                              │ fuelSurcharge% Number│
                                                              │ greenTax      Number │
                                                              │ odaCharges    Number │
                                                              │ handlingCharges      │
                                                              │   [{min,max,charge}] │
                                                              │ rovPercent    Number │
                                                              │ demurrage fields ... │
                                                              │ isActive     Boolean │
                                                              └──────────────────────┘
```

┌──────────────────────┐       ┌──────────────────────┐
│  admin_role_presets  │       │   admin_audit_logs   │
├──────────────────────┤       ├──────────────────────┤
│ _id          ObjectId│       │ _id          ObjectId│
│ name   String unique │       │ actorAdminId ObjectId│──► users
│ description   String │       │ actorRole     String │  (admin | superadmin)
│ permissions [String] │       │ actorName     String │
│ isBuiltIn    Boolean │       │ action        String │  (e.g. "wallet.adjust")
│ createdBy    ObjectId│──►usr │ targetType    String │
│ createdAt       Date │       │ targetId     ObjectId│
│ updatedAt       Date │       │ sellerId     ObjectId│──► users
└──────────────────────┘       │ sellerName    String │
                               │ metadata       Mixed │
                               │ ipAddress     String │
                               │ userAgent     String │
                               │ createdAt       Date │
                               └──────────────────────┘

## Relationships

| From | Field | To | Type | Description |
|------|-------|----|------|-------------|
| `pickup_addresses` | `userId` | `users` | Many-to-One | Each pickup address belongs to one user |
| `b2c_pricing` | `courier` + `plan` | `couriers` | Many-to-One | Each pricing config maps to one courier per plan (unique on courier+plan) |
| `b2c_pricing` | `zoneRates.zone` | `b2c_zones` | Many-to-Many (embedded) | Each pricing has rates per zone |
| `couriers` | `serviceProvider` | `service_providers` | Many-to-One (by string, not ref) | Courier linked by provider slug |
| `orders` | `userId` | `users` | Many-to-One | Each order belongs to one user |
| `orders` | `courierId` | `couriers` | Many-to-One | Each order uses one courier |
| `orders` | `pickupAddressId` | `pickup_addresses` | Many-to-One | Each order has a pickup address |
| `manual_courier_pincodes` | `courier` | `couriers` | Many-to-One | Each pincode mapping belongs to a manual courier |
| `users` | `plan` | `plans` | Many-to-One (by slug) | Each user is assigned a pricing plan |
| `wallets` | `userId` | `users` | One-to-One | Each user has exactly one wallet |
| `wallet_transactions` | `walletId` | `wallets` | Many-to-One | Each transaction belongs to one wallet |
| `webhooks` | `userId` | `users` | Many-to-One | Each webhook belongs to one user |
| `webhook_deliveries` | `webhookId` | `webhooks` | Many-to-One | Each delivery log belongs to one webhook |
| `webhook_deliveries` | `userId` | `users` | Many-to-One | Each delivery is scoped to a user |
| `kyc_documents` | `userId` | `users` | One-to-One | Each user has one KYC record |
| `label_settings` | `userId` | `users` | One-to-One | Each user has one label settings document |
| `tracking_events` | `orderId` | `orders` | Many-to-One | Each tracking event belongs to one order |
| `tracking_events` | `userId` | `users` | Many-to-One | Each tracking event is scoped to a user |
| `ndr_events` | `orderId` | `orders` | Many-to-One | Each NDR event belongs to one order |
| `ndr_events` | `userId` | `users` | Many-to-One | Each NDR event is scoped to a user |
| `rto_events` | `orderId` | `orders` | Many-to-One | Each RTO event belongs to one order |
| `rto_events` | `userId` | `users` | Many-to-One | Each RTO event is scoped to a user |
| `cod_remittances` | `userId` | `users` | Many-to-One | Each remittance belongs to one seller |
| `cod_remittances` | `orderId` | `orders` | One-to-One | Each remittance tracks one COD order |
| `cod_remittances` | `walletTransactionId` | `wallet_transactions` | One-to-One | Links to the wallet credit transaction |
| `billing_invoices` | `userId` | `users` | Many-to-One | Each invoice belongs to one seller |
| `billing_preferences` | `userId` | `users` | One-to-One | Each user has one billing preference |
| `bank_accounts` | `userId` | `users` | Many-to-One | Each bank account belongs to one user |
| `b2b_pincodes` | `zone` | `b2b_zones` | Many-to-One | Each pincode maps to one B2B zone |
| `b2b_pincodes` | `courier` | `couriers` | Many-to-One | Each pincode mapping is per courier |
| `b2b_zone_rates` | `originZone` | `b2b_zones` | Many-to-One | Rate origin zone reference |
| `b2b_zone_rates` | `destinationZone` | `b2b_zones` | Many-to-One | Rate destination zone reference |
| `b2b_zone_rates` | `courier` | `couriers` | Many-to-One | Each rate belongs to one courier |
| `b2b_additional_charges` | `courier` | `couriers` | Many-to-One | Each charge config belongs to one courier |
| `blogs` | `createdBy` | `users` | Many-to-One | Each blog post is created by one admin user |
| `users` | `parentUserId` | `users` | Self Many-to-One (nullable) | Team members reference their parent (owner) account |
| `users` | `assignedSellerIds[]` | `users` | Many-to-Many (admin → sellers) | Sellers a staff admin is allowed to see/manage |
| `admin_role_presets` | `createdBy` | `users` | Many-to-One (nullable) | Superadmin who created the custom preset (null for built-in) |
| `admin_audit_logs` | `actorAdminId` | `users` | Many-to-One | Admin/superadmin who performed the action |
| `admin_audit_logs` | `sellerId` | `users` | Many-to-One (nullable) | Seller affected by the action (null for staff-management actions) |
| `support_tickets` | `assigneeAdminIds[]` | `users` | Many-to-Many | Staff admins routed to handle this ticket (notification routing) |

## Indexes

| Collection | Fields | Type |
|------------|--------|------|
| `users` | `email` | Unique, Sparse |
| `users` | `phone` | Unique, Sparse |
| `users` | `parentUserId` | Single |
| `users` | `assignedSellerIds` | Multikey |
| `admin_role_presets` | `name` | Unique |
| `admin_role_presets` | `isBuiltIn` | Single |
| `admin_audit_logs` | `actorAdminId, createdAt` | Compound (desc) |
| `admin_audit_logs` | `sellerId, createdAt` | Compound (desc) |
| `admin_audit_logs` | `targetType, targetId, createdAt` | Compound (desc) |
| `admin_audit_logs` | `action` | Single |
| `support_tickets` | `assigneeAdminIds` | Multikey |
| `locations` | `pincode` | Unique |
| `locations` | `state, city` | Compound |
| `locations` | `isActive` | Single |
| `couriers` | `serviceProvider` | Single |
| `b2c_zones` | `code` | Unique |
| `b2c_pricing` | `courier, plan` | Compound Unique |
| `pickup_addresses` | `userId` | Single |
| `pickup_addresses` | `userId, isPrimary` | Compound |
| `orders` | `userId, createdAt` | Compound (desc) |
| `orders` | `awb` | Unique |
| `orders` | `orderId, userId` | Compound Unique |
| `orders` | `status` | Single |
| `orders` | `serviceProvider` | Single |
| `manual_courier_pincodes` | `courier, pincode` | Compound Unique |
| `manual_courier_pincodes` | `courier, isActive` | Compound |
| `manual_courier_pincodes` | `pincode, isActive` | Compound |
| `manual_courier_pincodes` | `importBatch` | Single |
| `plans` | `slug` | Unique |
| `plans` | `sortOrder` | Single |
| `wallets` | `userId` | Unique |
| `wallet_transactions` | `walletId, createdAt` | Compound (desc) |
| `wallet_transactions` | `ref` | Single |
| `webhooks` | `userId, isActive` | Compound |
| `webhooks` | `userId, url` | Compound Unique |
| `webhook_deliveries` | `webhookId, createdAt` | Compound (desc) |
| `webhook_deliveries` | `userId, createdAt` | Compound (desc) |
| `webhook_deliveries` | `status, nextRetryAt` | Compound |
| `kyc_documents` | `userId` | Unique |
| `kyc_documents` | `status` | Single |
| `label_settings` | `userId` | Unique |
| `tracking_events` | `orderId, createdAt` | Compound (desc) |
| `tracking_events` | `awb, createdAt` | Compound (desc) |
| `tracking_events` | `userId, createdAt` | Compound (desc) |
| `ndr_events` | `orderId, createdAt` | Compound (desc) |
| `ndr_events` | `userId, createdAt` | Compound (desc) |
| `ndr_events` | `awb` | Single |
| `rto_events` | `orderId, createdAt` | Compound (desc) |
| `rto_events` | `userId, createdAt` | Compound (desc) |
| `rto_events` | `awb` | Single |
| `cod_remittances` | `userId, status, createdAt` | Compound (desc) |
| `cod_remittances` | `awbNumber` | Unique |
| `cod_remittances` | `orderId` | Unique |
| `cod_remittances` | `status, collectedAt` | Compound |
| `billing_invoices` | `userId, createdAt` | Compound (desc) |
| `billing_invoices` | `invoiceNumber` | Unique |
| `billing_invoices` | `userId, periodEnd` | Compound (desc) |
| `billing_preferences` | `userId` | Unique |
| `bank_accounts` | `userId` | Single |
| `bank_accounts` | `userId, accountNumber` | Compound Unique (partial: accountNumber exists) |
| `bank_accounts` | `userId, upiId` | Compound Unique (partial: upiId exists) |
| `b2b_zones` | `code` | Unique |
| `b2b_pincodes` | `pincode, courier` | Compound Unique |
| `b2b_pincodes` | `serviceProvider` | Single |
| `b2b_pincodes` | `zone` | Single |
| `b2b_zone_rates` | `plan, courier, originZone, destinationZone` | Compound Unique |
| `b2b_zone_rates` | `isActive, effectiveFrom` | Compound |
| `b2b_additional_charges` | `plan, courier` | Compound Unique |
| `blogs` | `slug` | Unique |
| `blogs` | `status, publishedAt` | Compound (desc) |
| `blogs` | `category, publishedAt` | Compound (desc) |
| `blogs` | `isFeatured, publishedAt` | Compound (desc) |

## Collection Count: 30

1. `users` — App users (clients & admins)
2. `pickup_addresses` — User warehouse/pickup locations
3. `locations` — Pincode directory with city/state/tags
4. `couriers` — Courier services (e.g., Delhivery Surface, XpressBees Air)
5. `service_providers` — Courier API providers with credentials
6. `b2c_zones` — Shipping zone definitions (shared by API and manual couriers)
7. `b2c_pricing` — Per-courier B2C rate cards by zone (all couriers — API and manual)
8. `orders` — Shipment orders with AWB, rate snapshot, NDR/RTO/COD tracking
9. `manual_courier_pincodes` — Serviceable pincodes per manual courier
10. `plans` — Pricing plans (Basic, Gold, Platinum, Diamond) assigned to users
11. `wallets` — Prepaid wallet per user (1:1 with users)
12. `wallet_transactions` — Immutable ledger of all wallet credits and debits
13. `webhooks` — User-registered webhook URLs for event notifications
14. `webhook_deliveries` — Delivery logs for webhook events (attempts, status, response)
15. `label_settings` — Per-user shipping label configuration (show/hide fields, logo)
16. `tracking_events` — Every status change event for an order (audit trail)
17. `ndr_events` — Non-delivery report events with reasons, actions, and attempt counts
18. `rto_events` — Return-to-origin events tracking phase progression (initiated → in_transit → delivered)
19. `kyc_documents` — KYC verification records with per-document status tracking (1:1 with users)
20. `cod_remittances` — COD collection tracking from delivery to wallet credit (1:1 with orders)
21. `billing_invoices` — Periodic billing receipts/statements of charges already deducted from wallet
22. `billing_preferences` — Per-seller billing frequency/auto-generation settings (1:1 with users)
23. `bank_accounts` — User bank accounts and UPI for COD payouts with admin approval workflow
24. `b2b_zones` — B2B shipping zone definitions (A, B, C, D, E) for zone-to-zone pricing
25. `b2b_pincodes` — Pincode-to-zone mapping per courier with area flags (ODA, CSD, Mall, Remote, etc.)
26. `b2b_zone_rates` — Per-kg zone-to-zone rate matrix per courier per plan (origin zone → destination zone)
27. `b2b_additional_charges` — B2B overhead charges per courier per plan (AWB, COD, handling tiers, fuel surcharge, ODA, demurrage, ROV, etc.)
28. `blogs` — Marketing blog posts with markdown body, cover image (S3), category, slug, draft/published status, and SEO meta
29. `admin_role_presets` — Reusable permission templates (built-in + custom) applied to staff admins
30. `admin_audit_logs` — Append-only trail of every admin/superadmin mutation (and sensitive reads) — retained forever
