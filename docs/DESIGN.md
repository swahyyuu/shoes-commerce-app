# Visual Systems & Motion Design Contract (DESIGN): Alpha Universal Sneakers

- **Status:** Locked V1.0 Kickoff Baseline (Immutable after Stage 2)
- **Version:** 1.0.0
- **Animation Stack:** Motion (`motiondivision/ai-kit`) + CSS Custom Properties (`transform`/`opacity` only)
- **Reference Sources:** Curated composition references stored in `docs/references/` for Stage 0C (`figcraft` MCP) — mapped strictly in Section 8
- **Linked Specs:** `docs/PRD.md`, `docs/Architecture.md`, `docs/stories.md`, `docs/PLAN.md`, `docs/releases/`, `CHANGELOG.md`

---

## 1. Visual Direction & Layout Architecture

### 1.1 Aesthetic Mood & Dual-Mode Adaptive Density
**Alpha Universal Sneakers** pairs **Clean Technical Retail** with curated editorial sneaker composition from `docs/references/`:
* **Storefront (`Persuade` Routes — `/`, `/catalog`, `/search`, `/:origin/:slug-:idA-:idB`):** Warm, gallery-lit editorial rhythm anchored on soft cream (`#FFFAF3`) and champagne (`#FFF2DB`) surfaces with hairline `1px` borders, generous breathing room, `1:1` studio sneaker frames, and Signal Crimson (`#F62440`) focal accents.
* **Commerce & Staff Operations (`Operate` Routes — `/cart`, `/checkout`, `/orders`, `/settings/*`, `/help`, `/chat`, `/admin/*`, `/dev/*`):** Swiss-grid compact-medium density prioritizing scannable `tabular-nums` data, crisp `1px` structural dividers, zero decorative clutter, and high-trust operational controls.
* **Theme Polarity:** **Light-first default** (respecting OS `System` preference) with full **Warm Obsidian / Espresso Dark Mode parity** across both Customer Storefront and all Admin / Manager / Developer consoles. Theme initializes synchronously before first paint to prevent flash-of-wrong-theme.

### 1.2 Breakpoints, Grid System & Spacing Scale
* **Base Unit:** Strict `4px` spacing scale (`4`, `8`, `12`, `16`, `20`, `24`, `32`, `40`, `48`, `64`, `80`, `96` px).
* **Target Verification Viewports:** Desktop `1440×900` and Mobile `390×844`.
* **Container Widths:**
  * Storefront max container: `1320px` (centered, `24px` desktop side padding, `16px` mobile side padding).
  * Admin / Manager / Developer workspace: Fluid up to `1600px` main canvas beside the collapsible left sidebar.
* **Grid Specification:**
  * **Desktop (`>= 1024px`):** `12` columns, `24px` gutter (`16px` gutter inside dense Ops tables/KPI strips).
  * **Tablet (`768px–1023px`):** `8` columns, `20px` gutter.
  * **Mobile (`< 768px`):** `4` columns, `16px` gutter.

### 1.3 Chrome & Page Architecture Blueprints
* **Storefront Adaptive Floating Pill Navbar (`7A`):**
  * Floating pill container (`max-width: 1240px`, `height: 60px` desktop / `52px` mobile, `margin-top: 16px`, `border-radius: 9999px`).
  * **Top-of-Hero (`/` unscrolled):** Subtle frosted warm glass (`backdrop-filter: blur(12px)`) with guaranteed contrast scrim behind brand/nav text.
  * **Scrolled & All Internal Pages:** Solid `--bg-canvas` (`#FFFAF3` Light / `#15110F` Dark) pill with `1px solid var(--border-subtle)` and soft ambient shadow.
  * **Slots (Desktop):** Left: compact geometric `AUS` monogram + `Alpha Universal Sneakers` wordmark. Center: `Home`, `Catalog`, `Men`, `Women`, `Unisex`, `Kids`. Right: Quick-Complete Search trigger (`⌘K` / icon), Wishlist Heart, Notification Bell (unread dot), Cart Badge, Theme Toggle, Account Menu.
  * **Mobile (`390×844`, `20A`):** Compact top floating pill (`AUS` mark, Search icon, Cart Badge, Hamburger Drawer trigger opening a full-height slide-over menu housing Categories, Wishlist, Account, Help, and Theme Toggle).
* **Storefront 4-Column Footer (`10A`):**
  * Anchored on `--bg-surface` with `1px solid var(--border-subtle)` top hairline, 4 desktop columns collapsing to stacked 1-column accordions on mobile:
    1. **Brand & Store Info:** `AUS` mark, single-merchant Indonesia shipping promise, WIB support hours, social links.
    2. **Shop Categories:** `Local Brands`, `Imported Brands`, `Men`, `Women`, `Unisex`, `Kids`, `Flash Sales`.
    3. **Customer Care & Legal:** `Help & Support (/help)`, `Size Guide (EU/US/UK/CM)`, `7-Day Returns & Exchanges`, `Terms & Conditions`, `Privacy Policy`.
    4. **Indonesian Payments & Couriers:** Monochrome typographic pill badges (`GoPay`, `OVO`, `DANA`, `Bank VA`, `QRIS`, `Alfamart`, `Indomaret` + `JNE`, `SiCepat`, `J&T Express`, `AnterAja`).
* **Product Detail Hybrid Stage (`8A`):**
  * Above the fold: Left/Center (`7 cols`) studio sneaker stage on `--bg-surface` with subtle oversized brand watermark (`opacity: 0.06`, `pointer-events: none`), primary angled shoe photo, and bottom horizontal thumbnail angle strip with `2px` Crimson active underline. Right (`5 cols`) sticky specification & purchase rail (`Local`/`Imported` + Gender badges, Model Title, tabular `Rp` price, `★` rating anchor, `EU` size grid + `US`/`UK`/`CM` Size Guide modal trigger, live stock / Low-Stock indicator, Back-in-Stock Alert toggle, `Add to Cart`, Wishlist Heart, and `Ask Staff About This Shoe` chat button). Below the fold: full shoe specs, shipping estimator, and Verified 5-Star Reviews + star distribution.
* **Admin & Manager Console Shell:**
  * Collapsible left sidebar (`240px` expanded / `72px` icon-only collapsed on desktop; slide-over drawer on mobile `390px`) with role-gated navigation items (Ordinary Admin sees Dashboard, Orders, Products, Returns, Coupons, Couriers, Chats; Admin Manager additionally sees Analytics, Reports, Staff, Order Audit, Product Audit) and a `"View Storefront ↗"` link pinned to the sidebar footer.
  * Sticky `64px` topbar: Page title, global `⌘K` search bar, Notification Bell, Light/Dark Theme toggle, Staff avatar + role badge (`Staff` / `Manager`).
* **Developer Governance Distinction (`14A`):**
  * `/dev/*` routes render a crisp `2px solid #F62440` top viewport accent bar and an explicit **`DEV GOVERNANCE`** pill badge beside the topbar identity chip so privileged PII/Fee controls are never mistaken for routine store ops.
* **Admin Orders Hybrid Triage (`9A`):**
  * `/admin/orders` pairs a filterable master table + KPI strip with a **`480px` right slide-over preview drawer** (displaying order status, courier/AWB, unmasked shipping contact details, itemized breakdown, timeline, and `Open Full Order →`).
  * `/admin/orders/:orderToken` renders a dedicated 2-column layout (`8 cols` main: Order Items + `Create Shipping Label`, snapshotted Order Summary including Service Charge & Tax/PPN, Timeline; `4 cols` right rail: Customer Notes, unmasked Contact & Shipping Address + `View Map` pinpoint trigger).
* **Dedicated Full Analytics Layout (`/admin/analytics` — Manager & Developer Only):**
  * Top global filter bar (date range `DD Mon YYYY`, Gender, Origin, Brand, Province, Payment Rail) -> 4-card KPI strip -> 2-column responsive chart grid: Row 1 (`8 cols` Revenue Growth Line/Area + `4 cols` Payment Methods Donut), Row 2 (`6 cols` Indonesian Regions Horizontal Bar + `6 cols` Top Products Ranked Bar & Metric Rail), Row 3 (`7 cols` Gender Interactions Grouped Bar & Funnel + `5 cols` Gender Share & Local/Imported Donuts), Row 4 (`7 cols` Impressions vs. Conversion Combo Chart + `5 cols` EU Size Demand Histogram), Row 5 (`6 cols` Order/Return Status Stacked Bar + `6 cols` Coupon AOV Clustered Bar). Every KPI card and chart header carries an **`(i)` info tooltip**.
* **Auth Screens (`14A`):**
  * Desktop split card (`max-width: 960px`, 50/50 split: left warm editorial sneaker panel on `--bg-surface` with brand trust points; right focused auth form on `--bg-elevated`), collapsing to a single clean centered form card on mobile (`< 768px`).

---

## 2. Color & Semantic Token Palette (WCAG AA Verified)

Pure `#000000` and pure `#FFFFFF` are **prohibited** as page or card surfaces. Every text/surface pairing meets WCAG 2.1 AA (`>= 7:1` primary ink, `>= 4.5:1` secondary/muted ink and button labels, `>= 3:1` UI borders/large icons).

> **WCAG AA Crimson Calibration:** Because white ink directly on `#F62440` measures `~4.0:1` (below `4.5:1` for normal body/button text), `#F62440` is locked as the exact brand accent token (`--brand-primary`: borders, icons, map pin, focal chart series, active tabs, large display markers), while solid white-text primary CTA buttons and text links use its WCAG AA companion **`--brand-primary-aa`** (`#C41630` in Light mode, `~6.0:1` against `#FFFDF9`; `#FF5C72` for text links on `#15110F` Dark canvas, `~6.3:1`, and `#C41630` button fill with `#FAF2E8` text, `~5.4:1`).

### 2.1 Surface, Text, Border & Brand Tokens

| Token | Light Mode (`Default`) | Dark Mode (`Warm Obsidian`) | Usage & Contrast Note |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#FFFAF3` | `#15110F` | Primary page canvas (exact brand warm cream / warm obsidian) |
| `--bg-surface` | `#FFF2DB` | `#1E1815` | Sidebar, footer, product image studio frames, secondary bands |
| `--bg-elevated` | `#FFFDF9` | `#28201C` | Raised cards, drawers, modals, popovers, dropdown menus |
| `--bg-muted` | `#FFE5BF` | `#332924` | Hover washes, active filter chips, swipe track fill, KPI icon wells |
| `--border-subtle` | `#EFE0C9` | `#3A2F29` | Hairline `1px` card dividers, table row lines, sidebar edge |
| `--border-strong` | `#D7BE9A` | `#54453D` | Input borders, interactive card hover outlines, active controls |
| `--text-primary` | `#1F1612` | `#FAF2E8` | Headings, primary data, tabular `Rp` totals (`> 15:1` AAA) |
| `--text-secondary` | `#59483D` | `#D6C6B8` | Body prose, descriptions, table subtitles (`> 7.8:1` AAA) |
| `--text-muted` | `#725F52` | `#A89587` | Captions, placeholders, metadata, chart axis labels (`> 5.2:1` AA) |
| `--text-on-brand` | `#FFFDF9` | `#FAF2E8` | Button text on `--brand-primary-aa` (`>= 5.4:1` AA) |
| `--brand-primary` | `#F62440` | `#F62440` | Brand mark, active indicator, map pin, focal chart series, large accents |
| `--brand-primary-aa` | `#C41630` | `#C41630` *(fill)* / `#FF5C72` *(link text)* | Small-text primary CTA fill & text links (WCAG AA verified) |
| `--brand-primary-hover` | `#A81228` | `#D91B36` | Hover state for primary buttons |
| `--brand-soft` | `#FDE7EA` | `#3A171D` | Soft crimson tint for active sidebar items & high-risk banners |
| `--focus-ring` | `#C41630` | `#FF5C72` | Keyboard `:focus-visible` `2px` outline with `2px` offset |

### 2.2 Semantic Status & Badge Tokens

| Semantic Role | Light Ink / Fill | Dark Ink / Fill | Mapped Domain States |
| :--- | :--- | :--- | :--- |
| **Success (`--status-success`)** | `#166534` on `#DCFCE7` | `#86EFAC` on `#143322` | `Paid`, `Delivered`, `Succeed`, `Online`, `Verified Purchase`, `+Δ%` |
| **Warning (`--status-warning`)** | `#92400E` on `#FEF3C7` | `#FCD34D` on `#3A2A10` | `Pending Payment`, `Not Processed`, `Low Stock (<=5)`, `Idle`, `Idle Warning` |
| **Info (`--status-info`)** | `#1E40AF` on `#DBEAFE` | `#93C5FD` on `#172844` | `Packing`, `Shipped`, `Exchange In Progress`, `Sandbox Mode` |
| **Danger (`--status-danger`)** | `#9F1239` on `#FFE4E6` | `#FDA4AF` on `#3D1620` | `Cancelled`, `Refunded`, `Suspended`, `Out of Stock`, `Locked (423)`, `PII Grant` |
| **Neutral (`--status-neutral`)** | `#473D36` on `#F3E8D8` | `#C7B8AC` on `#2E2622` | `Archived`, `Offline`, `Resolved`, `Draft` |

### 2.3 Warm Editorial Multi-Series Analytics Chart Palette (`11A`)
Ordered for distinct luminance steps across Light and Dark modes (never rely on color alone — pair with direct labels or legends):
1. **Series 1 (Focal / Primary):** `--chart-1: #F62440` *(Signal Crimson — Net Revenue, Top Rank, GoPay)*
2. **Series 2 (Warm Terracotta):** `--chart-2: #D95D39` *(Light)* / `#F07855` *(Dark)*
3. **Series 3 (Amber Gold):** `--chart-3: #C98212` *(Light)* / `#F2B441` *(Dark)*
4. **Series 4 (Deep Sage Teal):** `--chart-4: #1F7A6E` *(Light)* / `#3BB5A4` *(Dark)*
5. **Series 5 (Warm Slate Indigo):** `--chart-5: #4A5B7C` *(Light)* / `#8299C4` *(Dark)*
6. **Series 6 (Muted Plum / Secondary):** `--chart-6: #8C4A63` *(Light)* / `#C47B97` *(Dark)*
* **Gridlines & Zero-Lines:** `1px dashed var(--border-subtle)`; chart tooltips render on `--bg-elevated` with `1px solid var(--border-strong)`.

---

## 3. Typography & Hierarchy Scale (`12A`)

### 3.1 Font Families
* **Display & Headings (`--font-display`):** `'Plus Jakarta Sans', system-ui, -apple-system, sans-serif` (weights `600`, `700`, `800`).
* **UI & Body (`--font-sans`):** `'Inter', system-ui, -apple-system, sans-serif` (weights `400`, `500`, `600`).
* **Numeric & Technical (`--font-mono`):** `'JetBrains Mono', ui-monospace, SFMono-Regular, monospace` (weights `400`, `500`, `600`).

### 3.2 Type Scale

| Level | Font Family | Desktop Size / Line-Height | Mobile Size / Line-Height | Weight | Letter-Spacing | Usage |
| :--- | :--- | :--- | :--- | :---: | :---: | :--- |
| **Hero Display** | `Plus Jakarta Sans` | `56px` / `60px` | `36px` / `40px` | `800` | `-0.03em` | `/` Hero drop headline only |
| **H1 (Page Title)** | `Plus Jakarta Sans` | `32px` / `40px` | `24px` / `32px` | `700` | `-0.02em` | Product title, section banners, Admin page titles |
| **H2 (Section)** | `Plus Jakarta Sans` | `24px` / `32px` | `20px` / `28px` | `700` | `-0.015em` | Storefront shelf headings, Analytics section headers |
| **H3 (Card / Modal)** | `Plus Jakarta Sans` | `18px` / `24px` | `16px` / `22px` | `600` | `-0.01em` | Card titles, drawer headers, confirmation modal titles |
| **H4 (Subhead / KPI)** | `Plus Jakarta Sans` | `15px` / `22px` | `14px` / `20px` | `600` | `0em` | Filter group titles, sidebar section headers |
| **Body** | `Inter` | `15px` / `24px` | `14px` / `22px` | `400` | `0em` | Descriptions, reviews, Help FAQs, chat messages |
| **Body-SM / Table** | `Inter` | `13px` / `20px` | `13px` / `20px` | `400–500` | `0em` | Dense Ops tables, form labels, filter pills, tooltips |
| **Caption / Micro** | `Inter` | `12px` / `16px` | `12px` / `16px` | `500` | `0.02em` | Status pills, `Local`/`Imported` tags, `DD Mon YYYY` meta |
| **Numeric / Code** | `JetBrains Mono` | `13px–28px` / `1.2` | `13px–24px` / `1.2` | `500–600` | `-0.01em` | `Rp` currency, SKUs, AWBs, timers, chart ticks, audit tokens |

### 3.3 Strict Formatting Invariants
* **Tabular Numerals (`font-variant-numeric: tabular-nums`):** Mandatory on all `Rp` prices (integer-only Indonesian dot-separated formatting, e.g., `Rp 438.000`), KPI counters, percentages, countdown timers (`29:54`), table numeric columns, and chart axes so values never jitter horizontally.
* **Standardized Date Format (`DD Mon YYYY`):** Mandatory across every Customer, Admin, Manager, and Developer view (e.g., **`20 Dec 2026`**; **`20 Dec 2026, 18:51 WIB`** for chat bubbles, tracking timelines, idle modals, and audit rows). Numeric-only dates (`20/12/2026`, `12/20/2026`) are banned.

---

## 4. Component Anatomy & Elevation Rules

### 4.1 Corner Radii & Hairline Elevation
* **Radii:** `--radius-sm: 6px` (micro badges, checkboxes), `--radius-md: 8px` (inputs, buttons, table toolbars), `--radius-lg: 12px` (cards, charts, map frame, chat bubbles), `--radius-xl: 16px` (modals, drawers, hero banner), `--radius-full: 9999px` (floating pill navbar, filter pills, status chips, swipe thumb, avatars).
* **Border-First Elevation:** Cards and panels rely on `1px solid var(--border-subtle)` + subtle surface stepping (`--bg-canvas` -> `--bg-surface` -> `--bg-elevated`). Shadows are reserved strictly for floating overlays:
  * `--shadow-float`: `0 8px 24px -6px rgba(31, 22, 18, 0.10)` (floating navbar, dropdowns, tooltips)
  * `--shadow-modal`: `0 20px 48px -12px rgba(31, 22, 18, 0.22)` (modals, slide-over drawers)

### 4.2 Core Component Specifications
* **Buttons (`height: 40px` standard, `36px` dense Ops, `48px` primary checkout CTA; `--radius-md`):**
  * **Primary:** `--brand-primary-aa` fill, `--text-on-brand` ink, `600` weight, hover `--brand-primary-hover`.
  * **Secondary:** `--bg-surface` fill, `1px solid var(--border-strong)`, `--text-primary` ink, hover `--bg-muted`.
  * **Ghost:** Transparent fill, `--text-secondary` ink, hover `--bg-muted`.
  * **Destructive:** `--status-danger` solid fill (`#9F1239` Light / `#BE123C` Dark) with light ink for final confirmed archive/cancel/suspend steps.
* **Inputs & Placeholder Discipline:** `40px` height (`min-height: 96px` textareas), `--bg-elevated` fill, `1px solid var(--border-strong)`, focus `2px solid var(--focus-ring)`. Every Admin Add/Edit Product input displays an explicit instructional placeholder (`--text-muted`, never substituting for a visible `<label>`).
* **Clean Studio Product Card (`15A`, `19A`):**
  * Outer container: `--bg-elevated`, `1px solid var(--border-subtle)`, `--radius-lg`, padding `12px`.
  * Image frame: strict **`1:1` square aspect ratio**, `--bg-surface` (`#FFF2DB` Light / `#1E1815` Dark), `--radius-md`, top-left micro-pill (`Local` / `Imported` + Gender), subtle top-right Wishlist heart on hover/focus.
  * Body: 2-line clamped model title (`H4`), colorway swatch dots (max `4` + `+N`), tabular `Rp` price, compact `★ 4.9 (124)` rating.
* **Tables & Filter Bars (`Operate`):**
  * Top sticky filter bar: search input + category select dropdowns + date-range picker (`DD Mon YYYY`) + active removable filter chips + `Reset Filters` button.
  * Rows: `48px` height (`56px` when showing shoe thumbnail), `1px solid var(--border-subtle)` horizontal dividers only (zero vertical cell borders), hover tint `--bg-surface`, zero zebra striping.
* **Analytics & Dashboard `(i)` Info Tooltips (`13A`):**
  * Compact `18px` circular info icon button (`aria-label="About [Section Name]"`) placed directly beside every `/admin/analytics` chart/section heading and every `/admin/dashboard` KPI title.
  * Popover (`max-width: 280px`, `--bg-elevated`, `1px solid var(--border-strong)`, `--shadow-float`, `--radius-md`, padding `12px`) containing 3 short lines: **Metric description**, **Formula / data source**, and **Active WIB filter scope**.
  * Opens on hover, keyboard focus (`Tab` / dismiss `Escape`), **and click/tap** (touch-friendly on `390px` viewports), with automatic viewport collision flipping.
* **Checkout Swipe-to-Confirm & Accessible Fallback (`13A`):**
  * Full-width track (`height: 52px`, `--bg-muted` fill, `1px solid var(--border-strong)`, `--radius-full`) displaying centered `Swipe to Confirm · Rp X.XXX.XXX` and a `44px` circular Crimson (`#F62440`) draggable thumb with arrow glyph.
  * Releasing below `85%` width springs cleanly back to `0%`; crossing `>= 85%` locks into submitting state.
  * Paired visibly on **all viewports** with a clean adjacent **`Confirm Order`** keyboard/click button (`Enter` / `Space`) for desktop and assistive-technology parity.
* **Tiered-Risk `TypedConfirmCrudModal` & 3-Step Developer PII Modal (`17A`):**
  * **Standard CRUD (`2-Step`):** Neutral/Amber header tint for Create/Edit/Toggle; soft Crimson (`--brand-soft`) header tint + danger icon for Archive/Cancel/Suspend. Displays a crisp `Field | Before | After` diff table, exact monospace copy-reference token, typed verification input, and `Confirm & Execute` button disabled until exact case-sensitive match.
  * **Developer PII Break-Glass Toggle (`FR-24`, `3-Step`):** `3px solid #F62440` modal top bar + numbered horizontal stepper (`1. Scope & Timer -> 2. Type Token -> 3. Google Authenticator TOTP`). While active, Admin Manager's topbar renders a slim high-visibility banner (`PII Unlocked · Single Customer · 59:42 remaining`).
* **Customer Live Chat & Named-Admin Attribution (`16A`):**
  * Quiet bottom-right floating **`Chat Staff`** pill (`--bg-elevated`, `1px solid var(--border-strong)`, `--shadow-float`, unread badge) hidden automatically on `/checkout` and `/pay/*`.
  * Slide-over `400px` drawer (full-screen on mobile `390px`): Top header shows active replying staff name(s) + green presence dot; optional pinned product context card; every staff message bubble displays an explicit header (`Budi Santoso · Staff · 20 Dec 2026, 18:51 WIB`).
* **Payment & Courier Badges + Interactive Map Frame (`18A`):**
  * Payment (`GoPay`, `OVO`, `DANA`, `BCA/BNI/BRI/Mandiri/Permata VA`, `QRIS`, `Alfamart`, `Indomaret`) and Courier (`JNE`, `SiCepat`, `J&T Express`, `AnterAja`) badges render as uniform monochrome typographic pills (`--bg-elevated`, `1px solid var(--border-strong)`, `JetBrains Mono` / bold sans) adapting cleanly to Light and Dark modes without external hotlinked logos.
  * Interactive address map renders inside a `12px`-radius framed card (`1px solid var(--border-strong)`, fixed `320px` desktop / `260px` mobile height) with a Signal Crimson (`#F62440`) drop pin and read-only coordinate readout below.
* **Minimal Sneaker-Line SVG Empty States (`21A`):**
  * Empty cart, zero search matches, empty order tabs, and missing seed thumbnails use crisp `1.5px`-stroke monochrome geometric sneaker outline SVGs tinted with `--text-muted` + `--brand-primary` accent stitch, paired with 1-sentence guidance and a single clear CTA.

---

## 5. Motion & Anti-Motion-Slop Contract (`4B`, `5B`)

### 5.1 Motion Thesis
Storefront (`Persuade`) interactions feel **crisp, tactile, and spring-grounded**—like opening a clean sneaker box—highlighting product imagery, filter drawers, cart feedback, and the swipe-to-confirm gesture. Operational screens (`Operate`) remain **strictly utilitarian and snappy (`<= 180ms`)**, prioritizing instant scan speed over flourish. Powered by **Motion (`motiondivision/ai-kit`)**.

### 5.2 Duration, Easing & Spring Tokens

| Token | Value | Scope |
| :--- | :--- | :--- |
| `--dur-micro` | `120ms` | Button press, hover border shift, icon/tooltip fade, theme toggle |
| `--dur-ops-max` | `180ms` | Hard ceiling for all `Operate` Admin/Manager/Developer transitions |
| `--dur-base` | `200ms` | Storefront card hover lift, tab indicator slide, accordion expand |
| `--dur-panel` | `280ms` | Modals, slide-over drawers (Orders, Chat, Mobile Menu, Filters) |
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | Decelerating entrances (drawers, tooltips, modals) |
| `--ease-in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` | State toggles, tab underlines, navbar scroll state |
| `spring-tactile` *(Motion)* | `{ type: "spring", stiffness: 420, damping: 32, mass: 0.8 }` | Storefront swipe-to-confirm snap-back, cart badge pop, filter sheet |

### 5.3 Surface Choreography Contracts
* **Modals (`TypedConfirmCrudModal`, Review, Size Guide, Idle Warning):** Backdrop `opacity: 0 -> 1` (`160ms`); panel `opacity: 0 -> 1` + `transform: scale(0.97) translateY(6px) -> scale(1) translateY(0)` (`220ms` Storefront / `160ms` Ops).
* **Slide-Over Drawers (Orders Preview, Customer Chat, Mobile Nav, Filter Drawer):** Backdrop fade + `transform: translateX(100%) -> translateX(0)` (`260ms` `--ease-out` enter, `200ms` exit).
* **Tabs & Category Pills:** Active underline slides via Motion shared `layoutId` (`180ms` `--ease-in-out`) with zero layout reflow.
* **Tooltips & Popovers (`(i)` Analytics & Dashboard Info):** `opacity: 0 -> 1` + `transform: translateY(4px) -> translateY(0)` (`120ms` `--ease-out`, `150ms` hover open delay, instant on focus/tap).
* **Route Transitions:** Subtle `opacity: 0.92 -> 1` (`150ms`) on Storefront routes; instant swap (`0ms`) between Admin/Manager/Developer operational tabs.

### 5.4 Three Non-Negotiable Motion Guardrails
1. **Compositor-Only Properties:** Animate **ONLY `transform` and `opacity`**. Never animate `width`, `height`, `top`, `left`, `margin`, `padding`, or `box-shadow` directly.
2. **Reduced Motion Parity:** Wrap the app in Motion's `<MotionConfig reducedMotion="user">` and enforce `@media (prefers-reduced-motion: reduce)` CSS overrides that replace all transforms/springs with instant `opacity` fades (`<= 80ms`) while preserving full swipe-to-confirm click/keyboard functionality.
3. **Static High-Frequency Data Tables:** Order ledgers, Product SKU tables, Staff lists, Audit logs, and Analytics chart bars MUST NEVER run row-stagger entrance animations or bouncy hover scales; rows stay grounded for rapid scanning.

---

## 6. Interactive & Edge States (Maps 1:1 to `PRD.md` Section 6)

* **Keyboard Focus (`:focus-visible`):** Every interactive element renders a crisp `2px solid var(--focus-ring)` outline with `2px` offset; mouse clicks never leave sticky focus rings.
* **Fixed-Height Loading Skeletons (CLS `< 0.05`):** Every async surface renders a soft warm pulse skeleton (`--bg-surface` / `--bg-muted`, `opacity` pulse only) matching exact rendered heights:
  * Product Card skeleton: `1:1` frame + `76px` text block.
  * KPI Card skeleton: `108px` fixed height.
  * Analytics Chart card skeleton: `320px` fixed height (desktop) / `260px` (mobile).
  * Admin Table skeleton: `48px × 8` rows matching header column widths.
* **Empty States:** Centered minimal sneaker-line SVG (`48px`), concise `H3` title, 1-line explanation, and 1 primary/secondary recovery button (`Reset Filters`, `Browse Catalog`, `Add Product`).
* **Validation Errors:** Inline per-field error text (`--status-danger` ink + `1px solid` danger border + `aria-describedby`) directly beneath the offending input; summary banner at form top for multi-field errors.
* **API Errors:** Non-destructive inline alert banner (`--status-danger` tint) with explicit retry button; on Admin Product Save failures, unsaved draft values remain intact (`FR-06`).
* **Permission Guards & Idle Warning:** Zero-flash client route guards render a minimal neutral shell while checking session, redirecting unauthenticated users silently or presenting a structured `403 Access Restricted` card (`Back to Dashboard` CTA) without leaking restricted route chrome. Staff idle timeout triggers a high-contrast centered warning modal with `JetBrains Mono` `02:00` countdown and `Stay Signed In` CTA.

---

## 7. Visual Guardrails, Anti-Slop Ban List & Stage 0C Precedence

### 7.1 Strict Anti-Slop Ban List (`6A` + Core Guardrails)
1. **No nested cards inside cards** (flatten inner sections using `1px solid var(--border-subtle)` hairline dividers instead).
2. **No pure `#000000` or pure `#FFFFFF` surfaces** anywhere in Light or Dark mode.
3. **No generic purple/indigo AI gradients, neon glassmorphism bloat, or floating 3D glossy bubbles** (explicitly rejected from `Product Detail Ideas.jpg` and `Order Detail Page.jpg`).
4. **No unrequested hero gradients, glows, or floating marketing pills on `Operate` routes** (Admin/Manager/Dev/Checkout).
5. **No generic icon-above-heading 3-column feature grids, Lorem Ipsum copy, or fake stock/marketing urgency badges.**
6. **No pie/donut charts with `> 6` slices**, no non-tabular jumping `Rp` counters, no low-contrast muted gray text in Dark mode, and no skipped heading levels (`H1 -> H2 -> H3`).

### 7.2 Stage 0C Reference Mapping — Do Adopt vs. Do NOT Adopt (`docs/references/`)

| Repo Reference Path | Target Route(s) | DO ADOPT (Composition) | DO NOT ADOPT (Rejected / Overridden by `PRD.md` & `DESIGN.md`) |
| :--- | :--- | :--- | :--- |
| `docs/references/landing-page.jpg` | `/`, `/catalog` | Edge-to-edge hero drop banner, floating pill navbar placement, editorial highlight rail, portrait gender tiles (expanded to `Men`, `Women`, `Unisex`, `Kids`), pill-filtered 4-col shoe grid, photo-backed 5-star verified review cards | `SOLEVIA` brand, blue hero palette, USD (`$`) pricing, missing search/bell/cart/theme navbar icons, missing 4-column footer |
| `docs/references/product-detail.jpg` | `/:origin/:slug-:idA-:idB` | Clean studio sneaker stage, subtle oversized watermark typography, bottom horizontal angle thumbnails with active underline, minimalist icon balance | Floating 3D glossy spheres, pastel blue-pink gradient glow, `"Airforce Preview"` video card (not in V1), Lorem ipsum, USD prices, slash date (`12/04/2025`), missing size picker/reviews/chat CTA |
| `docs/references/admin-dashboard.jpg` | `/admin/dashboard` | Warm cream/crimson harmony, slim left sidebar, top KPI strip with delta pills, rounded bar chart + peak highlight, top products rail, donut summary card, clean recent orders table, right-rail **`Staff On Duty` -> Manager-only Online Staff list** | `"Upgrade to pro"` SaaS banner, restaurant copy (`Chicken Wings`, `POS Overview`), duplicate `"TIME"` column header, staff `9/10` score, sequential IDs (`01`–`06`), missing Order Status Quick-Tracker dropdown |
| `docs/references/admin-orders-drawer.jpg` | `/admin/orders` | KPI strip with `(i)` info icons, filterable master table + right slide-over preview drawer, customer contact & itemized payment summary, timeline & sticky footer CTAs | Purple/lavender buttons & tint, sequential IDs (`#1928`), typos (`"Timelane"`, `"Shipping Addrees"`), `"Add Product ↗"` inside placed order, visible `Export CSV` for Ordinary Admin |
| `docs/references/admin-order-detail-full.png` | `/admin/orders/:orderToken` | 2-column layout (`68/32`), `Order Items` + `Create Shipping Label`, itemized `Order Summary`, `Timeline`, right-rail `Notes` + unmasked `Contact/Shipping` + `View Map` link, topbar `⌘K` search & bell | Blue `#3B66F5` theme, Shopify nav (`Point of Sale`, `Add Apps`, `Sales Channels`, `Content`), `"Conversion summary"`, helper guide boilerplate, inline item qty edit/delete on placed orders, long month date format |
| `docs/references/color-palette.png` | Global Tokens | Exact light/accent palette (`#FFFAF3`, `#FFF2DB`, `#FFE5BF`, `#F62440`) | Using `#F62440` directly behind small white body/button text without `#C41630` AA calibration |

### 7.3 Stage 0C Visual Scope & Precedence Rule
During **Stage 0C (`figcraft` MCP + `/design` + `/impeccable`)**, enforce this strict hierarchy whenever any conflict appears:
1. **`docs/PRD.md` governs SCOPE** — never pull unapproved V2 widgets, upsell banners, or video cards from reference screenshots into V1.
2. **`docs/DESIGN.md` governs EXACT TOKENS, ACCESSIBILITY & MOTION** — warm cream/obsidian Light & Dark tokens, WCAG AA crimson pairing, `DD Mon YYYY` dates, tabular `Rp` currency, `(i)` tooltips, and Motion guardrails override reference colors/fonts.
3. **`docs/references/` governs COMPOSITION** — layout rhythm, visual proportions, and card framing inside `figcraft`.