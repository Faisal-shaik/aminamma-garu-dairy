import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { authorizeEdgeRequest, constantTimeEqual, isValidIsoDate } from '../../../supabase/functions/_shared/auth.js';
import { formatDbError, formatDeliveryQuantity } from '../formatters';

const ROOT = path.resolve(__dirname, '../../../');
const mig008 = fs.readFileSync(
  path.join(ROOT, 'supabase/migrations/008_security_and_logic_remediation.sql'),
  'utf8'
);
const allSql = fs
  .readdirSync(path.join(ROOT, 'supabase/migrations'))
  .sort()
  .map((f) => fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8'))
  .join('\n');

describe('Edge Function Authorization & Validation (Executable Tests)', () => {
  it('rejects requests with missing credentials or missing CRON_SECRET', async () => {
    const res = await authorizeEdgeRequest({
      headers: new Headers(),
      secretHeaderName: 'x-cron-secret',
      expectedSecret: 'super-secret-cron-123',
      verifyAdminJwt: async () => false,
    });
    expect(res.authorized).toBe(false);
    expect(res.status).toBe(401);

    const noServerSecret = await authorizeEdgeRequest({
      headers: new Headers(),
      secretHeaderName: 'x-cron-secret',
      expectedSecret: '',
      verifyAdminJwt: async () => false,
    });
    expect(noServerSecret.authorized).toBe(false);
    expect(noServerSecret.status).toBe(401);
  });

  it('rejects wrong CRON_SECRET and non-admin customer JWTs with 401/403', async () => {
    const wrongSecret = await authorizeEdgeRequest({
      headers: new Headers({ 'x-cron-secret': 'wrong-secret' }),
      secretHeaderName: 'x-cron-secret',
      expectedSecret: 'super-secret-cron-123',
      verifyAdminJwt: async () => false,
    });
    expect(wrongSecret.authorized).toBe(false);
    expect(wrongSecret.status).toBe(401);

    const customerJwt = await authorizeEdgeRequest({
      headers: new Headers({ authorization: 'Bearer customer-jwt-token' }),
      secretHeaderName: 'x-cron-secret',
      expectedSecret: 'super-secret-cron-123',
      verifyAdminJwt: async (jwt) => jwt === 'admin-jwt-token',
    });
    expect(customerJwt.authorized).toBe(false);
    expect(customerJwt.status).toBe(403);
  });

  it('authorizes matching CRON_SECRET or verified admin JWT and validates ISO dates', async () => {
    const cronOk = await authorizeEdgeRequest({
      headers: new Headers({ 'x-cron-secret': 'super-secret-cron-123' }),
      secretHeaderName: 'x-cron-secret',
      expectedSecret: 'super-secret-cron-123',
      verifyAdminJwt: async () => false,
    });
    expect(cronOk).toEqual({ authorized: true, method: 'secret' });

    const adminOk = await authorizeEdgeRequest({
      headers: new Headers({ authorization: 'Bearer admin-jwt-token' }),
      secretHeaderName: 'x-internal-secret',
      expectedSecret: '',
      verifyAdminJwt: async (jwt) => jwt === 'admin-jwt-token',
    });
    expect(adminOk).toEqual({ authorized: true, method: 'admin_jwt' });

    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(false);

    expect(isValidIsoDate('2026-12-03')).toBe(true);
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('not-a-date')).toBe(false);
  });
});

describe('Migration 008 Security & Business Logic Regression Checks', () => {
  it('enforces subscription state transitions, product fallback, and non-admin guards', () => {
    expect(mig008).toContain("IF v_sub.status <> 'paused' THEN");
    expect(mig008).toContain("IF v_sub.status <> 'active' THEN");
    expect(mig008).toContain("IF v_sub.status <> 'pending_approval' THEN");
    expect(mig008).toContain("IF NOT public.is_admin() AND v_eff_date < CURRENT_DATE THEN");
    expect(mig008).toContain('No subscription-eligible % milk product is currently available');
  });

  it('enforces atomic stock deduction, idempotent restoration, and billed delivery protection', () => {
    expect(mig008).toContain('v_target_product.available_stock < v_sub.daily_quantity');
    expect(mig008).toContain('subscription_delivery_skipped_insufficient_stock');
    expect(mig008).toContain('SET available_stock = available_stock - v_sub.daily_quantity');
    expect(mig008).not.toContain('SET available_stock = GREATEST(0, available_stock - v_sub.daily_quantity)');
    expect(mig008).toContain("'subscription_delivery_release'");
    expect(mig008).toContain('Cannot change status of a delivery already billed on an invoice');
    expect(mig008).toContain("IF v_sub_del.status IN ('delivered', 'skipped', 'cancelled') THEN");
    expect(mig008).toContain("IF v_order.order_status IN ('delivered', 'cancelled') THEN");
    expect(mig008).toContain("ELSIF p_new_status = 'preparing' THEN");
    expect(mig008).toContain('Invalid or voided invoice for this customer');
    expect(mig008).toContain('Invalid or cancelled order for this customer');
  });

  it('enforces per-invoice outstanding_balance, FIFO payment allocation, and billed_invoice_id FK', () => {
    expect(mig008).toContain('ADD CONSTRAINT fk_sub_deliveries_billed_invoice');
    expect(mig008).toContain('outstanding_balance = GREATEST(0, v_current_total)');
    expect(mig008).toContain('ORDER BY billing_period_end ASC, created_at ASC');
    expect(mig008).toContain('SELECT COALESCE(SUM(amount), 0) INTO v_total_order_paid');
  });

  it('restricts customer profile self-updates, storage bucket MIME/size, and preserves idempotency constraints', () => {
    expect(mig008).toContain('AND customer_code = (SELECT customer_code FROM public.profiles');
    expect(mig008).toContain('AND customer_type = (SELECT customer_type FROM public.profiles');
    expect(mig008).toContain('file_size_limit = 5242880');
    expect(mig008).toContain("ARRAY['image/jpeg', 'image/png', 'image/webp']");
    expect(allSql).toContain('uq_inventory_movement_ref');
    expect(allSql).toContain('uq_sub_delivery_date_shift');
    expect(allSql).toContain('idempotency_key TEXT UNIQUE');
  });
});

describe('Frontend Service RPC Alignment & Formatting Helpers', () => {
  it('verifies every frontend supabase.rpc call matches SQL function definitions', () => {
    const servicesDir = path.join(ROOT, 'src/services');
    const serviceCode = fs
      .readdirSync(servicesDir)
      .map((f) => fs.readFileSync(path.join(servicesDir, f), 'utf8'))
      .join('\n');

    const expectedRpcs = [
      'place_order',
      'lookup_guest_order',
      'update_order_status',
      'record_inventory_adjustment',
      'update_subscription_state',
      'generate_daily_deliveries',
      'mark_delivery_status',
      'generate_customer_invoice',
      'record_customer_payment',
      'get_customer_balance',
    ];

    for (const rpc of expectedRpcs) {
      expect(serviceCode).toContain(`rpc('${rpc}'`);
      expect(allSql).toContain(`FUNCTION public.${rpc}(`);
    }

    // Verify CustomerAccountPage uses updateOwnProfile rather than admin saveCustomerProfile
    const acctCode = fs.readFileSync(
      path.join(ROOT, 'src/pages/customer/CustomerAccountPage.jsx'),
      'utf8'
    );
    expect(acctCode).toContain('updateOwnProfile(');
  });

  it('formats delivery quantities by source_type and sanitizes PostgreSQL errors', () => {
    expect(formatDeliveryQuantity({ source_type: 'subscription', quantity: 0.5 })).toBe('500 ml');
    expect(formatDeliveryQuantity({ source_type: 'order', quantity: 2 })).toBe('2 items');
    expect(formatDeliveryQuantity({ source_type: 'order', quantity: 1 })).toBe('1 item');

    expect(formatDbError({ code: '42501', message: 'permission denied for table products' })).toBe(
      'You do not have permission to perform this action.'
    );
    expect(formatDbError({ code: '23505', message: 'duplicate key value violates unique constraint "orders_pkey"' })).toBe(
      'A record with this value already exists.'
    );
    expect(formatDbError({ message: 'Insufficient stock for "Buffalo Milk". Available: 2.000' })).toContain(
      'Insufficient stock'
    );
  });
});
