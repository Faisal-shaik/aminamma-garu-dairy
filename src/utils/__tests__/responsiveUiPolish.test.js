import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('Complete Responsive UI/UX Hardening (320px–1920px)', () => {
  it('enforces horizontal overflow protection, reduced motion, and accessible focus styles globally', () => {
    const css = read('src/index.css');
    const toast = read('src/context/ToastContext.jsx');
    const layout = read('src/layouts/CustomerLayout.jsx');
    const brand = read('src/components/common/BrandLogo.jsx');
    const locationMenu = read('src/components/common/LocationMenu.jsx');

    expect(css).toContain('overflow-x: clip');
    expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).toContain('focus-visible');

    // Mobile toast does not clip off left edge on 320px screens
    expect(toast).toContain('inset-x-3 sm:inset-x-auto sm:right-4');

    // Top bar and bottom nav support compact 320px screens without label collision
    expect(layout).toContain('pb-24 md:pb-0');
    expect(layout).toContain('min-w-0 flex-1 md:flex-initial');
    expect(layout).toContain('flex-1 min-w-0 flex flex-col items-center');
    expect(brand).toContain('min-w-0 max-w-full');
    expect(brand).toContain('truncate');
    expect(locationMenu).toContain('fixed inset-x-3');
    expect(locationMenu).toContain('sm:absolute sm:right-0');
  });

  it('prevents badge collisions, fixes touch targets, and preserves prices/stock across product catalogue', () => {
    const card = read('src/components/products/ProductCard.jsx');
    const products = read('src/pages/customer/ProductsPage.jsx');
    const details = read('src/pages/customer/ProductDetailsPage.jsx');

    // ProductCard separates category/milk-type pills from stock badge cleanly
    expect(card).toContain('inset-x-3 flex items-start justify-between gap-2');
    expect(card).toContain('grid-cols-1 min-[360px]:grid-cols-2');
    expect(card).toContain('text-base sm:text-xs');

    // ProductsPage filter select spans full width on mobile cleanly
    expect(products).toContain('w-full sm:w-auto sm:ml-auto');
    expect(products).toContain('text-base sm:text-sm');

    // ProductDetailsPage explicitly renders availability/out-of-stock status
    expect(details).toContain("t('product.available')");
    expect(details).toContain("t('product.outOfStock')");
    expect(details).toContain("t('product.unavailable')");
  });

  it('prevents mobile overflow across Cart, Checkout, OrderTimeline, CustomerAccount, About, and Auth pages', () => {
    const cart = read('src/pages/customer/CartPage.jsx');
    const checkout = read('src/pages/customer/CheckoutPage.jsx');
    const timeline = read('src/components/orders/OrderTimeline.jsx');
    const account = read('src/pages/customer/CustomerAccountPage.jsx');
    const about = read('src/pages/customer/AboutDairyPage.jsx');
    const dialog = read('src/components/common/ConfirmDialog.jsx');
    const login = read('src/pages/auth/LoginPage.jsx');
    const register = read('src/pages/auth/RegisterPage.jsx');

    expect(cart).toContain('flex-wrap items-center justify-between');
    expect(cart).toContain('p-2 text-[#102B24]');
    expect(checkout).toContain('text-base sm:text-sm');
    expect(checkout).toContain('break-all');
    expect(timeline).toContain('overflow-x-auto');
    expect(timeline).toContain('min-w-[300px]');
    expect(account).toContain('lg:col-span-1 min-w-0');
    expect(account).toContain('lg:col-span-3 min-w-0');
    expect(account).toContain('whitespace-nowrap');
    expect(account).toContain('flex-col-reverse sm:flex-row');
    expect(about).toContain('aspect-[16/10] lg:aspect-auto');
    expect(dialog).toContain('max-h-[90vh] overflow-y-auto');
    expect(dialog).toContain('flex-col-reverse sm:flex-row');
    expect(login).toContain('text-base sm:text-sm');
    expect(register).toContain('text-base sm:text-sm');
  });

  it('fixes Admin Portal mobile QR poster, dashboard KPIs, form grids, and search/modal containment', () => {
    const qr = read('src/pages/admin/AdminQrCodePage.jsx');
    const dash = read('src/pages/admin/AdminDashboardPage.jsx');
    const inv = read('src/pages/admin/AdminInventoryPage.jsx');
    const prods = read('src/pages/admin/AdminProductsPage.jsx');
    const cust = read('src/pages/admin/AdminCustomersPage.jsx');
    const billing = read('src/pages/admin/AdminBillingPage.jsx');
    const payments = read('src/pages/admin/AdminPaymentsPage.jsx');
    const reports = read('src/pages/admin/AdminReportsPage.jsx');
    const settings = read('src/pages/admin/AdminSettingsPage.jsx');
    const custSelect = read('src/components/admin/CustomerSearchSelect.jsx');

    expect(qr).toContain('h-44 w-44 sm:h-60 sm:w-60 max-w-full');
    expect(dash).toContain('grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4');
    expect(inv).toContain('grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4');
    expect(prods).toContain('flex-col sm:flex-row sm:items-center gap-2');
    expect(cust).toContain('w-full sm:w-auto sm:flex-1 sm:min-w-56 min-w-0');
    expect(billing).toContain('grid-cols-1 sm:grid-cols-2 lg:grid-cols-4');
    expect(payments).toContain('grid-cols-1 sm:grid-cols-2 lg:grid-cols-4');
    expect(reports).toContain('grid-cols-1 sm:grid-cols-2 lg:grid-cols-4');
    expect(settings).toContain('break-all');
    expect(custSelect).toContain('text-base sm:text-sm');
  });
});
