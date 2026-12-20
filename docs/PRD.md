# Product Requirements Document (PRD): Alpha Universal Sneakers

- **Status:** Locked V1.0 Kickoff Baseline (Immutable after Stage 2)
- **Version:** 1.0.0
- **Linked Specs:** `docs/DESIGN.md`, `docs/Architecture.md`, `docs/stories.md`, `docs/PLAN.md`, `docs/ROADMAP_V1_1.md`, `docs/releases/`, `CHANGELOG.md`
- **Target Pipeline:** `Stage 0A -> 0B -> 0C (Visual Freeze) -> 1 -> 2 -> 2B (Checkpoint A App Security & Pre-DevOps Freeze) -> 3 (CI/CD & Checkpoint B Infra Security) -> 4 -> Mode B`

---

## 1. Problem Statement & 6-Part JTBD Value Proposition

### 1.1 Market Segment & Target Personas
**Alpha Universal Sneakers** is a single-merchant direct-to-consumer (D2C) web retail store and operations platform for local Indonesian and imported brand footwear, shipping nationwide across Indonesia in integer-only Indonesian Rupiah (`IDR` / `Rp`) and engineered for a **$0 development build** using free, local, and editable sandbox adapters.

1. **Visitor (Unauthenticated Browser):** Indonesian sneaker shopper browsing local brands (Compass, Ventela, Aerostreet, Patrobas, Geoff Max, NAH Project, Specs) and imported brands (Nike, Adidas, New Balance, ASICS, Puma, Converse, Vans), filtering by gender, origin, brand, and shoe size, checking Help & Support FAQs, and reading verified 5-star reviews before registering.
2. **Customer (Authenticated Shopper):** Registered buyer seeking fast repeat sign-in (6-digit PIN or browser WebAuthn/Passkeys biometrics with 30-day dormant Email OTP double verification), quick-complete search with category filtering, wishlist & back-in-stock alerts, live named-admin product chat, Help & Support access, transparent `IDR` totals with Tax (PPN) and Service Charge lines, familiar Indonesian payment rails (GoPay, OVO, DANA, Bank Virtual Account, QRIS, Alfamart, Indomaret), pinpoint delivery addressing, live paid-order tracking, verified 5-star reviews, self-service returns/size exchanges, and data export/deletion controls.
3. **Ordinary Admin (Store Operations Staff):** TOTP-verified staff operator (`30-min` idle timeout) handling day-to-day store execution: monitoring the Dashboard Overview order status dropdown, viewing recipient shipping contact details inside individual Order Details and printable shipping labels (silently audited), fulfilling paid orders with Indonesian couriers (`JNE`, `SiCepat`, `J&T Express`, `AnterAja`), processing returns/size exchanges, maintaining catalog products, bulk CSV imports, low-stock alerts, coupons, and couriers with mandatory typed double-confirmation, and replying to Customer chats under their real staff display name. Explicitly restricted from Online Staff visibility, staff account management, Orders/Products Audit History, Full Analytics, Sales Report Generation, and the Customer PII Vault.
4. **Admin Manager (Operations Lead — One Level Below Developer):** TOTP-verified senior manager (`30-min` idle timeout) holding all Ordinary Admin operational capabilities **plus exclusive authority** over: viewing the real-time Online Staff/Admins list, creating/editing/suspending/resetting TOTP on Ordinary Admin accounts (tracked in Developer-only Admin Account Audit History), viewing Orders Audit History and Products Audit History, accessing the dedicated full E-Commerce Analytics page, managing Scheduled Flash Sales & Promo Banners, generating/exporting date-range Sales Reports, and submitting time-boxed break-glass requests to Developer for read-only Customer PII Vault access.
5. **Developer (Platform Governance Authority):** Highest-privilege system owner (`15-min` idle timeout) who provisions, edits, suspends, or resets TOTP for both Ordinary Admin and Admin Manager accounts, holds exclusive read/write authority over Tax (PPN) and Service Charge rules, holds **read-only** access to the full registered Customer PII Vault (zero edit/delete rights) with a **Triple-Confirmation** break-glass toggle for Admin Manager requests, and inspects the complete immutable before/after Audit Trail across every platform event.

### 1.2 6-Part JTBD Value Proposition Frame
* **Who:** Indonesian footwear shoppers seeking trusted local and imported sneaker brands, alongside Ordinary Admins, Admin Managers, and a Developer governing single-merchant D2C operations.
* **Why:** Fragmented social-media orders, anonymous chat replies, manual spreadsheet tracking, inconsistent size stock, and unsegregated staff permissions cause oversold sizes, slow fulfillment, accidental catalog edits, and zero accountability over analytics, sales reports, customer PII, or fee changes.
* **What before:** Shoppers message sellers manually without knowing which staff member replied, struggle to filter products or locate help guides, lose checkout progress on accidental refreshes, and lack structured tracking, back-in-stock alerts, or size-exchange workflows; operators share flat admin privileges without confirmation guardrails, analytics visibility, or audit trails.
* **How:** Deliver a unified, zero-cost-development web commerce storefront and 5-role operations console featuring two-layer non-sequential URL protection, universal multi-facet filtering, human-readable `DD Mon YYYY` dates (`20 Dec 2026`), named-admin customer chat, Help & Support center, atomic checkout stock holds, Indonesian payment and courier sandbox adapters, refresh-safe sessions, Light/Dark themes across storefront and admin consoles, mandatory staff TOTP with idle timeouts, universal typed double-confirmation for privileged CRUD actions, tiered Admin Manager analytics/reporting/scoped audits, and Developer-governed fees, read-only Customer PII Vault with Triple-Confirmation break-glass toggle, and full append-only audit logs.
* **What after:** Shoppers filter, search, chat with named staff, consult Help & Support, receive in-app notifications, pay via familiar Indonesian methods, track deliveries, review purchases, and request size exchanges without overselling or lost progress; Ordinary Admins execute daily fulfillment and chat cleanly without accessing restricted manager analytics or staff provisioning; Admin Managers monitor online staff, inspect order/product history, analyze multi-chart e-commerce KPIs, run flash sales, and export reconciled sales reports in under 60 seconds; Developers govern accounts, fees, customer PII access, and full audit trails securely.
* **Alternatives:** Generic multi-vendor marketplaces (high seller fees, diluted brand control), manual WhatsApp/Instagram DM selling (error-prone inventory, no named-agent history or auditability), or paid SaaS store builders (recurring subscription cost and limited custom RBAC/analytics/audit governance).

### 1.3 V1 Success Metrics (SMART OKR Table)

| Metric | Baseline | V1 Target | How Measured |
| :--- | :--- | :--- | :--- |
| **Core E2E Commerce & Support Reliability** *(Pre-Launch Gate)* | 0 automated end-to-end journeys | 100% pass rate across Customer, Ordinary Admin, Admin Manager, and Developer E2E flows (including Help & Support, Named-Admin Chat, Wishlist, Flash Sales, and Bulk CSV Import); `0` oversold variants under concurrent checkout; `0` open P0/P1 defects | Tracked automated E2E suite (`test:prod`), concurrency integration tests, and Stage 2B `docs/TEST-REPORT.md` |
| **Manager Fulfillment, Analytics & Reporting Speed** *(Pre-Launch Gate)* | Manual spreadsheet lookup and export | Staff updates a paid order with courier AWB + printable shipping label and an Admin Manager exports a reconciled date-range CSV/PDF sales report in `< 60 seconds` | Timed Stage 2B UAT walkthrough and automated E2E workflow timer |
| **5-Role RBAC, PII Governance & URL Integrity** *(Pre-Launch Gate)* | Unverified role boundaries | `0` cross-role or cross-user (Anti-IDOR) bypasses (verifying Ordinary Admin gets `403` on Online Staff, Staff Management, Orders/Products Audit History, Full Analytics, Sales Reports, and Customer PII Vault; Developer gets `403`/`405` on Customer PII mutation); `0` sequential IDs exposed; 100% enforcement of TOTP, idle timeout, PIN lockout, 30-day dormant email verification, universal CRUD typed double-confirmation, Triple-Confirmation PII toggle, and append-only audit logging | Automated 4-Case Matrix backend integration tests, direct-URL guard E2E tests, and Checkpoint A/B security audits |
| **Storefront-to-Paid Conversion & Checkout Completion** *(Post-Launch Live KPI)* | No live traffic baseline | Illustrative 30-day live benchmark: `2%–3%` storefront-to-paid-order conversion and `> 60%` checkout completion rate among initiated checkouts | Aggregated order-funnel metrics from live production order timestamps (`Checkout Initiated` -> `Paid`) and first-party page-impression events |

---

## 2. Scope Boundaries

### 2.1 In-Scope (V1 — $0 Development Cost)
* **Public Storefront, Catalog & Universal Filtering:** Familiar local brands (Compass, Ventela, Aerostreet, Patrobas, Geoff Max, NAH Project, Specs) and imported brands (Nike, Adidas, New Balance, ASICS, Puma, Converse, Vans), gender categories (`Men`, `Women`, `Unisex`, `Kids`), size systems (`EU` primary with `US`/`UK`/`CM` size guide), universal multi-facet category filtering on every catalog/search/list page, Tokopedia-style two-layer unguessable product URLs, debounced quick-complete search recommendations, aggregate/individual 5-star reviews, Wishlist/Favorites & Back-in-Stock alerts, Scheduled Flash Sales & Promo Banners, and first-party page-impression & gender-interaction tracking.
* **Customer Help & Support, Named-Admin Chat & Notifications:** Searchable categorized Help & Support center (`/help` with FAQs, sizing/shipping/return guides, policies, and support inquiry tickets), Customer–Admin product/support chat with **per-message admin display name attribution** and active responder header, and a header **In-App Notification Center (Bell Icon)** paired with automatic security-event sandbox email alerts.
* **Five-Role Identity, Hardened Security & Theme Parity:** Customer registration (email, Indonesian phone number, selectable OTP channel with live sandbox Email OTP and free simulated SMS/WhatsApp inbox adapter, mandatory unchecked versioned Terms & Conditions checkbox), memory-hard hashing (Argon2id-class), AEAD field-level PII encryption at rest, 6-digit Customer PIN login (`5` attempts -> `15-min` lockout + OTP recovery), browser-native WebAuthn/Passkeys biometrics, **`30-day` dormant-account Email OTP double verification**, sliding `7-day` Customer session with step-up auth for sensitive edits, and self-service **Data Export & Anonymizing Account Deletion** (guarded against active orders/returns). Staff (**Ordinary Admin**, **Admin Manager**, **Developer**) enforce email verification, Google Authenticator TOTP + `8` backup codes, server-enforced idle timeouts (`30m` Ordinary Admin, `30m` Admin Manager, `15m` Developer), `60s` online-presence heartbeat, and **Light / Dark / System theme support across both storefront and admin consoles**.
* **Standardized Date Formatting & Refresh-Safe Persistence:** All customer and staff interfaces render dates in **`DD Mon YYYY`** format (e.g., `20 Dec 2026`; `20 Dec 2026, 18:23 WIB` when timestamps are required). Active-session browser refreshes preserve auth state and non-sensitive in-progress drafts (cart, checkout selections, filters, chat drafts, unsaved Admin product drafts).
* **Cart, Coupons, Checkout & Indonesian Sandbox Payments:** Persistent cart with item notes, single non-stackable coupon engine with terms-and-conditions validation and rollback on cancel, interactive free-tier map pinpoint address picker, Developer-configured Tax (PPN) and Service Charge line items snapshotted at order creation, sandbox Indonesian payment rails (`GoPay`, `OVO`, `DANA`, Bank VA `BCA`/`BNI`/`BRI`/`Mandiri`/`Permata`, `QRIS`, `Alfamart`, `Indomaret`), masked attached payment-method references, accessible swipe-to-proceed checkout control (with click/keyboard fallback), and `30-minute` atomic variant stock hold.
* **Shipping, Orders, Reviews, Returns & Size Exchanges:** Editable Indonesian courier directory seeded with `JNE`, `SiCepat`, `J&T Express`, and `AnterAja` behind an isolated shipping adapter, manual AWB/tracking entry, printable shipping labels / packing slips, unmasked shipping contact details inside Order Details for all admin levels (silently audited via `ORDER_PII_VIEWED`), paid order tracking timeline, customer order filters (`All`, `On-Going`, `Succeed`, `Cancelled`), automatic `30-min` unpaid order expiry, printable/viewable receipts, verified-buyer 5-star reviews (`1` per delivered item), and `7-day` return/refund or shoe-size exchange workflow.
* **Tiered Operations Dashboard, Bulk Import & Full Analytics Console:**
  * **Dashboard Overview (`/admin/dashboard`):** Selectable **Order Status Quick-Tracker Dropdown** (`Active Orders`, `Not Processed Orders`, `Pending Payment`, `Packing`, `Shipping Orders`, `Active Refund & Exchange Orders`, `Delivered`, `Cancelled`), recent orders queue, low-stock alerts (`<= 5` pairs default), quick operational KPIs, and **Online Staff/Admins List** (strictly `Admin Manager` & `Developer`).
  * **Dedicated Full Analytics Page (`/admin/analytics` — Strictly `Admin Manager` & `Developer`):** Multi-chart e-commerce analytics covering Revenue Growth, Regions Shipped/Ordered, Top Products (overall and per category), Men/Women/Unisex/Kids Webpage Interactions & Funnel, Page Impressions/Visitors vs. Conversion, Payment Methods Used, Local vs. Imported Split, EU Size Demand, Order/Return Health, and Coupon Impact.
  * **Universal Admin Filtering, Bulk CSV Import & Typed Double-Confirmation:** Every staff table page exposes structured category filtering + search; Bulk CSV Product/Stock Import includes dry-run validation preview; every Admin/Manager/Developer CRUD mutation enforces `TypedConfirmCrudModal`.
* **Admin Manager & Developer Governance + Customer PII Vault:** Admin Manager creates/edits/suspends/resets TOTP for Ordinary Admin accounts (audited strictly for Developer), views Orders & Products Audit History, views Online Staff, runs Flash Sales, accesses Full Analytics, and exports Sales Reports (CSV/PDF). Developer exclusively governs Admin Manager accounts, configures Tax (PPN) and Service Charges, accesses the **read-only Customer PII Vault** (zero edit/delete rights) with a **Triple-Confirmation** break-glass toggle for Admin Manager requests (`1h` single-customer default / `4h` directory max, read-audited, instant revoke), and inspects the complete immutable Audit Trail.

### 2.2 Out-of-Scope (Deferred to V1.1+ / V2 — See `docs/ROADMAP_V1_1.md`)
* **V1.1+ Post-Launch Features:** Loyalty Points, Referral Rewards, Multi-Warehouse Stock, Abandoned Cart Reminder Emails, and Pre-Order / Limited Sneaker Drop Queue.
* **V2 Paid / Native Integrations:** Live paid SMS/WhatsApp OTP providers, production live payment-gateway settlement (Midtrans/Xendit), live courier pricing/webhook APIs, native iOS/Android mobile apps with OS-native biometrics, paid map geocoding/routing APIs, and multi-language/multi-currency storefronts beyond `IDR`.

### 2.3 Explicit Non-Goals (Never Build)
* Multi-seller / consignment marketplace dashboards, vendor commissions, or third-party seller storefronts.
* Raw credit/debit card PAN/CVV collection or storage on platform servers (PCI-DSS cardholder vaulting).
* Exposed auto-incrementing numeric IDs (`1, 2, 3...`) in any API payload, client URL, or public lookup route.
* Hard-deleting products, variants, users, orders, chat logs, or audit entries referenced by historical financial operations.
* Allowing Developer or Admin Manager to edit or mutate Customer personal profile/PII records inside the Customer PII Vault.
* Storing raw passwords, raw PINs, OTP codes, or TOTP secrets in client-side storage (`localStorage`/`sessionStorage`) or unredacted server logs.

---

## 3. User Roles & Permissions Matrix (5-Role Hierarchy)

All private routes derive identity and role strictly from server-verified session cookies/tokens. Direct-URL navigation by an unauthorized role triggers zero-flash client guards backed by hard server-side HTTP enforcement (`401`/`403`).

| Capability / Resource | Visitor | Customer | Ordinary Admin | Admin Manager | Developer | Direct-URL & Enforcement Rule |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| Browse catalog, gender/size/category filters, quick-complete search, product details, reviews & Help/FAQ | Allow | Allow | Allow | Allow | Allow | Public route; product lookup resolves strictly via compound non-sequential ID pair; IP rate-limited |
| Register account (OTP + T&C), Customer Login (PIN / Passkey / 30d Dormant Email OTP) | Allow | Redirect `/` | Redirect `/admin` | Redirect `/admin` | Redirect `/dev` | Rate-limited public auth routes |
| Cart, Wishlist & Back-in-Stock Alerts, Coupon apply, Checkout, Swipe-to-confirm, Sandbox payment, Customer Orders, Reviews, Returns, Settings, Support Tickets, Data Export & Deletion Request | `401` -> `/login` | Allow (Own) | `403` | `403` | `403` | Customer-only; server validates ownership on every `:orderId` / `:token` (Anti-IDOR) |
| Live Customer–Admin Product & Support Chat + In-App Notification Bell | `401` -> `/login` | Allow (Own threads) | Allow (Reply all, named attribution) | Allow (Reply all, named attribution) | Read-Only Audit View | Customers cannot read other customers' threads (`403`/`404`) |
| Light / Dark / System Appearance Toggle | Local browser pref | Allow (Persisted) | Allow (Persisted) | Allow (Persisted) | Allow (Persisted) | Persisted per account + zero-flash theme boot |
| Admin Dashboard Overview (Order Status Dropdown, Low-Stock Alerts, Recent Orders) | `401` -> `/admin/login` | `403` | Allow (`30m` idle) | Allow (`30m` idle) | Read-Only View | Online Staff widget omitted in UI and returns `403` from API for Ordinary Admin |
| Operational CRUD: Products, Bulk CSV Import, Variants, Order Fulfillment/AWB + Shipping Label + Order-Details Contact View, Couriers, Coupons, Returns/Exchanges | `401` -> `/admin/login` | `403` | Allow (`TypedConfirmCrudModal`) | Allow (`TypedConfirmCrudModal`) | Read-Only View | Viewing Order Details silently logs `ORDER_PII_VIEWED`; every write enforces `TypedConfirmCrudModal` |
| **Online Staff / Admins Presence List** | `401` | `403` | **`403`** | **Allow** | **Allow** | Strictly hidden & server-blocked (`403`) for Ordinary Admin |
| **Dedicated Full Analytics Page (`/admin/analytics`) & Flash Sales / Promo Banners (`/admin/promos`)** | `401` | `403` | **`403`** | **Allow** | **Allow** | Direct URL -> `403` for Ordinary Admin |
| **Date-Range Sales Report Generation & Bulk CSV/PDF Export (`/admin/reports`)** | `401` | `403` | **`403`** | **Allow** | **Allow** | Prevents bulk contact/sales scraping by Ordinary Admin (`403`) |
| **Orders Audit History & Products Audit History (`/admin/audit/*`)** | `401` | `403` | **`403`** | **Allow (Read-Only)** | **Allow (Read-Only)** | Scoped immutable audit logs; Ordinary Admin -> `403` |
| **Ordinary Admin Account Lifecycle (`/admin/staff`: Create/Edit/Suspend/Reset TOTP)** | `401` | `403` | **`403`** | **Allow (Ordinary Admin only)** | **Allow (All Admin tiers)** | Admin Manager attempting to touch `admin_manager` or `developer` returns `403`; audited in Developer-only Admin Account Audit History |
| **Customer PII Vault (`/dev/customers`) — Read-Only** | `401` | `403` | **`403`** | **Temp Read-Only ONLY if Developer toggles ON** | **Allow (Read-Only — Zero Edit/Delete)** | Triple Confirmation required to toggle ON; any `PUT`/`PATCH`/`DELETE` on customer PII returns `403`/`405` |
| Manage Admin Manager Accounts & Tax (PPN) / Service Charge Config (`/dev/admins`, `/dev/fees`) | `401` | `403` | `403` | Read-Only Fees / `403` Admins | **Allow (`15m` idle)** | Strictly Developer role |
| Full System Immutable Audit Trail (Including Admin Account Audit History, `ORDER_PII_VIEWED`, `PII_ACCESS_*`, Reports, Fees, Timeouts) | `401` | `403` | `403` | Scoped only (Orders & Products) | **Allow (Full Read-Only)** | Append-only; no role (including Developer) may `UPDATE`/`DELETE` (`405`/`403`) |

---

## 4. Core User Journeys (1:1 Playwright POM Mapping)

1. **J-01 Visitor Catalog Discovery, Universal Category Filtering, Quick Search, Flash Sales & Help Center:**
   `HomePage (Promo Banner / Flash Sale) -> SearchAutocompleteComponent -> CatalogPage (Gender/Origin/Brand/Size/Price Filters) -> ProductDetailPage (Two-Layer URL, Reviews & DD Mon YYYY Dates) -> HelpCenterPage`
2. **J-02 Customer Registration with Multi-Channel OTP, T&C, PIN/Passkey Setup & 30-Day Dormant Email Double Verification:**
   `RegisterPage (T&C Checkbox + OTP Channel Selector) -> OtpVerifyPage -> SecuritySetupPage (6-Digit PIN & Optional Passkey) -> LoginPage (30-Day Dormant Email OTP Gate) -> HomePage`
3. **J-03 Customer Settings — Refresh Persistence, Appearance, Device Revocation, Notification Bell, Data Export & Deletion Guard:**
   `LoginPage -> NotificationBellDrawer -> SettingsSecurityPage (Device History & Revoke) -> SettingsPrivacyPage (Data Export & Deletion Guard) -> SettingsAppearancePage`
4. **J-04 Customer Wishlist, Back-in-Stock Alert, Live Named-Admin Chat & Support Ticket:**
   `ProductDetailPage (Wishlist / Notify Back-in-Stock / "Ask About This Shoe") -> CustomerChatDrawer -> AdminChatsPage (Ordinary Admin & Admin Manager Replies) -> CustomerChatDrawer (Verifies Per-Message Admin Name & Active Responder Header) -> HelpSupportTicketModal`
5. **J-05 End-to-End Purchase with Map Pinpoint, Coupon, Sandbox Payment & Swipe-to-Confirm:**
   `ProductDetailPage -> CartPage (Qty & Item Notes) -> AddressMapModal (Pinpoint Coordinates) -> CheckoutPage (Courier + Coupon + Tax/Service Charge Breakdown + GoPay/OVO/DANA/VA/QRIS/Minimarket + Swipe/Keyboard Confirm) -> SandboxPaymentPage -> OrderDetailPage`
6. **J-06 Order Tracking, History Filtering, Verified 5-Star Review & Return/Size Exchange:**
   `OrdersListPage (All / On-Going / Succeed / Cancelled + Search/Filters) -> OrderDetailPage (Tracking Timeline & Receipt) -> ReviewModal (1–5 Stars) -> ReturnExchangeModal (Refund or Size Exchange)`
7. **J-07 Staff Onboarding (Email Verify + Google Authenticator), Light/Dark Theme & Idle Timeout:**
   `AdminVerifyEmailPage -> AdminTotpSetupPage (QR + Backup Codes) -> AdminLoginPage (Password + TOTP) -> AdminThemeToggle -> AdminIdleWarningModal -> AdminLoginPage (Expired)`
8. **J-08 Ordinary Admin Daily Operations, Order-Details Shipping Contact View & Privilege Boundary Enforcement:**
   `AdminDashboardPage (Order Status Dropdown + Low-Stock Alert; Online Staff Hidden) -> AdminProductsPage (Placeholder Form + Bulk CSV Import + Category Filters + TypedConfirmCrudModal + Refresh-Safe Draft) -> AdminOrdersPage (Unmasked Shipping Contact + Printable Label + AWB + Return Approval) -> Direct-URL Guard Check (/admin/analytics, /admin/reports, /admin/staff, /admin/audit/orders, /dev/customers -> 403)`
9. **J-09 Admin Manager Exclusive Suite — Online Staff, Ordinary Admin CRUD, Flash Sales, Full Analytics, Sales Reports, Scoped Audits & PII Request:**
   `AdminDashboardPage (Online Staff Panel + Order Status Dropdown) -> AdminAnalyticsPage (All Multi-Chart Views + Filters) -> AdminReportsPage (Date-Range CSV/PDF) -> AdminPromosPage (Flash Sales) -> AdminStaffPage (Create/Edit/Suspend/Reset TOTP Ordinary Admin) -> AdminOrderAuditPage -> AdminProductAuditPage -> RequestPiiAccessModal`
10. **J-10 Developer Governance — All Admin Tiers, Tax/Service Charge Edits, Read-Only Customer PII Vault + Triple-Confirmation Toggle & Full Immutable Audit Trail:**
    `DevLoginPage (TOTP) -> DevAdminsPage -> DevFeeSettingsPage (CONFIRM-FEES) -> DevCustomersPage (Read-Only PII Vault + Triple-Confirmation Break-Glass Toggle) -> DevAuditLogPage (Full Filtered Before/After Diffs including ORDER_PII_VIEWED & ACCOUNT_*)`

---

## 5. Functional Requirements (`FR-01`–`FR-26`)

### Cross-Cutting Policies (Apply Across All Requirements)

#### Policy A: Universal Privileged CRUD Typed Double-Confirmation (`TypedConfirmCrudModal`) & Triple Confirmation (`FR-24`)
* **2-Step Typed Double-Confirmation (All Staff CRUD):** Every **Ordinary Admin**, **Admin Manager**, and **Developer** mutating CRUD action across `FR-08`, `FR-10`, `FR-11`, `FR-13`, `FR-19`, `FR-20`, `FR-22`, and `FR-23` — **Create, Update, Activate/Deactivate, Archive/Soft-Delete, Restore, Order Status Override, Return/Exchange Decision, Flash Sale/Banner Change, Bulk CSV Import Commit, Account Create/Edit/Suspend/TOTP Reset, and Tax/Service Charge Config** — MUST pass `TypedConfirmCrudModal` before any API write fires:
  1. **Step 1 (Summary & Diff Preview):** Displays new values (Create), `before -> after` diff (Update/Toggle/Config), or impact summary (Archive/Cancel/Suspend/Bulk Import).
  2. **Step 2 (Typed Confirmation Gate):** `Confirm & Execute` stays disabled until the operator manually types the exact case-sensitive verification token:
     * Products & Variants (`FR-19`): `SKU Base Code` (e.g., `CMP-GZL-LW-BW`)
     * Bulk CSV Import (`FR-23`): `IMPORT-CSV`
     * Coupons (`FR-08`): `Coupon Code` (e.g., `ALPHA10`)
     * Flash Sales / Promo Banners (`FR-22`): `Promo Code / Slug`
     * Orders / Fulfillment / Cancel (`FR-10`): `Order Lookup Code` (e.g., `AUS-8K4P2M`)
     * Couriers & Tiers (`FR-11`): `Courier Code` (e.g., `JNE`)
     * Returns & Size Exchanges (`FR-13`): `Return Request Code` (e.g., `RET-5N9Q1X`)
     * Staff Accounts (`FR-20`): Target `Staff Email` (e.g., `staff@example.local`)
     * Tax (PPN) & Service Charge (`FR-20`): `CONFIRM-FEES`
* **3-Step Triple Confirmation (Customer PII Break-Glass Toggle `FR-24`):** Toggling Admin Manager PII Vault access **ON** requires: (1) Scope, Reason & Auto-Expiry Preview -> (2) Typed Token (`GRANT-PII-ACCESS`) -> (3) Fresh unused **6-digit Google Authenticator TOTP code** from the Developer.
* Non-mutating reads and Customer chat replies (`FR-15`) do not trigger confirmation modals. Sales report export (`FR-18`) downloads directly and immediately appends a `REPORT_GENERATED` audit record.

#### Policy B: Standardized Human-Readable Date Formatting (`DD Mon YYYY`)
Every visible date displayed across **Customer**, **Ordinary Admin**, **Admin Manager**, and **Developer** screens MUST format dates in **`DD Mon YYYY`** (e.g., **`20 Dec 2026`**) using `Asia/Jakarta` (`WIB`, `UTC+7`), appending time strictly where operational precision is required (e.g., **`20 Dec 2026, 18:23 WIB`** for chat messages, tracking events, notifications, idle warnings, and audit logs). Ambiguous numeric-only date formats (`20/12/2026` or `12/20/2026`) are prohibited in UI rendering.

#### Policy C: Universal Category & Facet Filtering Across All Storefront & Admin List Pages
Every searchable or tabular view on both the Customer storefront and the Admin/Manager/Developer console MUST expose synchronized URL-backed category filters, a text search box, active filter chips, and a one-click `Reset Filters` button so operators and shoppers can narrow large lists immediately and retain filter state across active-session page refreshes.

---

### `FR-01` Public Catalog, Gender Facets, Shoe Variants & Two-Layer Unguessable URLs
* **Priority:** `P0` | **Actors:** Visitor, Customer
* **Inputs & Validation:** Filter query params: `origin` (`local` | `imported`), `gender` (`men` | `women` | `unisex` | `kids`), `brand` (slug), `sizeEu` (`35`–`48`), `colorway` (string), `priceMin`/`priceMax` (non-negative integer `IDR`), `minRating` (`1`–`5`), `inStockOnly` (boolean), `onSaleOnly` (boolean), `sort` (`newest` | `price_asc` | `price_desc` | `rating_desc`), `page` (`>= 1`).
* **Business Rules:**
  * Seeded catalog includes familiar local brands (Compass, Ventela, Aerostreet, Patrobas, Geoff Max, NAH Project, Specs) and imported brands (Nike, Adidas, New Balance, ASICS, Puma, Converse, Vans) using license-safe original/placeholder imagery.
  * Every product owns one or more `ProductVariant` SKUs defined by `(colorway, size_eu, size_us, size_uk, size_cm, price_idr, stock_available, stock_reserved, low_stock_threshold)`.
  * **Two-Layer Product URL Pattern:** `/{origin}/{seo-product-slug}-{random-id-a}-{random-id-b}` (`random-id-a` and `random-id-b` are cryptographically random non-sequential 64-bit numeric strings; zero incremental IDs anywhere). Optional UI click-attribution query params (`src`, `pos`, `ref_surface`) are strictly non-sensitive analytics context and ignored for authorization or pricing.
  * Viewing a product detail page or gender catalog facet records a lightweight first-party anonymized page-impression event (`surface`, `gender_category`, `product_id`, `occurred_at`) powering `FR-17` analytics at $0 cost.
  * Archived/soft-deleted products are hidden from public listings; direct visits return an explicit `Unavailable / Archived` state while preserving historical order receipts.
* **Acceptance Criteria:**
  * **Given** a Visitor opens `/catalog?gender=men&origin=local&sizeEu=42&inStockOnly=true`, **When** the catalog loads, **Then** only active in-stock local men's shoes with `EU 42` variants render with integer `Rp` pricing and active filter chips.
  * **Given** a client increments the trailing digits of a valid product URL by `+1`, **When** requesting that URL, **Then** the server returns `404 Not Found` and exposes no other product record.

### `FR-02` Quick-Complete Search Recommendations & Categorized Search Results
* **Priority:** `P0` | **Actors:** Visitor, Customer
* **Inputs & Validation:** Search input `q` (`1`–`80` chars, trimmed, parameterized query; triggers suggestions after `>= 2` chars with `250ms` debounce) plus combinable category filter params (`gender`, `origin`, `brand`, `sizeEu`, `priceMin`, `priceMax`, `minRating`, `inStockOnly`, `sort`).
* **Business Rules:** Autocomplete returns up to `8` ranked recommendations grouped into matching shoes (thumbnail, brand, gender badge, integer `Rp` price), brands, and gender/origin shortcuts, navigable via `ArrowDown`/`ArrowUp`/`Enter`/`Escape`. Submitting search routes to `/catalog?q=...` with all category filters active.
* **Acceptance Criteria:**
  * **Given** a Visitor types `"comp"` into the header search bar, **When** `250ms` elapses, **Then** matching Compass shoes, brand matches, and gender shortcuts render in a keyboard-navigable dropdown.
  * **Given** a Visitor searches `"runner"` and applies `Gender: Women` + `Origin: Imported`, **When** filters apply, **Then** only imported women's shoes matching `"runner"` render and persist across page refresh.

### `FR-03` Customer Registration, Multi-Channel OTP & Mandatory Versioned T&C Agreement
* **Priority:** `P0` | **Actors:** Visitor -> Customer
* **Inputs & Validation:** `fullName` (`2`–`80` chars), `email` (RFC valid, unique, lowercase), `phone` (Indonesian mobile `+628...` or `08...`, normalized to `+628...`, `10`–`15` digits, unique), `otpChannel` (`email` | `sms` | `whatsapp`), `acceptedTerms` (required boolean strictly `true`, unchecked by default).
* **Business Rules:**
  * Server rejects registration with `422` if `acceptedTerms !== true`, persisting `terms_version` (`v1.0`) and `accepted_at` UTC timestamp.
  * Generates a cryptographically random `6-digit` numeric OTP valid for `5 minutes`, stored hashed server-side; resend cooldown `60s`, max `5` sends per phone/email/IP per hour.
  * **Zero-Cost Delivery:** `email` sends via local/sandbox mail adapter; `sms` and `whatsapp` deliver through a simulated delivery adapter inspectable in a local dev/sandbox inbox banner/endpoint (disabled in live prod until a V2 provider is wired).
* **Acceptance Criteria:**
  * **Given** a Visitor leaves Terms & Conditions unchecked, **When** submitting the form (or sending `acceptedTerms: false`), **Then** client validation blocks submit and the API returns `422`.
  * **Given** a Visitor checks T&C, selects `whatsapp` (or `email`/`sms`), and enters the valid `6-digit` OTP within `5 minutes`, **When** verifying, **Then** the account activates, `terms_version` and `accepted_at` persist, and PIN setup begins.

### `FR-04` Customer Authentication — Modern Hashing, 6-Digit PIN, WebAuthn/Passkeys & `30-Day` Dormant Email Double Verification
* **Priority:** `P0` | **Actors:** Customer
* **Inputs & Validation:** `pin` (exactly `6` numeric digits `^\d{6}$`, rejecting trivial patterns `000000`, `123456`, `654321`), optional WebAuthn Passkey payload, `6-digit` Email OTP when dormant gate triggers.
* **Business Rules:**
  * **Modern Hashing:** Passwords, 6-digit PINs, OTP codes, and recovery codes use memory-hard salted hashing (Argon2id-class; exact parameters locked in Pass 3 `Architecture.md`).
  * **Lockout Rule:** `5` consecutive failed PIN attempts lock PIN login for **`15 minutes`** (`423 Locked` with countdown), with OTP-based PIN reset recovery.
  * **WebAuthn/Passkeys:** Browser biometric login offered once after initial login on supported devices (dismissible and manageable in Settings).
  * **`30-Day` Dormant-Account Email Double Verification (Edge-Case Guardrail):** Activity is defined strictly by the customer's latest authenticated session timestamp (`last_active_at`). Because Customer sessions slide for `7 days`, any returning shopper whose `NOW() - last_active_at >= 30 days` MUST pass their normal PIN or Passkey **and** complete a mandatory **Email OTP double-verification challenge** before a new session cookie is issued.
  * **Step-Up Auth:** Modifying PIN, email, phone, revoking another device, exporting personal data, or requesting account deletion requires fresh PIN, Passkey, or OTP verification within the last `5 minutes`.
* **Acceptance Criteria:**
  * **Given** a Customer fails PIN entry `5` consecutive times, **When** attempting a 6th login within `15 minutes`, **Then** the server returns `423 Locked` with remaining seconds and OTP recovery CTA.
  * **Given** a Customer's `last_active_at` is `31 days` ago, **When** they enter their correct 6-digit PIN (or Passkey), **Then** the server withholds the full session (`202` dormant challenge), sends a `6-digit` Email OTP, and issues the authenticated session only after valid Email OTP verification.

### `FR-05` Staff (`Ordinary Admin`, `Admin Manager`, `Developer`) Auth, Google Authenticator (TOTP), Idle Timeouts & Live Presence
* **Priority:** `P0` | **Actors:** Ordinary Admin, Admin Manager, Developer
* **Inputs & Validation:** `email`, `password` (`>= 12` chars with upper, lower, digit, symbol), one-time email verification token, `6-digit` Google Authenticator TOTP code (`±1` 30-second window) or single-use `8-char` backup recovery code.
* **Business Rules:**
  * Staff onboarding requires one-time `24-hour` email verification, password creation, Google Authenticator QR/manual TOTP setup, verification of `1` valid TOTP code, and acknowledgement of `8` single-use hashed backup codes before accessing `/admin` or `/dev`.
  * Every subsequent staff login requires valid credentials + valid TOTP (or unused backup code) with 30-second replay prevention.
  * **Enforced Server-Side Idle Session Timeouts:**
    * `Ordinary Admin`: **`30 minutes`** inactivity timeout (2-minute warning modal at `28:00`).
    * `Admin Manager`: **`30 minutes`** inactivity timeout (2-minute warning modal at `28:00`).
    * `Developer`: **`15 minutes`** inactivity timeout (2-minute warning modal at `13:00`).
    * Expiry revokes the server session (`401`), logs `SESSION_IDLE_TIMEOUT`, clears client drafts, marks presence `offline`, and redirects to login.
  * **Live Online Presence Heartbeat:** Active authenticated staff sessions emit heartbeats every `60 seconds` updating `last_seen_at` and `presence_status` (`online` when `<= 90s`, `idle` during warning, `offline` on logout/timeout).
* **Acceptance Criteria:**
  * **Given** a newly created Ordinary Admin has not finished email verification + TOTP setup, **When** visiting `/admin/dashboard`, **Then** access is blocked (`403`) and redirected strictly to onboarding.
  * **Given** an authenticated Admin Manager is inactive for `28 minutes`, **When** `28:00` is reached, **Then** the `2-minute` warning modal appears; if ignored through `30:00`, the server revokes the session, marks presence `offline`, logs `SESSION_IDLE_TIMEOUT`, and returns `401`.

### `FR-06` Refresh-Safe Active Session & Work-in-Progress Persistence
* **Priority:** `P0` | **Actors:** Customer, Ordinary Admin, Admin Manager, Developer
* **Inputs & Validation:** Active authenticated session cookie + scoped non-sensitive draft payloads.
* **Business Rules:**
  * Browser reload (`F5` / tab refresh) during an active session MUST preserve: (a) authenticated route without flashing `/login`, (b) Customer cart, item notes, checkout address/courier/coupon selections, active search/category filters, and unsent chat composer text, and (c) Staff unsaved Add/Edit Product form values, report/analytics date/category filters, and unsent chat reply drafts.
  * Client draft storage MUST NEVER store passwords, PINs, OTPs, TOTP codes/secrets, session tokens, or payment secrets. Drafts purge immediately upon submit, explicit cancel/reset, logout, remote revocation, idle timeout, or unrecoverable `401`.
* **Acceptance Criteria:**
  * **Given** an Ordinary Admin has filled 6 fields in `Add New Product` and refreshes the page within their active session, **When** the page reloads, **Then** the session remains authenticated and all 6 non-sensitive field values restore intact; **When** they log out or time out, **Then** the draft clears immediately.

### `FR-07` Light/Dark Appearance (All Roles), Customer Profile, Map Pinpoint Addresses, Attached Payments & Device History
* **Priority:** `P1` | **Actors:** Customer (Full Settings), Ordinary Admin / Admin Manager / Developer (Theme & Own Session View)
* **Inputs & Validation:**
  * Appearance (All Authenticated Roles + Visitor local pref): `theme` (`light` | `dark` | `system`).
  * Customer Profile: `fullName`, `email` (re-verification on change), `phone` (OTP re-verification on change), optional avatar (`JPG`/`PNG`/`WEBP`, `<= 2MB`).
  * Customer Address: `label`, `recipientName`, `recipientPhone`, `province` (standardized Indonesian province list linked to `FR-17` regional analytics), `city`, `district`, `postalCode` (`5` digits), `streetAddress`, `latitude` (`-11.0` to `6.5`), `longitude` (`95.0` to `141.5`), `isDefault`.
* **Business Rules:**
  * Persistent Light/Dark/System theme toggle on both Customer storefront and Admin/Manager/Developer consoles with zero flash-of-wrong-theme and WCAG AA contrast.
  * Free open-source interactive map with click/drag pin placement; masked attached payment references (`GoPay •••• 4821`, `BCA VA Alias`) with unlink support; Device Login History (`DD Mon YYYY, HH:MM WIB`) with `Revoke Device` and `Sign Out All Other Devices` (step-up auth required).
* **Acceptance Criteria:**
  * **Given** an Admin Manager switches the admin topbar theme to `Dark`, **When** refreshing `/admin/dashboard` or opening `/admin/analytics`, **Then** Dark mode persists across all staff routes with zero light-flash and `0` WCAG AA contrast failures.
  * **Given** a Customer revokes another active device from Login History, **When** that revoked device calls any API, **Then** the server returns `401 Unauthorized` immediately.

### `FR-08` Cart Management & Single Non-Stackable Discount Coupon Engine
* **Priority:** `P0` | **Actors:** Customer (Cart/Apply), Ordinary Admin & Admin Manager (Coupon CRUD)
* **Inputs & Validation:** `variantId` (non-sequential), `quantity` (`1`–`10`, capped by `stock_available`), `itemNote` (`0`–`200` chars), `couponCode` (`3`–`32` uppercase alphanumeric/dash).
* **Business Rules:**
  * Direct add/increment/decrement/remove on Cart and Checkout pages with instant `IDR` recalculation.
  * Maximum `1` coupon per order (applying a new valid coupon replaces the previous one). Server enforces active status, `starts_at`/`expires_at`, `min_order_idr`, `discount_type` (`percentage` + `max_discount_idr` OR `fixed_idr`), eligible `brand`/`origin`/`gender`, `per_user_limit`, and `global_usage_limit`, showing human-readable T&C before apply.
  * Expired/cancelled unpaid orders atomically restore coupon quota. Staff Coupon CRUD enforces `TypedConfirmCrudModal` typing `Coupon Code`, exposes category filters, and logs audit diffs.
* **Acceptance Criteria:**
  * **Given** a Customer applies a coupon requiring `Rp 500.000` minimum on a `Rp 350.000` cart, **When** validated, **Then** the server returns `422` citing the exact unmet term and leaves totals unchanged.
  * **Given** an Ordinary Admin edits coupon `ALPHA10`, **When** clicking Save, **Then** zero writes fire until `ALPHA10` is typed inside `TypedConfirmCrudModal`.

### `FR-09` Checkout, Developer-Configured Tax & Service Charges, Indonesian Sandbox Payments & Accessible Swipe-to-Confirm
* **Priority:** `P0` | **Actors:** Customer
* **Inputs & Validation:** `addressId`, `courierServiceId`, `paymentChannel` (`gopay` | `ovo` | `dana` | `va_bca` | `va_bni` | `va_bri` | `va_mandiri` | `va_permata` | `qris` | `alfamart` | `indomaret`), optional `couponCode`, optional item `notes`, required `Idempotency-Key` header.
* **Business Rules:**
  * **Exact Integer `IDR` Pricing Formula (Authoritative Server Calculation — Locked Order):**
    1. `merchandiseSubtotal` = `SUM(effective_unit_price_idr * qty)` *(applying active Flash Sale price from `FR-22` if live)*
    2. `discountAmount` = validated single coupon discount (`<= merchandiseSubtotal`)
    3. `netMerchandise` = `merchandiseSubtotal - discountAmount`
    4. `shippingFee` = selected courier tier rate (untaxed, `FR-11`)
    5. `serviceChargeAmount` = Developer-configured flat `Rp` or `ROUND(netMerchandise * rate)` (if enabled)
    6. `taxableBase` = `netMerchandise + (serviceChargeTaxable ? serviceChargeAmount : 0)`
    7. `taxAmount` = `ROUND(taxableBase * taxRate)` when tax-exclusive (or extracted display line when tax-inclusive)
    8. `totalExactPayment` = `netMerchandise + shippingFee + serviceChargeAmount + (taxMode === 'exclusive' ? taxAmount : 0)`
  * **Order-Time Snapshotting:** Persists `tax_rate`, `tax_mode`, `tax_amount`, `service_charge_type`, `service_charge_value`, `service_charge_amount`, `shipping_fee`, `coupon_code`, `shipping_province`, shipping contact details, and unit prices on order creation.
  * **Accessible Swipe-to-Proceed:** Presents a `Swipe to Confirm & Pay` slider displaying the exact `Rp` total alongside an accessible click/keyboard confirmation control (`Space`/`Enter` or `Confirm Order`).
  * **Atomic `30-Minute` Stock Hold & Idempotency:** Row-locked ACID transaction verifies `stock_available >= qty`, reserves stock, consumes coupon quota, creates `Pending Payment` order (`payment_expires_at = NOW() + 30m`), and renders the `Sandbox Mode` payment view (`GoPay`/`OVO`/`DANA`, non-sequential Bank VA, dynamic `QRIS`, or `Alfamart`/`Indomaret` OTC code). Duplicate `Idempotency-Key` calls return the original order without double-reserving.
* **Acceptance Criteria:**
  * **Given** `1` pair of `EU 42` remains and two Customers submit Checkout simultaneously, **When** both transactions run, **Then** exactly `1` returns `201` and the second returns `409 Conflict` with `0` negative inventory.
  * **Given** a sandbox payment callback fires twice for the same order, **When** processed, **Then** the order transitions `Pending Payment -> Paid` once (`200`) with zero duplicate stock deduction.

### `FR-10` Order Tracking, History Filtering, Unpaid Auto-Cancel, Fulfillment State Machine, Printable Shipping Labels & Audited Order-Details Contact View
* **Priority:** `P0` | **Actors:** Customer, Ordinary Admin, Admin Manager
* **Inputs & Validation:** Customer filters: status tab (`all` | `ongoing` | `succeed` | `cancelled`), `paymentChannel`, `dateRange`, `q`. Staff transitions: `targetStatus`, `trackingNumber` (`AWB/resi`, `6`–`40` alphanumeric chars, mandatory for `Shipped`), optional `cancelReason`.
* **Business Rules:**
  * **Order State Machine:** `Pending Payment` -> `Paid` OR `Cancelled` (manual or `30m` unpaid auto-cancel restoring stock & coupon quota); `Paid` -> `Packing` -> `Shipped` (requires courier + AWB) -> `Delivered`; `Paid`/`Packing` -> `Cancelled` -> `Refunded`.
  * **Customer Tab Mapping:** `All`; `On-Going` (`Pending Payment`, `Paid`, `Packing`, `Shipped`, active Return/Exchange); `Succeed` (`Delivered`, completed exchange); `Cancelled` (`Cancelled`, `Refunded`).
  * **Order-Details Contact Visibility & Quiet Audit (Edge-Case Guardrail):** Both `Ordinary Admin` and `Admin Manager` can view unmasked shipping contact details (**recipient name, email, phone number, street address, province/city/postal code, and delivery map pin**) inside individual Order Details (`/admin/orders/:orderToken`) and **Printable Shipping Labels / Packing Slips** strictly for fulfillment. Every staff view of Order Details silently appends an immutable `ORDER_PII_VIEWED` audit event (zero modal friction), while bulk CSV/PDF exports remain strictly blocked (`403`) for Ordinary Admin (`FR-18`).
  * Every staff status override or cancellation requires `TypedConfirmCrudModal` typing `Order Lookup Code` and writes an immutable order audit record.
* **Acceptance Criteria:**
  * **Given** an Ordinary Admin opens `/admin/orders/:orderToken` and clicks `Print Shipping Label`, **When** rendered, **Then** recipient name, email, phone, full address, courier service, AWB, and itemized shoe SKUs display cleanly formatted with `DD Mon YYYY` dates, and `ORDER_PII_VIEWED` is silently recorded in the Developer audit log.
  * **Given** a `Pending Payment` order exceeds `30 minutes` unpaid, **When** expiry runs, **Then** status transitions to `Cancelled` and variant stock + coupon quota restore atomically.

### `FR-11` Editable Indonesian Shipping Courier Catalog & Isolated Shipping Adapter
* **Priority:** `P0` | **Actors:** Ordinary Admin & Admin Manager (CRUD), Customer (Selection)
* **Inputs & Validation:** `courierName`, `courierCode` (unique slug), `isActive`, `serviceTiers[]` (`tierName`, `pricingMode`: `flat_idr` | `per_kg_idr`, `baseRateIdr >= 0`, `etaMinDays`/`etaMaxDays`), optional `trackingUrlTemplate` (`https://...{awb}`).
* **Business Rules:** Seeded at $0 cost with **JNE** (`REG`, `YES`), **SiCepat** (`REG`, `BEST`), **J&T Express** (`EZ`), and **AnterAja** (`Regular`, `Next Day`). Every create/edit/deactivate requires `TypedConfirmCrudModal` typing `Courier Code` and writes an audit diff; isolated behind a shipping adapter interface for future V2 live courier API swap.
* **Acceptance Criteria:**
  * **Given** an Admin edits `JNE REG` from `Rp 15.000` to `Rp 18.000` and confirms typing `JNE` in `TypedConfirmCrudModal`, **When** a Customer starts a new Checkout, **Then** `JNE REG` displays `Rp 18.000` while historical orders keep `Rp 15.000`.

### `FR-12` Verified-Buyer 5-Star Product Reviews & Aggregate Totals
* **Priority:** `P1` | **Actors:** Customer (Create), All Roles (Read)
* **Inputs & Validation:** `orderId`, `productId`, `rating` (`1`–`5` integer), `comment` (`5`–`1000` chars), optional up to `3` photos (`JPG`/`PNG`/`WEBP`, `<= 2MB` each).
* **Business Rules:** Only Customers with a `Delivered` order containing that product may submit `1` review per `(orderId, productId)`. Atomically updates `rating_avg` and `rating_count` and displays `Verified Purchase` badge + `DD Mon YYYY` date.
* **Acceptance Criteria:**
  * **Given** a Customer without a `Delivered` order for Product X posts a review, **When** processed, **Then** the API returns `403 Forbidden`.
  * **Given** a verified buyer submits a `5`-star review, **When** a Visitor views that product, **Then** total review count increments by `1`, average recalculates, and the review date renders as `DD Mon YYYY`.

### `FR-13` Customer Returns, Refunds & Shoe-Size Exchanges (`7-Day` Window)
* **Priority:** `P1` | **Actors:** Customer (Request), Ordinary Admin & Admin Manager (Process)
* **Inputs & Validation:** `orderId`, `orderItemId`, `requestType` (`refund` | `size_exchange`), `reason` (`10`–`500` chars), `requestedVariantId` (required for `size_exchange`), optional `1`–`3` proof photos (`JPG`/`PNG`/`WEBP`, `<= 2MB`).
* **Business Rules:** Strictly eligible within `7 days` of `delivered_at` for unworn shoes in original box; max `1` active request per order item. `size_exchange` approval atomically reserves `1` unit of `requestedVariantId` (`409` if out of stock), tracks return AWB, restocks original variant when approved restockable, and records replacement AWB. Every staff decision requires `TypedConfirmCrudModal` typing `Return Request Code` and logs an order/return audit diff.
* **Acceptance Criteria:**
  * **Given** an order delivered `8 days` ago, **When** requesting a return/exchange, **Then** UI disables the CTA and the API returns `422`.
  * **Given** an Ordinary Admin approves a `size_exchange` via `TypedConfirmCrudModal`, **When** confirmed, **Then** the requested shoe size reserves atomically and Customer tracking updates immediately.

### `FR-14` Customer Help & Support Center (`/help`)
* **Priority:** `P1` | **Actors:** Visitor, Customer
* **Inputs & Validation:** FAQ search `q` (`0`–`80` chars), FAQ category (`all` | `sizing` | `orders_shipping` | `payments_coupons` | `returns_exchanges` | `account_security`); Customer Support Inquiry form: `category`, optional `orderLookupCode`, `subject` (`5`–`120` chars), `message` (`15`–`2000` chars).
* **Business Rules:** Searchable, filterable FAQ accordion articles covering EU/US/UK/CM sizing, Indonesian couriers, sandbox payment rails & 30-min expiry, coupon T&C, 7-day returns/exchanges, PIN/Passkey/30-day dormant security, support hours (`WIB`), and T&C/Privacy links. Authenticated Customers can submit structured support tickets (non-sequential ID, `DD Mon YYYY` date) or launch live chat (`FR-15`).
* **Acceptance Criteria:**
  * **Given** a Visitor opens `/help` and filters by `Returns & Exchanges`, **When** applied, **Then** only matching FAQ articles render.
  * **Given** an authenticated Customer submits a support ticket, **When** saved, **Then** a ticket confirmation with non-sequential ID and `DD Mon YYYY` date appears in Support History.

### `FR-15` Live Customer–Admin Product & Support Chat with Per-Message Named Admin Attribution
* **Priority:** `P0` | **Actors:** Customer, Ordinary Admin, Admin Manager
* **Inputs & Validation:** Thread creation: `topic` (`product_inquiry` | `order_support` | `general_help`), optional `productId` or `orderLookupCode`, `body` (`1`–`1500` chars), optional `1` image (`JPG`/`PNG`/`WEBP`, `<= 2MB`). Admin inbox filters: `status` (`open` | `waiting_customer` | `resolved`), `topic`, `assignedAdminId`, `q`.
* **Business Rules:**
  * Customers start/resume chat from any Product Detail page (attaching a read-only product context card) or from `/help` and `/chat`.
  * Both `Ordinary Admin` and `Admin Manager` access `/admin/chats`, filter conversations, and reply.
  * **Per-Message Named Admin Attribution & Active Responder Header:** Every staff message persists and displays `sender_display_name` and role badge on every bubble (e.g., `Budi Santoso · Staff · 20 Dec 2026, 18:15 WIB`). Multi-staff handoffs preserve each exact author's name per message, and the chat header displays currently active replying staff based on `FR-05` presence. Customers can access strictly their own threads (Anti-IDOR `403`/`404`).
* **Acceptance Criteria:**
  * **Given** Ordinary Admin `"Budi Santoso"` replies to a Customer thread and Admin Manager `"Rina Putri"` follows up, **When** the Customer views the thread, **Then** message 1 displays `"Budi Santoso"`, message 2 displays `"Rina Putri"`, and the header reflects active responding staff.
  * **Given** Customer B requests `GET /api/chats/:customerAThreadId`, **When** processed, **Then** the server returns `403` or `404`.

### `FR-16` Admin Operations Dashboard Overview (Order Status Dropdown, Low-Stock Alerts & Manager-Only Online Staff List)
* **Priority:** `P0` | **Actors:** Ordinary Admin, Admin Manager
* **Inputs & Validation:** `orderStatusBucket` dropdown enum (`active_all` | `not_processed` | `pending_payment` | `packing` | `shipping` | `refund_exchange_active` | `delivered` | `cancelled`), optional quick search `q`.
* **Business Rules:**
  * **Selectable Order Status Quick-Tracker Dropdown** with live count badges switches the dashboard queue across all operational buckets without cluttering the viewport.
  * Displays quick operational summary cards (Today's Orders, Unprocessed Orders Alert, Active Returns Alert, Low-Stock SKUs `<= 5`, Unread Customer Chats) with `DD Mon YYYY` dates.
  * **Online Staff / Admins List (Strictly `Admin Manager` & `Developer`):** Lists live staff presence (`displayName`, `roleTier`, `statusBadge`, `lastSeenAt` in `DD Mon YYYY, HH:MM WIB`, active chats count). Omitted in UI and returns `403 Forbidden` from `GET /api/admin/staff/online` for `Ordinary Admin`.
* **Acceptance Criteria:**
  * **Given** an Ordinary Admin opens `/admin/dashboard` and selects `Not Processed Orders`, **When** selected, **Then** the queue filters to `Paid` unshipped orders and `GET /api/admin/staff/online` returns `403`.
  * **Given** an Admin Manager opens `/admin/dashboard`, **When** loaded, **Then** both the Order Status Dropdown and the live Online Staff list render accurately.

### `FR-17` Dedicated Full E-Commerce Analytics Page (`/admin/analytics` — Strictly `Admin Manager` & `Developer`)
* **Priority:** `P0` | **Actors:** Admin Manager, Developer *(Ordinary Admin -> `403 Forbidden`)*
* **Inputs & Validation:** Global filter bar: `startDate`, `endDate` (max `365 days`, displayed as `DD Mon YYYY`), `gender`, `origin`, `brand`, `province`, `paymentChannel`.
* **Business Rules:** Dedicated standalone page rendering chart types matched to each shoe e-commerce dimension:
  1. **Revenue Growth (Gross vs. Net IDR & Period % Delta):** Multi-Series Line/Area Chart.
  2. **Regions Shipped / Ordered (Indonesian Province Categories):** Horizontal Sorted Bar Chart (Top 10 Provinces + Other Indonesia, toggleable by Order Count or Net `IDR`).
  3. **Top Products Overall & Per Category (`Gender`/`Origin`/`Brand`):** Horizontal Ranked Bar Chart + Tabular Metric Rail.
  4. **Men / Women / Unisex / Kids Webpage Interactions & Funnel:** Grouped Bar Chart (`Views` -> `Add-to-Cart` -> `Paid Orders`) + Donut Chart (gender interaction share).
  5. **Page Impressions / Unique Visitors vs. Conversion Rate:** Combo Dual-Axis Bar + Line Chart.
  6. **Payment Methods Often Used (`GoPay`, `OVO`, `DANA`, `Bank VA`, `QRIS`, `Minimarket`):** Donut/Pie Chart with count, `%`, and `Rp` legend.
  7. **Brand Origin Split & EU Size Demand (`EU 35`–`EU 48`):** Donut Chart (`Local` vs. `Imported`) + Vertical Column Histogram.
  8. **Order Status / Return Health & Coupon AOV Impact:** Stacked Bar Chart (over time) + Clustered Bar Chart (Coupon vs. Non-Coupon AOV).
* **Acceptance Criteria:**
  * **Given** an Ordinary Admin navigates to `/admin/analytics` or calls `GET /api/admin/analytics/*`, **When** handled, **Then** the route guard blocks access and the API returns `403 Forbidden`.
  * **Given** an Admin Manager filters by `Origin: Local` and `Gender: Men`, **When** applied, **Then** all charts recalculate from snapshotted orders and first-party impressions with `DD Mon YYYY` labels and `Rp` totals.

### `FR-18` Date-Range Sales Report Generation & Export (`/admin/reports` — Strictly `Admin Manager` & `Developer`)
* **Priority:** `P0` | **Actors:** Admin Manager, Developer *(Ordinary Admin -> `403 Forbidden`)*
* **Inputs & Validation:** `startDate`, `endDate` (`<= 365 days`), optional category filters (`origin`, `gender`, `paymentChannel`, `orderStatus`, `province`), export format (`csv` | `pdf`).
* **Business Rules:** Generates reconciled summary KPIs and itemized order lines strictly from snapshotted order records within WIB (`UTC+7`) day boundaries, displaying `DD Mon YYYY` dates and read-only active Developer Tax/Service Charge rates. Every export appends an immutable `REPORT_GENERATED` audit record.
* **Acceptance Criteria:**
  * **Given** an Ordinary Admin requests `/admin/reports` or `POST /api/admin/reports/export`, **When** processed, **Then** the server returns `403 Forbidden`.
  * **Given** an Admin Manager exports a 30-day CSV or PDF report, **When** complete, **Then** totals reconcile `100%` with persisted snapshotted orders and `REPORT_GENERATED` is recorded in the audit log.

### `FR-19` Admin Product, Variant, Order, Coupon & Courier Management — Placeholder Form, Universal Filtering, Typed Double-Confirmation & Soft-Delete
* **Priority:** `P0` | **Actors:** Ordinary Admin, Admin Manager
* **Inputs & Validation:**
  * **Add/Edit Product Form Placeholders (Required on Every Field):** Product Name (`"e.g., Compass Gazelle Low Black White"`), Brand (`"Select or enter brand, e.g., Compass / Nike"`), Brand Origin (`Local` | `Imported`), Gender (`Men` | `Women` | `Unisex` | `Kids`), SKU Base Code (`"e.g., CMP-GZL-LW-BW"`), Description (`"Material, sole type, fit guidance, box contents..."`), Weight grams (`"e.g., 950"`), Variant Colorway (`"e.g., Black/White"`), EU Size (`"e.g., 42"`), Price IDR (`"e.g., 438000"`), Stock (`"e.g., 25"`), Low-Stock Threshold (`"e.g., 5"`), Images (`1`–`6`, `JPG`/`PNG`/`WEBP`, `<= 3MB`, MIME + magic-byte validated).
  * **Universal Admin Page Filters:** Mandatory URL-synced category filters + search on `/admin/products`, `/admin/orders`, `/admin/returns`, `/admin/coupons`, `/admin/couriers`, `/admin/chats`, `/admin/promos`, `/admin/staff`, and all audit pages.
* **Business Rules:** Every write passes `TypedConfirmCrudModal` and logs a before/after audit diff. Ordered products are soft-deleted (`archived_at`), never hard-deleted.
* **Acceptance Criteria:**
  * **Given** an Ordinary Admin submits `Add New Product`, **When** clicking Save, **Then** every input displays an instructional placeholder, unsaved non-sensitive values persist on active-session refresh, and zero API writes execute until `SKU Base Code` is typed in `TypedConfirmCrudModal`.

### `FR-20` Admin Manager Scoped Governance & Developer Full Governance (Accounts, Fees & Immutable Audit Logs)
* **Priority:** `P0` | **Actors:** Admin Manager (Scoped), Developer (Full)
* **Inputs & Validation:**
  * **Admin Manager Staff Management (`/admin/staff`):** Create, Edit, Suspend, Reactivate, or Reset TOTP strictly for `ordinary_admin` accounts (filtered by `Role Tier`, `Status`, `Online Presence`, search). Every mutation enforces `TypedConfirmCrudModal` typing target `Staff Email` and writes to the **Developer-only Admin Account Audit History**.
  * **Admin Manager Scoped Audit Pages (`/admin/audit/orders`, `/admin/audit/products`):** Filtered read-only immutable before/after diffs (`DD Mon YYYY, HH:MM WIB`).
  * **Developer Account Lifecycle (`/dev/admins`):** Full Create/Edit/Suspend/Reactivate/Reset TOTP for both `ordinary_admin` and `admin_manager` accounts. Initial Developer account bootstrapped strictly via secure server-side CLI/seed.
  * **Developer Tax & Service Charge Config (`/dev/fees`):** `taxEnabled`, `taxRatePercent` (`0`–`50`, seeded `11`), `taxMode` (`exclusive` | `inclusive`), `serviceChargeEnabled`, `serviceChargeType` (`flat_idr` | `percentage`), `serviceChargeValue`, `serviceChargeLabel`, `serviceChargeTaxable`, `changeReason` (requires `TypedConfirmCrudModal` typing `CONFIRM-FEES`).
  * **Developer Full Audit Log (`/dev/audit`):** Strictly append-only (`INSERT` + `SELECT` only) covering every platform event including `ACCOUNT_*`, `ORDER_PII_VIEWED`, `PII_ACCESS_*`, `REPORT_GENERATED`, `PRODUCT_*`, `ORDER_*`, `RETURN_*`, `PROMO_*`, `CSV_IMPORT_*`, `FEE_CONFIG_UPDATED`, and `SESSION_IDLE_TIMEOUT`.
* **Acceptance Criteria:**
  * **Given** an Admin Manager suspends an Ordinary Admin via `TypedConfirmCrudModal`, **When** confirmed, **Then** the Ordinary Admin's active sessions revoke immediately and `ACCOUNT_SUSPENDED` is written to the Developer-only audit log; **When** that Admin Manager tries to edit a peer `admin_manager` or view `/dev/audit`, **Then** the server returns `403 Forbidden`.
  * **Given** a Developer updates Tax (PPN) or Service Charge via `CONFIRM-FEES`, **When** saved, **Then** new Customer checkouts use the updated rates, historical orders preserve snapshotted values, and `FEE_CONFIG_UPDATED` logs exact before/after diffs.

### `FR-21` Customer Wishlist / Favorites & Back-in-Stock Size Alerts
* **Priority:** `P1` | **Actors:** Customer, System
* **Inputs & Validation:** `productId` (wishlist toggle), `variantId` (back-in-stock subscription for `stock_available === 0`).
* **Business Rules:** Customers can save/remove shoes to `/wishlist` (with quick `Move to Cart`). For out-of-stock EU sizes, Customers can subscribe to a `Notify Me When Back in Stock` alert; when an Admin updates that variant's `stock_available` from `0` to `> 0`, the system triggers a one-time sandbox email + in-app notification (`FR-26`) and clears the subscription.
* **Acceptance Criteria:**
  * **Given** a Customer subscribes to a back-in-stock alert for `EU 42` (`stock = 0`), **When** an Admin restocks `EU 42` to `10` pairs, **Then** the Customer receives an in-app notification bell item and sandbox email alert automatically.

### `FR-22` Scheduled Flash Sales & Homepage Promo Banners (`/admin/promos` — `Admin Manager` & `Developer`)
* **Priority:** `P1` | **Actors:** Admin Manager, Developer *(Ordinary Admin -> `403`)*
* **Inputs & Validation:** `promoSlug`, `title`, `bannerImage` (`<= 3MB`), `targetUrl`, `startsAt` / `endsAt` (`WIB` schedule, `startsAt < endsAt`), `discountType` (`percentage` | `fixed_idr`), `discountValue`, `productIds[]`, `isActive`.
* **Business Rules:** Active scheduled flash sales automatically display countdown badges (`DD Mon YYYY` / `HH:MM:SS`) on homepage banners, catalog cards, and product detail pages, apply discounted unit pricing in `FR-09`, and automatically revert to regular variant prices at `endsAt`. All mutations enforce `TypedConfirmCrudModal` typing `promoSlug` and log audit diffs.
* **Acceptance Criteria:**
  * **Given** an Admin Manager schedules a Flash Sale ending at `18:00 WIB`, **When** `18:01 WIB` passes, **Then** the storefront banner deactivates and checkout reverts automatically to standard variant `IDR` pricing.

### `FR-23` Bulk CSV Product/Stock Import & Low-Stock Threshold Alerts (`<= 5` Pairs Default)
* **Priority:** `P1` | **Actors:** Ordinary Admin, Admin Manager
* **Inputs & Validation:** CSV upload (`<= 5MB`, max `1,000` rows per batch) matching downloadable template columns; per-variant `low_stock_threshold` integer (default `5`, editable `>= 0`).
* **Business Rules:**
  * Uploading a CSV executes a **dry-run validation preview** highlighting exact row-level errors (invalid gender, negative price, duplicate SKU) before allowing commit.
  * Committing a valid CSV batch runs inside an atomic transaction, requires `TypedConfirmCrudModal` typing `IMPORT-CSV`, and logs a `CSV_IMPORT_COMMITTED` audit entry.
  * Whenever any active variant's `stock_available <= low_stock_threshold` (default `<= 5`), it surfaces in the Dashboard Low-Stock Alert card, `/admin/products?stockStatus=low`, and triggers a staff notification bell item (`FR-26`).
* **Acceptance Criteria:**
  * **Given** an Admin uploads a CSV with `1` malformed row, **When** previewing the dry-run, **Then** the UI flags the exact row/column error and blocks commit until fixed; with a valid CSV, zero rows write until `IMPORT-CSV` is typed in `TypedConfirmCrudModal`.

### `FR-24` Read-Only Developer Customer PII Vault & Triple-Confirmation Break-Glass Toggle
* **Priority:** `P0` | **Actors:** Developer (Read-Only), Admin Manager (Request / Time-Boxed Read-Only) *(Ordinary Admin -> `403`)*
* **Inputs & Validation:** Manager access request: `scope` (`single_customer` | `full_directory`), optional `customerId` (required for `single_customer`), `reason` (`15`–`500` chars), `durationMinutes` (default `60`, max `240`). Developer toggle ON requires: `GRANT-PII-ACCESS` typed token + fresh unused `6-digit` Google Authenticator TOTP code.
* **Business Rules:**
  * **Strict Read-Only Invariant:** Developer can view full non-credential customer information (full name, unmasked email & phone, saved addresses + map coordinates, T&C version/timestamp, device/login history, order/return/chat/support history, `last_active_at`) at `/dev/customers`, but **CANNOT edit, update, or delete any customer data** (`403`/`405` on any write route). Secret credentials (password/PIN hashes, OTPs, TOTP secrets, Passkey private keys, raw payment data) are excluded from every response.
  * **Default Masking & Break-Glass Toggle:** Outside Order Details fulfillment (`FR-10`), customer contact data is masked for Admin Manager and blocked (`403`) for Ordinary Admin. Only Developer can toggle read-only PII Vault access **ON** for an Admin Manager via **Triple Confirmation** (Step 1 Preview -> Step 2 Type `GRANT-PII-ACCESS` -> Step 3 Fresh TOTP).
  * **Auto-Expiry, Instant Revoke & Read-Audit:** Access auto-expires at `expires_at` (default `1 hour` single-customer, max `4 hours` full directory) and can be toggled **OFF** immediately by Developer. Every request, grant, revocation, expiry, and **each customer record viewed while unlocked** writes an immutable Developer-only audit record (`PII_ACCESS_REQUESTED`, `PII_ACCESS_GRANTED`, `PII_RECORD_VIEWED`, `PII_ACCESS_REVOKED`).
* **Acceptance Criteria:**
  * **Given** a Developer opens `/dev/customers/:customerId`, **When** inspecting the page or sending `PATCH /api/dev/customers/:customerId`, **Then** full non-credential data renders read-only, zero edit controls exist, and any mutation API call returns `403`/`405`.
  * **Given** an Admin Manager requests `single_customer` PII access, **When** the Developer completes all 3 steps (Preview + `GRANT-PII-ACCESS` + live TOTP), **Then** the Admin Manager gains read-only access for `1 hour` with every view logged as `PII_RECORD_VIEWED`; **When** Developer toggles OFF, **Then** the Manager's next request immediately returns `403`.

### `FR-25` Customer Self-Service Data Export & Anonymizing Account Deletion Request
* **Priority:** `P1` | **Actors:** Customer
* **Inputs & Validation:** Step-up verification (fresh PIN, Passkey, or OTP within `5 minutes`); export format (`json` | `csv`); deletion confirmation checkbox + typed `DELETE-MY-ACCOUNT`.
* **Business Rules:**
  * **Data Export:** Allows Customers to download their personal profile, saved addresses, order summaries, reviews, and support tickets (rate-limited to `1` export per `24 hours`).
  * **Anonymizing Deletion with Active-Order Guardrail (Edge-Case Guardrail):** If the Customer has any `On-Going` order (`Pending Payment`, `Paid`, `Packing`, `Shipped`) or open `7-day` return/exchange request, the server blocks deletion (`409 Conflict`) and lists the blocking active order/return codes. When clear, deletion revokes all sessions, **anonymizes personal identifiers** (`fullName` -> `"Deleted User"`, scrambled non-contact email/phone, wipes saved addresses/map pins/Passkeys/PIN), and preserves anonymized historical financial/tax order rows (honoring the non-hard-delete invariant).
* **Acceptance Criteria:**
  * **Given** a Customer has a `Shipped` order and requests account deletion, **When** submitted, **Then** the server returns `409 Conflict` citing the active order and leaves the account intact.
  * **Given** a Customer with no active orders/returns completes step-up auth and confirms deletion, **When** processed, **Then** all sessions revoke, PII fields anonymize, and historical Admin sales reports retain accurate financial totals.

### `FR-26` In-App Notification Center (Bell Icon) & Security Event Sandbox Email Alerts
* **Priority:** `P1` | **Actors:** Customer, Ordinary Admin, Admin Manager, Developer
* **Inputs & Validation:** Notification list pagination, `markAsRead` (`single` | `all`).
* **Business Rules:**
  * Header **Bell Icon** displays unread count badge and dropdown feed formatted in `DD Mon YYYY, HH:MM WIB`:
    * **Customer:** Order Paid/Shipped/Delivered, Chat Reply (with Admin display name), Back-in-Stock Size Alert, Return/Exchange Status Update.
    * **Staff (`Ordinary Admin` & `Admin Manager`):** New Paid Order, Low-Stock SKU (`<= 5`), Active Return/Exchange Request, Unread Customer Chat.
    * **Developer:** New Admin Manager PII Access Request, Tax/Service Charge Updated, PII Access Toggled, Staff Idle Timeout Summary.
  * **Automatic Security-Event Sandbox Email Alerts:** Dispatches sandbox email alerts automatically upon Customer **new-device login**, **PIN/email/phone change**, **Developer Tax/Service Charge edit**, and **Developer PII access toggle**.
* **Acceptance Criteria:**
  * **Given** an Admin marks a Customer's order as `Shipped`, **When** the Customer loads any page, **Then** their header Bell Icon unread count increments by `1` and clicking the notification navigates directly to `/orders/:orderToken`.

---

## 6. Screen Inventory, Surface Mode & UI State Matrix

Every screen MUST implement all **6 mandatory UI states**: `Populated`, fixed-height `Loading` skeletons (preventing CLS), `Empty`, `Validation Error`, `API Error` (with retry), and `Permission Guard` (zero-flash redirect or explicit `403` panel), plus standardized `DD Mon YYYY` date rendering.

| Route Pattern | Purpose | Surface Mode | Populated | Loading (Fixed-Height) | Empty | Validation Error | API Error | Permission Guard |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| `/` | Storefront home: Flash Sale hero banner, gender cards, local & imported rails, quick search | `Persuade` | Promo banner, brand strip, gender tiles, top-rated grid | Banner + 8 card skeletons | "Catalog seeding soon" CTA | Search char limit hint | Retry banner per shelf | Public (all roles) |
| `/catalog` & `/search` | Filterable shoe catalog & categorized search results (`gender`, `origin`, `brand`, `size`, `price`, `rating`, `inStock`, `onSale`, `sort`) | `Persuade` | Paginated shoe cards, active filter chips, ratings | Filter rail + 12 card skeletons | "No shoes match filters" + Reset CTA | Invalid price range inline hint | Retry catalog fetch banner | Public (all roles) |
| `/:origin/:slug-:idA-:idB` | Product detail: gallery, size guide, variant selector, Wishlist / Back-in-Stock CTA, reviews (`DD Mon YYYY`), Add to Cart, Ask Staff Chat | `Persuade` | Gallery, variant picker, Rp price, 5-star reviews | Image + meta + review skeletons | "No reviews yet" / "Out of stock" + Notify CTA | "Select a shoe size first" | 404 or Retry panel | Public; Cart/Chat/Wishlist prompt Customer login |
| `/help` | Customer Help & Support Center: categorized searchable FAQ, sizing/return guides, support inquiry form | `Operate` | Filterable FAQ accordions, support form, Chat CTA | FAQ & form skeletons | "No FAQ articles match search" | Missing subject/message inline errors | Retry FAQ/submit banner | FAQ public; Support ticket requires Customer login |
| `/chat` & `/wishlist` | Customer live named-admin chat + saved Wishlist items | `Operate` | Named chat bubbles, active responder bar, wishlist grid | Thread / card skeletons | "Start a chat" / "No saved shoes yet" | Empty message / oversized image | Retry send / fetch banner | Customer only (`401` Visitor; `403` Staff) |
| `/register`, `/login`, `/verify-otp` | Customer registration (T&C + OTP channel), PIN/Passkey login, `30-day` dormant Email OTP challenge | `Operate` | Focused auth card + sandbox OTP helper badge | Button spinner + locked fields | N/A (form state) | Per-field inline errors + lockout timer | Banner error + retry | Logged-in users redirect by role |
| `/cart` & `/checkout` | Cart qty/notes/coupon + Address map, courier, fee breakdown, Indonesian payment rails, swipe-to-confirm | `Operate` | Item rows, full `Rp` breakdown, payment selector, swipe bar | Row, summary & payment skeletons | "Your bag is empty" / "Add delivery address" | Qty/coupon T&C / missing selection errors | Stock `409` or retry banner | Customer only (`401` Visitor; `403` Staff) |
| `/pay/:orderToken` | Sandbox payment confirmation (`GoPay`/`OVO`/`DANA`/`VA`/`QRIS`/`Alfamart`/`Indomaret`) | `Operate` | Payment code/QR + `30:00` countdown + simulate pay | Payment instruction skeleton | Expired payment state | Invalid action notice | Retry status check | Order owner Customer only (Anti-IDOR) |
| `/orders` & `/orders/:orderToken` | Filtered order history (`All`/`On-Going`/`Succeed`/`Cancelled`), tracking, receipt, review & return modals | `Operate` | Tabbed order cards (`DD Mon YYYY`), timeline, AWB, receipt | Order card / timeline skeletons | "No orders match filters" + Shop CTA | Review/return errors + 7-day lock | Retry order fetch | Order owner Customer only (Anti-IDOR) |
| `/settings/*` | Profile, Map Pinpoint Addresses, Light/Dark Appearance, Attached Payments, Device History, Data Export & Deletion | `Operate` | Tabbed settings panels, map canvas, device table, privacy tools | Form / map / table skeletons | "No saved addresses" / "No linked methods" | Coord/phone/PIN errors + active-order `409` | Retry save alert | Customer only (`403` Staff) |
| `/admin/login`, `/admin/verify`, `/admin/totp-setup` | Staff onboarding (email verify + Google Authenticator QR/backup codes) & TOTP login | `Operate` | Auth card, QR canvas, backup codes modal | Locked submit + QR skeleton | N/A (form state) | Invalid TOTP / weak password | Auth error + rate-limit banner | Unauthenticated or pending Staff only |
| `/admin/dashboard` | Operations overview: Order Status Dropdown, Low-Stock Alerts, KPIs, Notification Bell, Theme Toggle, Manager-only Online Staff list | `Operate` | Status dropdown, order queue, KPIs (+ Online Staff for Manager) | Fixed-height KPI, queue & staff skeletons | "No orders in selected bucket" | Invalid filter state | Retry dashboard banner | TOTP-verified Ordinary Admin & Admin Manager (`30m` idle); Online Staff hidden for Ordinary Admin |
| `/admin/analytics` & `/admin/promos` | Dedicated full multi-chart Analytics page + Scheduled Flash Sales & Promo Banners | `Operate` | Multi-chart suite + promo scheduler + `TypedConfirmCrudModal` | Fixed-height chart & table skeletons | "No data in selected filters" | Invalid date span / overlapping promo | Retry per-chart banner | **Admin Manager & Developer ONLY** (`403` Ordinary Admin) |
| `/admin/reports` | Filtered date-range sales report preview (`DD Mon YYYY`) + CSV/PDF export + read-only fee rates | `Operate` | Reconciled summary table + export triggers | Summary + table skeletons | "No orders in selected date range" | `startDate > endDate` or `> 365d` | Export failed + retry | **Admin Manager & Developer ONLY** (`403` Ordinary Admin) |
| `/admin/products`, `/admin/orders`, `/admin/couriers`, `/admin/coupons`, `/admin/returns`, `/admin/chats` | Operational CRUD tables (universal category filtering, placeholder Add Product draft form, Bulk CSV Import, Printable Shipping Label + unmasked Order-Details contact, named-admin chat inbox, `TypedConfirmCrudModal`) | `Operate` | Filterable tables, draft-safe forms, label print view, modals | Fixed-height table & form skeletons | "No records match filters" + Reset CTA | Per-field inline + CSV dry-run + token mismatch | Save failure preserves draft + retry | TOTP-verified Ordinary Admin & Admin Manager (`403` others) |
| `/admin/staff`, `/admin/audit/orders`, `/admin/audit/products` | Manager Ordinary Admin lifecycle + Scoped immutable Orders & Products Audit History | `Operate` | Filtered staff table, online badges, audit diffs (`DD Mon YYYY, HH:MM WIB`) | Table & diff skeletons | "No records match filters" | Duplicate email / token mismatch | Retry panel | **Admin Manager & Developer ONLY** (`403` Ordinary Admin) |
| `/dev/admins`, `/dev/fees`, `/dev/customers`, `/dev/audit` | Developer governance: all staff tiers, Tax (PPN) & Service Charge (`CONFIRM-FEES`), **Read-Only Customer PII Vault + Triple-Confirmation Toggle**, full immutable audit trail | `Operate` | Staff table, fee form, read-only PII vault + toggle, full diff log | Table & diff skeletons | "No records match filters" | Invalid rate/token/TOTP mismatch | Retry panel | TOTP-verified **Developer ONLY** (`15m` idle; `/dev/customers` temp read-only for Admin Manager ONLY when toggled ON) |

---

## 7. Non-Functional Requirements (`NFR-01`–`NFR-04`)

### `NFR-01` Performance
* Desktop Storefront Largest Contentful Paint (LCP) `< 2.0s` on production preview builds; Cumulative Layout Shift (CLS) `< 0.05` across all `Persuade` and `Operate` screens via fixed-height skeletons and explicit image/chart dimensions.
* Quick-complete search autocomplete API `p95 < 200ms`; standard catalog, chat, notification, and CRUD APIs `p95 < 350ms`; full analytics aggregation `p95 < 800ms`; date-range sales report export (`<= 10,000` rows) `< 5s`.

### `NFR-02` Accessibility
* Conform to **WCAG 2.1 Level AA** across both Light and Dark themes on Customer Storefront **and** Admin/Manager/Developer consoles (`0` critical or serious `axe-core` violations).
* Full keyboard operability (`Tab`, `Enter`, `Space`, `Escape`, arrow navigation on search autocomplete, dropdowns, and menus), visible `:focus-visible` rings, accessible click/keyboard alternative for Checkout swipe-to-confirm, accessible text/table data summaries paired with analytics charts, and full `prefers-reduced-motion: reduce` support.

### `NFR-03` Security & Runtime Web Hardening
* **Credentials, Hashing & PII Encryption:** Memory-hard salted hashing (Argon2id-class) for passwords, 6-digit PINs, OTPs, and TOTP backup codes; authenticated encryption at rest (AEAD / AES-256-GCM) for sensitive PII fields and TOTP secrets; `HttpOnly` + `Secure` + `SameSite=Lax` (Customer) / `SameSite=Strict` (Staff) cookies; server-enforced idle timeouts (`30m` Ordinary Admin & Admin Manager, `15m` Developer), `30-day` dormant Email OTP double verification, and remote device revocation.
* **5-Role RBAC, Read-Only PII Vault & Anti-Escalation:** Server strictly enforces tier boundaries (Ordinary Admin blocked from Manager endpoints & bulk exports; Admin Manager blocked from `admin_manager`/`developer` accounts & `/dev/*`; Developer & unlocked Admin Manager strictly read-only on Customer PII Vault; Customers isolated to own resources).
* **ACID & Idempotency:** Transactional row-level locking on variant stock holds, coupon quotas, bulk CSV commits, and size-exchange allocations; mandatory `Idempotency-Key` enforcement on checkout submission, payment callbacks, and refund/exchange transitions.
* **CSRF, CORS & Anti-Scraping Rate Limiting:** CSRF token or strict `Origin`/`Referer` verification on all cookie-authenticated mutations; explicit CORS origin allowlist (never `*` with `credentials: true`); per-IP and per-account rate limits on login, PIN attempts, OTP sends, TOTP verify, public catalog/product URLs, search autocomplete, chat messages, support tickets, data exports (`1/24h`), and checkout writes; baseline security headers (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, strict `Content-Security-Policy`).
* **Two-Layer Zero-Trust URL Invariants:**
  * *Layer 1 (Non-Sequential Identifiers):* Every primary/public entity (`User`, `Staff`, `Product`, `Variant`, `Order`, `Coupon`, `Promo`, `Address`, `Review`, `Return`, `Courier`, `ChatThread`, `ChatMessage`, `SupportTicket`, `Notification`, `AuditLog`) uses high-entropy cryptographically random non-sequential IDs; sequential integers are never exposed.
  * *Layer 2 (Auth & Anti-IDOR):* Never trust URL query or path parameters (`?userId=`, `?role=`, `?price=`, `?src=`) for identity, role, or pricing; derive identity strictly from server-verified sessions and enforce row-level ownership/RBAC checks on every `:id` / `:token` endpoint.
* **Upload Safety:** Validate product, avatar, review, chat, promo banner, CSV, and return-proof uploads by allowlisted MIME types, magic bytes, file size caps, and randomized non-executable filenames.
* **Secrets & Two-Checkpoint Audit:** Zero-Real-Secret local dev (persistent throwaway dummy `.env` + `.env.example` + fail-fast schema env validation with zero secret fallbacks); 4-Layer Secrets Shield (`gitleaks` pre-commit/CI, Trivy zero `CRITICAL` CVE/secret/misconfig); Two-Checkpoint Security Audits (Stage 2B Checkpoint A on High/Med app logic + Post-Stage 3 Checkpoint B on High/Med DevOps/CI/Infra) tracked strictly in git-ignored `docs/THREAT_MODEL.md`.

### `NFR-04` Portability, Rollback & Observability (Calibrated in Pass 2.5)
* Expose `/healthz` (liveness) and `/readyz` (dependency readiness) endpoints with graceful `SIGTERM` drain (`15s`).
* Enforce backward-compatible expand-and-contract database migrations enabling **fast image rollback (`< 2 minutes`)** and verified database backup/restore drills (`RPO <= 24h`, `RTO <= 30m` for lean tiers, refined in Pass 2.5).
* Structured JSON logging with automatic redaction (`password`, `pin`, `otp`, `totp`, `token`, `authorization`, `cookie`, `DATABASE_URL`) plus tier-matched error alerting calibrated to the Pass 2.5 Deployment Tier.

---

## 8. Confirmed Decisions & Seed Baseline

All Pass 1 open questions are resolved (`0` open questions remaining):

1. **Tax & Service Charge Calculation Order (Locked):** Single coupon discount applies to merchandise subtotal first; `Service Charge` adds as its own itemized line; `Tax (PPN)` calculates on `netMerchandise` (plus `Service Charge` only if Developer enables `serviceChargeTaxable = true`); shipping fee is untaxed.
2. **Confirmation Friction (Locked):** Every privileged CRUD mutation enforces `TypedConfirmCrudModal` (2-step diff + typed token); toggling Admin Manager PII Vault access ON (`FR-24`) enforces **Triple Confirmation** (Preview + `GRANT-PII-ACCESS` + fresh Google Authenticator TOTP).
3. **Security & Operational Thresholds (Locked):** Customer PIN `6 digits` (`5` tries -> `15m` lockout); Dormant-account Email OTP double verification at **`30 days`** (`last_active_at`); Idle timeouts **`30m`** (Ordinary Admin & Admin Manager) and **`15m`** (Developer); Unpaid order & stock hold **`30m`**; Return/size-exchange window **`7 days`**; Low-stock alert default **`<= 5` pairs**; PII Vault break-glass default **`1 hour` single-customer** (max **`4 hours`** full directory); Data export rate limit **`1 / 24h`**.
4. **Seeded Sandbox Demo Personas ($0 Local/Staging Seed):** `1` Developer, `1` Admin Manager (TOTP-verified), `2` Ordinary Admins (`1` TOTP-verified, `1` pending onboarding), `2` Customers (with orders across all status buckets, sample named-staff chat threads, support tickets, wishlist items, and notifications), `14+` familiar local & imported shoe products across `Men`, `Women`, `Unisex`, and `Kids`, `4` Indonesian couriers (`JNE`, `SiCepat`, `J&T Express`, `AnterAja`), `3` discount coupons, `1` active Flash Sale promo, and seeded historical orders/impressions across Indonesian provinces so Analytics charts populate realistically on Day 1.