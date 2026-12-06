import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { calculateMonthlyRevenue } from '../dashboardMetrics';
import { formatDate, formatDateTime } from '../formatters';

const ROOT = path.resolve(__dirname, '../../../');

describe('Production Hardening, Bug Fixes, SEO & PWA Regression Suite', () => {
  it('fixes P0 getUnpaidDeliveredOrders() non-existent payments.payment_status filter and staff role exclusion', () => {
    const financeSvc = fs.readFileSync(path.join(ROOT, 'src/services/financeService.js'), 'utf8');
    const dashboardPage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminDashboardPage.jsx'), 'utf8');

    expect(financeSvc).not.toContain(".eq('payment_status'");
    expect(financeSvc).not.toContain("'completed'");
    expect(financeSvc).toContain("p.roles?.name === 'customer'");
    expect(dashboardPage).toContain("p.roles?.name === 'customer'");
  });

  it('fixes P0 AdminReportsPage missing formatDbError import and memoizes ToastContext', () => {
    const reportsPage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminReportsPage.jsx'), 'utf8');
    const toastCtx = fs.readFileSync(path.join(ROOT, 'src/context/ToastContext.jsx'), 'utf8');
    const accountPage = fs.readFileSync(path.join(ROOT, 'src/pages/customer/CustomerAccountPage.jsx'), 'utf8');

    expect(reportsPage).toMatch(/import\s*\{[^}]*\bformatDbError\b[^}]*\}\s*from\s*'\.\.\/\.\.\/utils\/formatters'/);
    expect(toastCtx).toContain('useMemo(');
    expect(accountPage).toContain('[profile?.id, user?.email, toast]');
  });

  it('prevents DairySettingsContext from wiping admin forms on TOKEN_REFRESHED and enforces inventory product selection', () => {
    const settingsCtx = fs.readFileSync(path.join(ROOT, 'src/context/DairySettingsContext.jsx'), 'utf8');
    const inventoryPage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminInventoryPage.jsx'), 'utf8');
    const ratePage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminRateManagementPage.jsx'), 'utf8');

    expect(settingsCtx).toContain("event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED'");
    expect(inventoryPage).not.toContain('All products of milk type');
    expect(inventoryPage).toContain('Select product *');
    expect(ratePage).toContain('Deactivate');
  });

  it('wraps App in ErrorBoundary with React.lazy code splitting and dynamic jsPDF loading', () => {
    const appJsx = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
    const errorBoundary = fs.readFileSync(path.join(ROOT, 'src/components/common/ErrorBoundary.jsx'), 'utf8');
    const invoicePdf = fs.readFileSync(path.join(ROOT, 'src/utils/invoicePdf.js'), 'utf8');

    expect(errorBoundary).toContain('getDerivedStateFromError');
    expect(appJsx).toContain('<ErrorBoundary>');
    expect(appJsx).toContain('lazyPage(');
    expect(appJsx).toContain('<Suspense');
    expect(invoicePdf).toContain("import('jspdf')");
    expect(invoicePdf).toContain("import('jspdf-autotable')");
    expect(invoicePdf).toContain("align: 'right'");
  });

  it('configures SEO metadata, robots.txt, sitemap.xml (public routes only), and preserves original Google verification file', () => {
    const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const robotsTxt = fs.readFileSync(path.join(ROOT, 'public/robots.txt'), 'utf8');
    const sitemapXml = fs.readFileSync(path.join(ROOT, 'public/sitemap.xml'), 'utf8');
    const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
    const viteCfg = fs.readFileSync(path.join(ROOT, 'vite.config.js'), 'utf8');

    expect(indexHtml).toContain('<link rel="canonical" href="https://dairy-five-omega.vercel.app/" />');
    expect(indexHtml).toContain('property="og:title"');
    expect(indexHtml).toContain('application/ld+json');

    expect(robotsTxt).toContain('Sitemap: https://dairy-five-omega.vercel.app/sitemap.xml');
    for (const privPath of ['/admin', '/account', '/cart', '/checkout', '/login', '/register']) {
      expect(robotsTxt).toContain(`Disallow: ${privPath}`);
      expect(sitemapXml).not.toContain(privPath);
    }

    const headerSources = vercelCfg.headers.map((h) => h.source);
    expect(headerSources).toContain('/admin/(.*)');
    expect(headerSources).toContain('/account/(.*)');

    expect(viteCfg).toContain('navigateFallbackDenylist');
    expect(viteCfg).toContain('robots');
    expect(viteCfg).toContain('sitemap');

    const gscBytes = fs.readFileSync(path.join(ROOT, 'public/googlee5c891f29586edbc.html'));
    const sha256 = crypto.createHash('sha256').update(gscBytes).digest('hex').toUpperCase();
    expect(sha256).toBe('BECEA51CE59D0EB1CCE82A44AB3D7874928CEA2838E36FDFC3E5D783098A80B1');
  });

  it('renders checkout alt_mobile validation, syncs live cart, and clamps CartContext accurately', () => {
    const checkoutPage = fs.readFileSync(path.join(ROOT, 'src/pages/customer/CheckoutPage.jsx'), 'utf8');
    const cartCtx = fs.readFileSync(path.join(ROOT, 'src/context/CartContext.jsx'), 'utf8');
    const customerLayout = fs.readFileSync(path.join(ROOT, 'src/layouts/CustomerLayout.jsx'), 'utf8');

    expect(checkoutPage).toContain('errors.alt_mobile');
    expect(checkoutPage).toContain('syncWithLiveProducts');
    expect(checkoutPage).toContain('submitLockRef');
    expect(cartCtx).toContain('toFixed(2)');
    expect(customerLayout).toContain("to={user ? '/account' : '/login'}\n          end");
    expect(customerLayout).toContain('#main-content');
  });

  it('bounds monthly revenue to monthStart..monthEnd and formats ISO timestamps in Asia/Kolkata IST', () => {
    const rev = calculateMonthlyRevenue({
      orders: [
        { id: 'o1', created_at: '2026-12-05T10:00:00Z', order_status: 'delivered', total_amount: 100 },
        { id: 'o2', created_at: '2027-01-02T10:00:00Z', order_status: 'delivered', total_amount: 999 },
      ],
      invoices: [
        { id: 'i1', billing_period_end: '2026-12-20', status: 'finalized', current_bill_total: 250, invoice_items: [] },
        { id: 'i2', billing_period_end: '2027-01-15', status: 'finalized', current_bill_total: 500, invoice_items: [] },
      ],
      monthStart: '2026-12-01',
      monthEnd: '2026-12-31',
    });
    expect(rev).toBe(350);

    // 2026-12-04T20:00:00Z is 2026-12-05 01:30 AM IST (+05:30)
    expect(formatDate('2026-12-04T20:00:00Z')).toBe('05 Dec 2026');
    expect(formatDateTime('2026-12-04T20:00:00Z')).toMatch(/05 Dec 2026/i);
  });
});
