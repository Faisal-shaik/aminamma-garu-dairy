# Aminamma Garu Dairy (`Aminamma Gari Dairy`)

A mobile-first, bilingual (English & Telugu) Progressive Web Application (PWA) for **Aminamma Garu Dairy** *(branded in-app as **Aminamma Gari Dairy**)* that connects farm dairy operations—milk collection, quality rate charts, stock tracking, route deliveries, invoicing, and ledger accounting—with a customer-facing storefront and self-service account portal.

- **Live Application:** https://dairy-five-omega.vercel.app/
- **GitHub Repository:** https://github.com/Faisal-shaik/aminamma-garu-dairy

---

## Table of Contents

1. [Project Overview & Objectives](#1-project-overview--objectives)
2. [Tech Stack](#2-tech-stack)
3. [Main Features](#3-main-features)
4. [Admin & Customer Workflows](#4-admin--customer-workflows)
5. [Project Architecture](#5-project-architecture)
6. [Repository Folder Structure](#6-repository-folder-structure)
7. [Local Installation & Setup](#7-local-installation--setup)
8. [Environment Variables](#8-environment-variables)
9. [Supabase Setup & Migrations](#9-supabase-setup--migrations)
10. [Local Development Commands](#10-local-development-commands)
11. [Deployment Overview (Vercel & Supabase)](#11-deployment-overview-vercel--supabase)
12. [Security Considerations](#12-security-considerations)
13. [Future Improvements](#13-future-improvements)

---

## 1. Project Overview & Objectives

Small and local dairy farms often rely on paper notebooks, scattered spreadsheets, and manual WhatsApp messages to track morning/evening milk collection, customer orders, delivered quantities, and monthly balances. This makes stock mismatches, missed billing entries, and disputes over outstanding balances common.

**Objectives & Problems Solved:**
- **Centralize Farm & Storefront Operations:** Manage milk collections, product catalog, stock inventory, online orders, and customer billing from one web portal.
- **Prevent Stock & Billing Discrepancies:** Back all critical stock deductions, invoice generation, payment recording, and ledger balances with transactional PostgreSQL RPCs and database constraints.
- **Keep Customer Billing Transparent:** Generate itemized PDF invoices and payment receipts strictly from delivered quantities and immutable double-entry ledger records.
- **Improve Customer Convenience:** Offer mobile-friendly product browsing, cart & guest/logged-in checkout, order tracking, bilingual English/Telugu UI, WhatsApp click-to-chat links, and installable PWA access.

---

## 2. Tech Stack

- **Frontend Framework:** React 18, React Router v7, React Hook Form, Zod
- **Build Tooling:** Vite 6
- **Styling & UI Icons:** Tailwind CSS v4 (`@tailwindcss/vite`), Lucide React
- **Data Visualization & Documents:** Recharts (dashboard charts), jsPDF + `jspdf-autotable` (PDF invoices, receipts & reports), `qrcode` (QR code poster generation), `date-fns`
- **Backend Platform:** Supabase
- **Database:** PostgreSQL (`22` tables with Row Level Security, triggers, constraints, and `SECURITY DEFINER` RPCs)
- **Authentication:** Supabase Authentication (Email/Password sessions, role-based access via `profiles` and `roles`)
- **Serverless Logic:** Supabase Edge Functions (Deno / TypeScript)
- **Progressive Web App (PWA):** `vite-plugin-pwa` (Workbox service worker, offline asset/media caching, `manifest.webmanifest`)
- **Testing:** Vitest (`17` test files, `108` automated tests)
- **Frontend Hosting:** Vercel (SPA routing & security headers via `vercel.json`)

---

## 3. Main Features

### Admin Portal (`/admin`)
- **Admin Dashboard (`/admin`):** Live KPIs (customers, active subscriptions, products, daily collection litres, daily sales, pending orders, monthly revenue without double-counting invoiced orders, monthly payments, outstanding balances from `customer_ledger`, available milk stock), 7-day collection & sales charts, product breakdown, recent orders, upcoming deliveries, recent payments, and low-stock alerts.
- **Customer Management (`/admin/customers`):** Search/filter customers (regular, subscription, one-time, active, inactive, deleted/anonymized), add/edit offline or registered customers, inspect Customer 360 financial details, deactivate/reactivate accounts, and securely delete/anonymize customer accounts with unpaid-balance checks.
- **Product & Category Management (`/admin/products`, `/admin/categories`):** Manage dairy categories and products with English & Telugu names/descriptions, unit types (`litre`, `kg`, `pack`, `jar`), stock visibility toggles, min/max quantity bounds, availability toggles, and Supabase Storage image uploads (`dairy-media` bucket, JPG/PNG/WebP up to 5 MB).
- **Daily Milk Collection (`/admin/collections`):** Record Morning and Evening buffalo/cow milk collections with Fat % and SNF %, filter/export CSV & PDF, and auto-sync collection volume into product inventory.
- **Fat & SNF-Based Pricing (`/admin/rates`):** Configure Fixed, Fat-based, or Fat + SNF pricing charts with a live rate calculator preview without altering historical invoices.
- **Milk Inventory Management (`/admin/inventory`):** View daily summary cards (collected, subscription allocations, online order allocations, wastage, live product stock) and record shift-level wastage or manual stock adjustments with negative-stock prevention.
- **Customer Orders (`/admin/orders`):** Filter incoming orders by status (`pending`, `accepted`, `preparing`, `out_for_delivery`, `delivered`, `cancelled`), review `cod` vs manual `upi` payment status (`unpaid` / `paid`), transition order status safely with confirmation on cancellation, and message customers on WhatsApp.
- **Subscription Management (`/admin/subscriptions` — *Future-Use Capability*):** Full infrastructure for approving, creating, pausing, resuming, cancelling, and viewing history of recurring milk subscriptions. *Note: Subscription functionality is included for future use and is not currently part of the dairy's active day-to-day service.*
- **Delivery Management (`/admin/deliveries`):** Generate idempotent Morning/Evening route sheets (`generate_daily_deliveries`), filter by shift/area/search, mark deliveries `packed`, `out_for_delivery`, `delivered`, `skipped`, or `cancelled` (restoring stock on skip/cancel), export CSV/PDF route sheets, and send WhatsApp delivery updates.
- **Billing & Invoices (`/admin/billing`):** Generate period-based customer invoices strictly from unbilled delivered items, display previous balance, current bill total, total payable, amount paid, and current bill due, print invoices, download PDFs, and share summaries via WhatsApp.
- **Payment Management (`/admin/payments`):** Record Cash, UPI, or Bank Transfer payments (full, partial, advance, or linked to open invoices / unbilled delivered orders) with idempotency protection and downloadable PDF receipts.
- **Customer Ledger (`/admin/ledger`):** Per-customer double-entry ledger history (invoice charges, order charges, payment credits, running balance) with WhatsApp payment reminders.
- **Reports & Analytics (`/admin/reports`):** 16 operational and financial reports (collections, sales, deliveries, subscriptions, payments, outstandings, inventory, product sales, monthly revenue, delivery performance) with date, milk type, shift, and customer filters plus Print, CSV, and PDF export.
- **Promotions (`/admin/promotions`), Dairy Info (`/admin/dairy-info`), Settings (`/admin/settings`), & QR Code Poster (`/admin/qr-code`):** Publish homepage offers, edit farm story/delivery info/UPI ID, configure delivery charges and `public_app_url`, trigger manual daily delivery sync, and generate/download/print/share a high-contrast QR poster pointing to the production app URL (`https://dairy-five-omega.vercel.app/`).

### Customer Portal & Storefront
- **Public Storefront (`/`, `/products`, `/products/:id`, `/about`, `/track-order`):** Browse available dairy products with live pricing/stock (when enabled), select preset or custom quantities, view farm hygiene/story details, click-to-call (`tel:`), WhatsApp chat links, Google Maps directions link, and guest order tracking via Order Number + 96-bit Tracking Token.
- **Shopping Cart & Checkout (`/cart`, `/checkout`):** Persistent local cart synced against live product availability, stock, and min/max quantity rules; checkout supports saved addresses, GPS location link capture, Morning/Evening delivery shift selection, idempotent order placement, Cash on Delivery (`cod`), and manual UPI (`upi`). *Manual UPI Limitation:* No automated payment gateway is integrated yet—selecting UPI displays the dairy's configured UPI ID (with copy and WhatsApp confirmation links), and orders remain `unpaid` until manually verified and recorded by an admin.
- **Authentication (`/register`, `/login`, `/forgot-password`, `/reset-password`):** Email/password registration with instant customer profile creation and automatic sign-in into `/account` when email confirmation is disabled, normalized email login, and password recovery.
- **Customer Self-Service Account (`/account/*`):** Tabs for Profile (`/account`), Saved Addresses (`/account/addresses`), Orders with visual timeline (`/account/orders`), Delivery Calendar (`/account/calendar`), Monthly Bills & PDF invoices (`/account/bills`), Payment History & PDF receipts (`/account/payments`), Pending Ledger Balance (`/account/balance`), Contact Dairy (`/account/contact`), and self-delete for eligible accounts with zero pending dues.
- **Customer Subscriptions (`/subscriptions`, `/account/subscriptions` — *Future-Use Capability*):** Public plan inquiry and customer portal controls (skip tomorrow before 10:00 PM IST cutoff, pause between dates, resume, update delivery address) preserved for future rollout.

---

## 4. Admin & Customer Workflows

### Customer Ordering & Account Workflow
1. Customer registers (`/register`) or browses as a guest (`/products`).
2. Selects product quantity within allowed bounds and adds items to cart (`/cart`).
3. Enters or chooses a saved delivery address, selects delivery date/shift and payment method (`cod` or `upi`), and submits checkout (`/checkout`).
4. `place_order` validates product availability, stock, and authoritative server pricing, creates the order (`payment_status = 'unpaid'`), reserves stock, and returns an Order ID + private Tracking Token (`/track-order` or `/account/orders`).
5. *(When subscriptions are used in future)* Customer configures a plan (`/subscriptions`) and can skip tomorrow (before 10:00 PM IST), pause between dates, resume, or update delivery address under `/account/subscriptions`.

### Admin Daily Operations & Billing Workflow
1. Admin signs in through `/admin/login` (verified against `roles.name = 'admin'` and `is_active = TRUE`).
2. Records morning and evening milk collections (`/admin/collections`), syncing stock automatically.
3. Confirms/updates incoming online orders (`/admin/orders`) and manages route deliveries (`/admin/deliveries`).
4. Records customer payments (`/admin/payments`), generates monthly/period invoices from delivered items (`/admin/billing`), audits balances (`/admin/ledger`), and exports operational reports (`/admin/reports`).

---

## 5. Project Architecture

```text
+-------------------------------------------------------------------+
|                     React 18 + Vite 6 PWA SPA                     |
|  - Customer Storefront & Portal (CustomerLayout, CustomerAccount) |
|  - Protected Admin Portal (AdminLayout, 18 Admin Pages)           |
|  - Contexts: Auth, Cart, DairySettings, Language (EN/TE), Toast   |
|  - Services: catalog, order, dairyOps, finance                    |
|  - Utilities: formatters, istDate, qrConfig, invoicePdf, metrics  |
+---------------------------------+---------------------------------+
                                  |
                     HTTPS / JWT / PostgREST / RPC
                                  v
+-------------------------------------------------------------------+
|                         Supabase Platform                         |
|  - Supabase Auth (Email/Password JWT + on_auth_user_created)      |
|  - PostgreSQL (22 Tables, Strict RLS, Triggers, SECURITY DEFINER) |
|  - Storage: dairy-media (Public Read, Admin, 5 MB JPG/PNG/WebP)  |
|  - Edge Functions (Deno):                                         |
|      * delete-account                                             |
|      * generate-daily-deliveries                                  |
|      * send-whatsapp-notification                                 |
+-------------------------------------------------------------------+
```

**Design Highlights:**
- **Server-Side Authority:** Checkout pricing, stock allocation, invoice calculation, ledger postings, subscription state transitions, and account deletion run inside PostgreSQL functions/triggers or Edge Functions rather than trusting client-calculated totals.
- **IST Timezone Consistency:** Operational cutoffs, daily collections, billing periods, and date helpers use Indian Standard Time (`Asia/Kolkata`).

---

## 6. Repository Folder Structure

```text
├── index.html
├── package.json
├── package-lock.json
├── vercel.json
├── vite.config.js
├── .env.example
├── .gitignore
├── .vercelignore
├── public/
│   ├── favicon.svg
│   ├── icons/
│   │   ├── icon-192x192.png
│   │   └── icon-512x512.png
│   └── images/
│       ├── buffalo-milk.png
│       ├── cow-milk.png
│       ├── dairy-products.png
│       ├── farm-story.png
│       └── hero-dairy.png
├── src/
│   ├── App.jsx
│   ├── index.css
│   ├── main.jsx
│   ├── components/
│   │   ├── common/           # BrandLogo, ConfirmDialog, LanguageSwitcher, LoadingSpinner, ProtectedRoute, SetupBanner, StatusBadge
│   │   ├── orders/           # OrderTimeline
│   │   └── products/         # ProductCard
│   ├── context/              # AuthContext, CartContext, DairySettingsContext, LanguageContext, ToastContext
│   ├── layouts/              # AdminLayout, CustomerLayout
│   ├── lib/                  # supabase.js
│   ├── pages/
│   │   ├── admin/            # 18 admin portal pages (Dashboard, Collections, Inventory, Products, Categories,
│   │   │                     # Customers, Subscriptions, Deliveries, Orders, Billing, Payments, Ledger,
│   │   │                     # RateManagement, Reports, Promotions, QrCode, DairyInfo, Settings)
│   │   ├── auth/             # LoginPage, RegisterPage, ForgotPasswordPage, ResetPasswordPage, AdminLoginPage
│   │   └── customer/         # HomePage, ProductsPage, ProductDetailsPage, CartPage, CheckoutPage,
│   │                         # TrackOrderPage, SubscriptionsPublicPage, AboutDairyPage, CustomerAccountPage
│   ├── services/             # catalogService, dairyOpsService, financeService, orderService
│   ├── translations/         # en.js, te.js
│   └── utils/
│       ├── __tests__/        # 17 Vitest unit & security verification suites (108 tests)
│       ├── authHelpers.js
│       ├── dairyContact.js
│       ├── dashboardMetrics.js
│       ├── formatters.js
│       ├── inventorySummary.js
│       ├── invoicePdf.js
│       ├── istDate.js
│       ├── qrConfig.js
│       └── subscriptionHelpers.js
└── supabase/
    ├── .gitignore
    ├── config.jsonc
    ├── seed.sql
    ├── functions/
    │   ├── _shared/auth.js
    │   ├── delete-account/index.ts
    │   ├── generate-daily-deliveries/index.ts
    │   └── send-whatsapp-notification/index.ts
    └── migrations/
        ├── 001_core_auth_and_settings.sql
        ├── 002_catalog_and_promotions.sql
        ├── 003_milk_collection_inventory_rates.sql
        ├── 004_orders_and_checkout.sql
        ├── 005_subscriptions_and_deliveries.sql
        ├── 006_billing_invoices_ledger_payments.sql
        ├── 007_rls_policies.sql
        ├── 008_security_and_logic_remediation.sql
        ├── 009_final_security_hardening.sql
        ├── 010_concurrency_inventory_and_timezone_hardening.sql
        ├── 011_table_privileges_and_column_security.sql
        ├── 012_inactive_customer_backend_enforcement.sql
        ├── 013_fix_public_products_policy_anon.sql
        ├── 014_fix_profile_update_rls_recursion.sql
        └── 015_account_deletion.sql
```

---

## 7. Local Installation & Setup

### Prerequisites
- **Node.js** 18+ and **npm**
- A **Supabase** project (free tier works cleanly)
- Optional: **Supabase CLI** (`npx supabase`) if deploying Edge Functions or pushing migrations via CLI

### Steps
1. **Clone the repository:**

   ```bash
   git clone https://github.com/Faisal-shaik/aminamma-garu-dairy.git
   cd aminamma-garu-dairy
   ```

2. **Install dependencies:**

   ```bash
   npm install
   ```

3. **Create `.env` from `.env.example`:**

   ```bash
   cp .env.example .env
   ```

   *(On Windows PowerShell, use `Copy-Item .env.example .env`.)*

4. **Configure Supabase Auth, Migrations, and Edge Functions** (see [Section 9](#9-supabase-setup--migrations)).

5. **Start the local development server:**

   ```bash
   npm run dev
   ```

   Open http://localhost:5173 in your browser.

---

## 8. Environment Variables

Configure these Vite client variables in `.env` locally (never commit `.env` to Git) and in **Vercel → Project Settings → Environment Variables**:

```env
VITE_SUPABASE_URL=https://your-project-id.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
VITE_APP_URL=https://dairy-five-omega.vercel.app/
```

| Variable | Purpose |
| --- | --- |
| `VITE_SUPABASE_URL` | Public Supabase project REST/Auth URL |
| `VITE_SUPABASE_ANON_KEY` | Public Supabase `anon` client key (safe for browser with RLS enforced) |
| `VITE_APP_URL` | Public customer storefront URL used as fallback/default for QR posters and links |

> **Never expose private secrets in frontend `.env` or `VITE_*` variables.** Secrets such as `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `INTERNAL_FUNCTION_SECRET`, `ALLOWED_ORIGINS`, `WHATSAPP_ACCESS_TOKEN`, and `WHATSAPP_PHONE_NUMBER_ID` belong exclusively in **Supabase Edge Function Secrets**.

---

## 9. Supabase Setup & Migrations

### Fresh Installation vs. Existing Production Database

> [!IMPORTANT]
> Choose the workflow below that matches your Supabase project state:
> - **Fresh Supabase Project (New Environment):** Run migrations `001` through `015` sequentially in exact numerical order.
> - **Already-Existing Production Database:** Do **NOT** blindly re-run `001`–`015` or run `supabase/seed.sql` against a live production database. Check applied migrations first (`npx supabase migration list` or Supabase Dashboard **Database → Migrations**), back up your database before any schema update, and apply only new, unapplied migrations.

### 1. Apply Database Migrations (`001`–`015`)
For a fresh environment, apply all migration scripts in exact numerical order either via the **Supabase Dashboard → SQL Editor** or via the **Supabase CLI**:

```bash
npx supabase link --project-ref your-project-ref
npx supabase db push
```

Migration sequence (`supabase/migrations/`):

1. `001_core_auth_and_settings.sql` — Roles (`admin`, `staff`, `customer`), `profiles`, `addresses`, `dairy_settings`, `audit_logs`, `on_auth_user_created` trigger
2. `002_catalog_and_promotions.sql` — Categories, products, promotions, `dairy-media` storage bucket
3. `003_milk_collection_inventory_rates.sql` — Collections, inventory movements, fat/SNF rate charts
4. `004_orders_and_checkout.sql` — Orders, order items, transactional `place_order`, `lookup_guest_order`
5. `005_subscriptions_and_deliveries.sql` — Subscriptions, history, daily deliveries, delivery records
6. `006_billing_invoices_ledger_payments.sql` — Invoices, invoice items, payments, `customer_ledger`
7. `007_rls_policies.sql` — Initial Row Level Security policies
8. `008_security_and_logic_remediation.sql` — Order/subscription/storage validations
9. `009_final_security_hardening.sql` — Finalized invoice/ledger immutability, admin checks, privilege cleanup
10. `010_concurrency_inventory_and_timezone_hardening.sql` — `FOR UPDATE` concurrency locks, IST timezone alignment
11. `011_table_privileges_and_column_security.sql` — Least-privilege grants & column-level `anon` restrictions
12. `012_inactive_customer_backend_enforcement.sql` — Backend enforcement blocking deactivated accounts
13. `013_fix_public_products_policy_anon.sql` — Strict public product availability RLS split
14. `014_fix_profile_update_rls_recursion.sql` — `check_own_profile_immutable` fixing `42P17` recursion on profile updates
15. `015_account_deletion.sql` — `delete_customer_account` enforcing unpaid-dues guards & accounting preservation

*(Development/staging only: you may optionally run `supabase/seed.sql` on a clean non-production database to insert sample products, categories, and settings. Never run `seed.sql` on a live production database.)*

### 2. Supabase Authentication Setup
- Enable the **Email** provider under **Authentication → Providers**.
- If you want newly registered customers to sign in and enter `/account` immediately without waiting for a confirmation link, disable **Confirm email** under **Authentication → Providers → Email**.
- Add your production URL (`https://dairy-five-omega.vercel.app`) and `http://localhost:5173` under **Authentication → URL Configuration** for password reset redirects (`/reset-password`).

### 3. Promote Your Initial Admin Account

> [!CAUTION]
> **Authorized Project Owner Only:** The SQL below grants full administrative privileges (managing customers, orders, stock, invoices, payments, ledger entries, and account deletion). Only an authorized Supabase project owner should run this query manually in the **Supabase SQL Editor** for the verified owner/admin email address. Never expose admin promotion in frontend code or automated public workflows.

Admin roles are never assigned through public registration. After registering your admin email via `/register` (or creating it in **Authentication → Users**), promote that profile once in the SQL Editor:

```sql
UPDATE public.profiles
SET role_id = (SELECT id FROM public.roles WHERE name = 'admin' LIMIT 1)
WHERE email = 'your-admin-email@example.com';
```

### 4. Deploy Edge Functions & Secrets
Edge Functions located in `supabase/functions/`:
- `delete-account` — Handles authenticated customer self-deletion and admin customer deletion after running Migration 015 checks.
- `generate-daily-deliveries` — Scheduled/admin endpoint invoking `generate_daily_deliveries` for IST daily routes.
- `send-whatsapp-notification` — Optional WhatsApp Cloud API notification sender.

Configure Edge Function secrets before deploying functions:

```bash
npx supabase secrets set \
  ALLOWED_ORIGINS="https://dairy-five-omega.vercel.app" \
  CRON_SECRET="replace-with-strong-random-secret" \
  INTERNAL_FUNCTION_SECRET="replace-with-strong-random-secret"

# Optional: configure only if automated WhatsApp Cloud API messages are enabled
# npx supabase secrets set WHATSAPP_ACCESS_TOKEN="replace-with-meta-token" WHATSAPP_PHONE_NUMBER_ID="replace-with-phone-id"

npx supabase functions deploy delete-account
npx supabase functions deploy generate-daily-deliveries
npx supabase functions deploy send-whatsapp-notification
```

---

## 10. Local Development Commands

```bash
npm install      # Install project dependencies
npm run dev      # Start Vite development server at http://localhost:5173
npm test         # Run the Vitest test suite (17 files, 108 tests)
npm run build    # Build production bundle and PWA service worker into dist/
```

---

## 11. Deployment Overview (Vercel & Supabase)

1. **Backend (Supabase):** Apply migrations `001`–`015`, configure Auth redirect URLs, configure Edge Function secrets (including `ALLOWED_ORIGINS` with your Vercel domain), and deploy the required Edge Functions (`delete-account`, `generate-daily-deliveries`, and optionally `send-whatsapp-notification`).
2. **Frontend (Vercel):** Connect the GitHub repository (`Faisal-shaik/aminamma-garu-dairy`) in Vercel with Framework Preset **Vite**, Build Command `npm run build`, and Output Directory `dist`.
3. **Environment Variables:** Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_APP_URL` (`https://dairy-five-omega.vercel.app/`) in Vercel Project Settings.
4. **Routing & Security Headers:** `vercel.json` handles SPA client-side rewrites (`/(.*) -> /index.html`), disables caching on `sw.js` and `manifest.webmanifest`, and sets `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy`.

---

## 12. Security Considerations

- **Row Level Security (RLS):** Enabled across all 22 `public` tables; customers can only read/manage their own profiles, addresses, orders, deliveries, invoices, and payments.
- **Role Escalation Prevention:** `handle_new_auth_user` always assigns the `'customer'` role; `profiles` updates pass `check_own_profile_immutable` (`SECURITY DEFINER`), locking `role_id`, `is_active`, `email`, and `customer_code` from customer modification.
- **Least-Privilege Grants & Column Security:** Anonymous storefront reads expose only non-sensitive product and setting columns (hiding `upi_id`, `public_app_url`, and all customer/financial tables).
- **Server-Side Pricing & Stock Integrity:** `place_order`, `record_customer_payment`, `generate_customer_invoice`, `record_inventory_adjustment`, and `delete_customer_account` compute totals server-side, prevent negative stock with row locks (`FOR UPDATE`), and enforce invoice/ledger immutability.
- **Edge Function Hardening:** Strict origin allowlist (`ALLOWED_ORIGINS`), constant-time secret comparison, Bearer JWT verification via `auth.getUser()`, UUID/date validation, and sanitized error responses.
- **Account Deletion Protection:** `delete_customer_account` blocks deletion whenever a customer has an outstanding ledger balance, unpaid invoices, unbilled delivered orders, unbilled delivered subscription milk, or active in-progress orders/deliveries.

---

## 13. Future Improvements

- **Automated Online Payment Gateway:** Checkout currently supports Cash on Delivery (`cod`) and manual UPI verification (`upi`, remaining `unpaid` until verified by an admin). Integrating a payment gateway such as Razorpay or Cashfree with Edge Function webhook/signature verification would enable instant automated `paid` confirmation.
- **Active Subscription Rollout:** Subscription management (public signup, pause/resume date ranges, IST cutoff skip tomorrow, automated daily route generation) is implemented for future use when the dairy activates recurring delivery plans.
- **Automated WhatsApp Business Messaging:** Configure `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` in Supabase Edge Function secrets to automate background order and delivery alerts alongside existing click-to-chat links.
- **Additional Tooling & SQL Refinements:**
  - Add an ESLint configuration (`eslint` + `eslint.config.js`) so `npm run lint` executes in CI.
  - Handle future-date `generate_daily_deliveries` guardrails, deactivated-customer exclusion in `generate_daily_deliveries`, advance-credit invoice status handling, cancelled pre-paid order ledger reversals, and releasing scheduled delivery stock on account deletion in future SQL migrations.
  - Optional Trusted Web Activity (TWA / PWABuilder) packaging if an Android Play Store app listing is desired later.
