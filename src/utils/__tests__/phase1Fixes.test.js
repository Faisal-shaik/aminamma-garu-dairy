import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { calculateMonthlyRevenue } from '../dashboardMetrics';

const ROOT = path.resolve(__dirname, '../../../');

describe('Phase 1 Fixes: Dashboard Revenue, UI Controls, Error Handling & Vercel Headers', () => {
  it('computes monthly revenue without double-counting invoiced orders and respects voided/cancelled statuses', () => {
    const monthStart = '2026-12-01';
    const orders = [
      // Billed on finalized invoice below -> must NOT be counted again in monthOrdersRev
      { id: 'ord-1', created_at: '2026-12-02T05:00:00Z', order_status: 'delivered', total_amount: 300 },
      // Unbilled this month -> MUST be counted in monthOrdersRev
      { id: 'ord-2', created_at: '2026-12-03T19:00:00Z', order_status: 'pending', total_amount: 150 },
      // Cancelled this month -> must NOT be counted
      { id: 'ord-3', created_at: '2026-12-03T10:00:00Z', order_status: 'cancelled', total_amount: 500 },
      // Order on a voided invoice -> still counts once as active order
      { id: 'ord-4', created_at: '2026-12-04T06:00:00Z', order_status: 'accepted', total_amount: 200 },
      // Last month order -> excluded from monthOrdersRev
      { id: 'ord-prev', created_at: '2026-11-30T10:00:00Z', order_status: 'delivered', total_amount: 900 },
    ];

    const invoices = [
      {
        status: 'finalized',
        billing_period_end: '2026-12-31',
        current_bill_total: 1200, // Includes ord-1 (300) + 900 subscription milk
        invoice_items: [
          { source_type: 'order', source_id: 'ord-1' },
          { source_type: 'subscription_delivery', source_id: 'sub-del-1' },
        ],
      },
      {
        status: 'voided',
        billing_period_end: '2026-12-31',
        current_bill_total: 200,
        invoice_items: [{ source_type: 'order', source_id: 'ord-4' }],
      },
    ];

    // Expected: 1200 (finalized invoice) + 150 (ord-2) + 200 (ord-4) = 1550
    expect(calculateMonthlyRevenue({ orders, invoices, monthStart })).toBe(1550);
  });

  it('queries invoice_items and renders Recent Payments independently in AdminDashboardPage', () => {
    const dashboard = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminDashboardPage.jsx'),
      'utf8'
    );

    expect(dashboard).toContain('invoice_items(source_type, source_id)');
    expect(dashboard).toContain('calculateMonthlyRevenue({');
    expect(dashboard).toContain('>Recent Payments</h3>');

    // Recent Payments must render in its own card before Product Sales Breakdown, not inside productSalesChart.length === 0
    const recentPaymentsIdx = dashboard.indexOf('>Recent Payments</h3>');
    const productBreakdownIdx = dashboard.indexOf('>Product Sales Breakdown</h3>');
    const productFallbackIdx = dashboard.indexOf('No recorded product sales yet.');
    expect(recentPaymentsIdx).toBeGreaterThan(-1);
    expect(productBreakdownIdx).toBeGreaterThan(recentPaymentsIdx);
    expect(productFallbackIdx).toBeGreaterThan(productBreakdownIdx);
  });

  it('exposes delivery_info textarea in AdminDairyInfoPage and prevents stale overwrite in AdminSettingsPage', () => {
    const dairyInfoPage = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminDairyInfoPage.jsx'),
      'utf8'
    );
    const settingsPage = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminSettingsPage.jsx'),
      'utf8'
    );

    expect(dairyInfoPage).toContain('Home Delivery Schedule / Delivery Info');
    expect(dairyInfoPage).toContain('value={form.delivery_info || \'\'}');
    expect(settingsPage).not.toContain('delivery_info: form.delivery_info');
  });

  it('requires ConfirmDialog and try/catch error handling for address, promotion, and category deletes', () => {
    const customerPage = fs.readFileSync(
      path.join(ROOT, 'src/pages/customer/CustomerAccountPage.jsx'),
      'utf8'
    );
    const promoPage = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminPromotionsPage.jsx'),
      'utf8'
    );
    const catPage = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminCategoriesPage.jsx'),
      'utf8'
    );

    expect(customerPage).toContain('handleDeleteAddress');
    expect(customerPage).toContain('Delete Saved Address?');
    expect(customerPage).toContain("formatDbError(err, 'Could not remove address')");

    expect(promoPage).toContain('ConfirmDialog');
    expect(promoPage).toContain('Delete Promotional Offer?');
    expect(promoPage).toContain("formatDbError(err, 'Could not remove promotion')");

    expect(catPage).toContain('ConfirmDialog');
    expect(catPage).toContain('Delete Category?');
    expect(catPage).toContain("formatDbError(err, 'Could not delete category')");
  });

  it('handles AbortError and share/clipboard failures safely in AdminQrCodePage', () => {
    const qrPage = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminQrCodePage.jsx'),
      'utf8'
    );

    expect(qrPage).toContain("err?.name === 'AbortError'");
    expect(qrPage).toContain('Could not share link');
  });

  it('allows self-origin geolocation in vercel.json Permissions-Policy for Checkout GPS button', () => {
    const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
    const catchAll = vercelCfg.headers.find((h) => h.source === '/(.*)');
    const permissionsHeader = catchAll?.headers.find((h) => h.key === 'Permissions-Policy');

    expect(permissionsHeader?.value).toBe('camera=(), microphone=(), geolocation=(self)');
  });
});
