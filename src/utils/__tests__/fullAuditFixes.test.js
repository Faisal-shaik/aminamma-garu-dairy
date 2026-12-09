import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { calculateDailyInventorySummary } from '../inventorySummary';
import { formatQuantity, formatDbError, isSafeHttpUrl } from '../formatters';
import { isDeletedCustomerProfile, filterSelectableCustomers } from '../../services/financeService';

const ROOT = path.resolve(__dirname, '../../../');

describe('Full QA Audit & Remediation Regression Tests', () => {
  it('separates subscription_delivery_release from order_release in daily inventory summary', () => {
    const selectedDate = '2026-12-04';
    const movements = [
      { id: 'm1', movement_date: selectedDate, milk_type: 'buffalo', movement_type: 'collection', quantity_change: 50 },
      { id: 'm2', movement_date: selectedDate, milk_type: 'buffalo', movement_type: 'subscription_allocation', quantity_change: -10 },
      { id: 'm3', movement_date: selectedDate, milk_type: 'buffalo', movement_type: 'order_allocation', quantity_change: -6 },
      {
        id: 'm4',
        movement_date: selectedDate,
        milk_type: 'buffalo',
        movement_type: 'order_release',
        reference_type: 'subscription_delivery_release',
        quantity_change: 2,
      },
      {
        id: 'm5',
        movement_date: selectedDate,
        milk_type: 'buffalo',
        movement_type: 'order_release',
        reference_type: 'order',
        quantity_change: 1,
      },
    ];
    const products = [{ milk_type: 'buffalo', available_stock: 37 }];

    const summary = calculateDailyInventorySummary(movements, products, selectedDate);
    expect(summary.buffalo.collected).toBe(50);
    expect(summary.buffalo.subAlloc).toBe(8);
    expect(summary.buffalo.ordAlloc).toBe(5);
    expect(summary.buffalo.liveProductStock).toBe(37);
  });

  it('formats negative and zero quantities accurately without converting -2 L to -2000 ml', () => {
    expect(formatQuantity(-2, 'litre')).toBe('-2 L');
    expect(formatQuantity(-0.5, 'litre')).toBe('-500 ml');
    expect(formatQuantity(0, 'litre')).toBe('0 L');
    expect(formatQuantity(-3, 'kg')).toBe('-3 kg');
    expect(formatQuantity(-0.25, 'kg')).toBe('-250 g');
    expect(formatQuantity(0, 'kg')).toBe('0 kg');
  });

  it('surfaces deactivated-account errors and validates http/https URLs safely', () => {
    expect(formatDbError({ message: 'Unauthorized: user account is inactive' })).toMatch(/deactivated/i);
    expect(formatDbError({ code: '42501', message: 'permission denied' })).toMatch(/permission/i);

    expect(isSafeHttpUrl('https://maps.google.com/?q=16.5,81.5')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:5173')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeHttpUrl('')).toBe(false);
  });

  it('excludes deleted and inactive customers from billing/payment/subscription dropdowns', () => {
    const customers = [
      { id: 'c1', full_name: 'Active User', mobile: '9999999999', is_active: true, user_id: 'u1' },
      { id: 'c2', full_name: 'Inactive User', mobile: '8888888888', is_active: false, user_id: 'u2' },
      { id: 'c3', full_name: 'Deleted Customer', mobile: 'DELETED', is_active: false, user_id: null },
    ];
    expect(isDeletedCustomerProfile(customers[2])).toBe(true);
    expect(isDeletedCustomerProfile(customers[0])).toBe(false);
    expect(filterSelectableCustomers(customers).map((c) => c.id)).toEqual(['c1']);
  });

  it('preserves mobile logout, XSS URL checks, reset recovery session checks, and admin billing/report fixes', () => {
    const customerLayout = fs.readFileSync(path.join(ROOT, 'src/layouts/CustomerLayout.jsx'), 'utf8');
    const cartCtx =
      fs.readFileSync(path.join(ROOT, 'src/context/CartContext.jsx'), 'utf8') +
      fs.readFileSync(path.join(ROOT, 'src/utils/liveSyncHelpers.js'), 'utf8');
    const aboutPage = fs.readFileSync(path.join(ROOT, 'src/pages/customer/AboutDairyPage.jsx'), 'utf8');
    const resetPage = fs.readFileSync(path.join(ROOT, 'src/pages/auth/ResetPasswordPage.jsx'), 'utf8');
    const dashboardPage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminDashboardPage.jsx'), 'utf8');
    const billingPage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminBillingPage.jsx'), 'utf8');
    const reportsPage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminReportsPage.jsx'), 'utf8');
    const customersPage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminCustomersPage.jsx'), 'utf8');
    const deliveriesPage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminDeliveriesPage.jsx'), 'utf8');
    const subsPage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminSubscriptionsPage.jsx'), 'utf8');

    expect(customerLayout).toContain('LogOut');
    expect(cartCtx).toContain('min_quantity');
    expect(cartCtx).toContain('is_available: false');
    expect(aboutPage).toContain('getDirectionsUrl');
    expect(resetPage).toContain('!session');
    expect(resetPage).toContain('await signOut()');
    expect(dashboardPage).toContain(".neq('orders.order_status', 'cancelled')");
    expect(billingPage).toContain('inv.total_payable');
    expect(reportsPage).toContain("i.status !== 'voided'");
    expect(customersPage).toContain('setCustDetails(null)');
    expect(deliveriesPage).toContain('formatDeliveryQuantity(d)');
    expect(subsPage).toContain('canResumeSubscription');
    expect(subsPage).toContain('cancelSubTarget');
  });
});
