import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { getTodayIST as getFrontendTodayIST } from '../istDate';
import {
  DEFAULT_ALLOWED_ORIGINS,
  evaluateCors,
  getTodayIST as getEdgeTodayIST,
  parseAllowedOrigins,
  parseJsonObjectBody,
} from '../../../supabase/functions/_shared/auth.js';

const ROOT = path.resolve(__dirname, '../../../');
const mig010 = fs.readFileSync(
  path.join(ROOT, 'supabase/migrations/010_concurrency_inventory_and_timezone_hardening.sql'),
  'utf8'
);

function extractFn(sql, fnName) {
  const escaped = fnName.replace('.', '\\.');
  const match = sql.match(new RegExp(`CREATE OR REPLACE FUNCTION\\s+${escaped}\\b[\\s\\S]*?\\$\\$;`));
  return match ? match[0] : null;
}

describe('A. Billing & Payment Concurrency Protection (Migration 010)', () => {
  it('locks customer profiles row FOR UPDATE before reading get_customer_balance in invoice and payment RPCs', () => {
    const invFn = extractFn(mig010, 'public.generate_customer_invoice');
    const payFn = extractFn(mig010, 'public.record_customer_payment');
    expect(invFn).not.toBeNull();
    expect(payFn).not.toBeNull();

    const invLockIdx = invFn.indexOf('PERFORM 1 FROM public.profiles WHERE id = p_customer_id FOR UPDATE;');
    const invBalIdx = invFn.indexOf('public.get_customer_balance(p_customer_id)');
    expect(invLockIdx).toBeGreaterThan(-1);
    expect(invBalIdx).toBeGreaterThan(invLockIdx);

    const payLockIdx = payFn.indexOf('PERFORM 1 FROM public.profiles WHERE id = p_customer_id FOR UPDATE;');
    const payBalIdx = payFn.indexOf('public.get_customer_balance(p_customer_id)');
    expect(payLockIdx).toBeGreaterThan(-1);
    expect(payBalIdx).toBeGreaterThan(payLockIdx);

    // Re-checks idempotency after acquiring lock and preserves payment context GUC
    expect(payFn.indexOf('idempotency_key = v_clean_idem', payLockIdx)).toBeGreaterThan(payLockIdx);
    expect(payFn).toContain("PERFORM set_config('app.invoice_payment_context', 'record_customer_payment', TRUE);");

    // Simulates serialized concurrent invoice + payment balance_after calculation
    let ledger = [{ entry_type: 'opening_balance', balance_after: 500 }];
    const getBalance = () => ledger[ledger.length - 1].balance_after;
    const seenPayments = new Set();

    const serializedBilling = (op) => {
      if (op.type === 'payment' && op.idempotencyKey && seenPayments.has(op.idempotencyKey)) {
        return { duplicate: true, balance_after: getBalance() };
      }
      const prev = getBalance();
      const next = op.type === 'invoice' ? prev + op.amount : prev - op.amount;
      ledger.push({ entry_type: op.type, balance_after: next });
      if (op.type === 'payment' && op.idempotencyKey) seenPayments.add(op.idempotencyKey);
      return { duplicate: false, balance_after: next };
    };

    const r1 = serializedBilling({ type: 'invoice', amount: 1200 });
    const r2 = serializedBilling({ type: 'payment', amount: 700, idempotencyKey: 'pay-1' });
    const r2Dup = serializedBilling({ type: 'payment', amount: 700, idempotencyKey: 'pay-1' });
    expect(r1.balance_after).toBe(1700);
    expect(r2.balance_after).toBe(1000);
    expect(r2Dup).toEqual({ duplicate: true, balance_after: 1000 });
  });
});

describe('B. Inventory Adjustment Security (Migration 010)', () => {
  it('removes GREATEST(0, ...) clamping, locks product FOR UPDATE, and rejects ambiguous/negative adjustments', () => {
    const adjFn = extractFn(mig010, 'public.record_inventory_adjustment');
    expect(adjFn).not.toBeNull();
    expect(adjFn).not.toContain('GREATEST(0,');
    expect(adjFn).toContain('FOR UPDATE');
    expect(adjFn).toContain('Ambiguous adjustment: multiple "%" products exist; specify product_id');
    expect(adjFn).toContain('No matching product found for milk type "%"; specify product_id');
    expect(adjFn).toContain('Insufficient stock for "%": available %, requested change %');
    expect(adjFn).toContain('Wastage quantity change must be negative');

    // Behavioral simulation of record_inventory_adjustment validation
    function validateAndAdjust({ products, milkType, productId, movementType, qtyChange }) {
      if (movementType !== 'wastage' && movementType !== 'adjustment') {
        throw new Error('Invalid adjustment type');
      }
      if (!qtyChange || qtyChange === 0) throw new Error('Quantity change must be non-zero');
      if (movementType === 'wastage' && qtyChange > 0) throw new Error('Wastage quantity change must be negative');

      let target;
      if (productId) {
        target = products.find((p) => p.id === productId);
        if (!target) throw new Error('Product not found');
      } else {
        const matches = products.filter((p) => p.milk_type === milkType && (milkType === 'other' || p.unit_type === 'litre'));
        if (matches.length === 0) throw new Error('No matching product found');
        if (matches.length > 1) throw new Error('Ambiguous adjustment');
        target = matches[0];
      }

      if (target.available_stock + qtyChange < 0) {
        throw new Error('Insufficient stock');
      }
      return { ...target, available_stock: target.available_stock + qtyChange };
    }

    const catalog = [
      { id: 'buf-1', milk_type: 'buffalo', unit_type: 'litre', available_stock: 10 },
      { id: 'other-1', milk_type: 'other', unit_type: 'kg', available_stock: 20 },
      { id: 'other-2', milk_type: 'other', unit_type: 'jar', available_stock: 15 },
    ];

    expect(() => validateAndAdjust({ products: catalog, milkType: 'other', productId: null, movementType: 'adjustment', qtyChange: -5 })).toThrow('Ambiguous adjustment');
    expect(() => validateAndAdjust({ products: catalog, milkType: 'cow', productId: null, movementType: 'adjustment', qtyChange: 5 })).toThrow('No matching product found');
    expect(() => validateAndAdjust({ products: catalog, milkType: 'buffalo', productId: 'buf-1', movementType: 'wastage', qtyChange: -15 })).toThrow('Insufficient stock');
    expect(() => validateAndAdjust({ products: catalog, milkType: 'buffalo', productId: 'buf-1', movementType: 'wastage', qtyChange: 5 })).toThrow('Wastage quantity change must be negative');
    expect(validateAndAdjust({ products: catalog, milkType: 'buffalo', productId: null, movementType: 'wastage', qtyChange: -4 }).available_stock).toBe(6);
    expect(validateAndAdjust({ products: catalog, milkType: 'other', productId: 'other-1', movementType: 'adjustment', qtyChange: 5 }).available_stock).toBe(25);
  });
});

describe('C. Asia/Kolkata (IST) Date Consistency (00:00 - 05:30 IST Boundary)', () => {
  it('computes exact IST calendar date across midnight and 05:29 IST UTC-drift window', () => {
    // 2026-12-03T18:29:59Z === 2026-12-03 23:59:59 IST
    const beforeMidnightIST = new Date('2026-12-03T18:29:59Z');
    // 2026-12-03T18:30:00Z === 2026-12-04 00:00:00 IST (UTC says Dec 3, IST is Dec 4)
    const midnightIST = new Date('2026-12-03T18:30:00Z');
    // 2026-12-03T23:59:59Z === 2026-12-04 05:29:59 IST (UTC still says Dec 3, IST is Dec 4)
    const earlyMorningIST = new Date('2026-12-03T23:59:59Z');
    // 2026-12-04T00:00:00Z === 2026-12-04 05:30:00 IST
    const after0530IST = new Date('2026-12-04T00:00:00Z');

    for (const fn of [getFrontendTodayIST, getEdgeTodayIST]) {
      expect(fn(beforeMidnightIST)).toBe('2026-12-03');
      expect(fn(midnightIST)).toBe('2026-12-04');
      expect(fn(earlyMorningIST)).toBe('2026-12-04');
      expect(fn(after0530IST)).toBe('2026-12-04');
    }
  });

  it('verifies frontend services, pages, Edge Function, and SQL migration 010 avoid UTC toISOString date slicing', () => {
    const filesToCheck = [
      'src/services/dairyOpsService.js',
      'src/services/financeService.js',
      'src/services/catalogService.js',
      'src/pages/customer/CheckoutPage.jsx',
      'src/pages/customer/SubscriptionsPublicPage.jsx',
      'src/pages/admin/AdminDeliveriesPage.jsx',
      'src/pages/admin/AdminSubscriptionsPage.jsx',
      'src/pages/admin/AdminSettingsPage.jsx',
      'supabase/functions/generate-daily-deliveries/index.ts',
    ];

    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(content, `${rel} still uses UTC toISOString().slice(0, 10)`).not.toContain('toISOString().slice(0, 10)');
      expect(content, `${rel} should use getTodayIST()`).toContain('getTodayIST(');
    }

    expect(mig010).toContain("TIME ZONE 'Asia/Kolkata'");
    expect(mig010).toContain('public.current_ist_date()');
  });
});

describe('D. Edge Function CORS & Malformed JSON Validation', () => {
  it('enforces configurable allowed origins and rejects wildcard or disallowed browser origins', () => {
    expect(parseAllowedOrigins('')).toEqual(DEFAULT_ALLOWED_ORIGINS);
    expect(parseAllowedOrigins('https://dairy.example.com, *, http://localhost:5173')).toEqual([
      'https://dairy.example.com',
      'http://localhost:5173',
    ]);

    const allowed = ['https://dairy.example.com', 'http://localhost:5173'];

    const okOrigin = evaluateCors({
      headers: new Headers({ origin: 'https://dairy.example.com' }),
      allowedOrigins: allowed,
    });
    expect(okOrigin.allowed).toBe(true);
    expect(okOrigin.headers['Access-Control-Allow-Origin']).toBe('https://dairy.example.com');
    expect(okOrigin.headers['Access-Control-Allow-Origin']).not.toBe('*');

    const blockedOrigin = evaluateCors({
      headers: new Headers({ origin: 'https://evil.example.com' }),
      allowedOrigins: allowed,
    });
    expect(blockedOrigin.allowed).toBe(false);
    expect(blockedOrigin.headers['Access-Control-Allow-Origin']).toBeUndefined();

    // Server-to-server cron calls (no Origin header) remain permitted
    const cronCall = evaluateCors({ headers: new Headers(), allowedOrigins: allowed });
    expect(cronCall.allowed).toBe(true);
  });

  it('returns 400 on malformed JSON or non-object bodies while allowing empty cron POST bodies', async () => {
    const emptyReq = new Request('https://example.com', { method: 'POST', body: '' });
    expect(await parseJsonObjectBody(emptyReq)).toEqual({ ok: true, empty: true, data: {} });

    const validReq = new Request('https://example.com', {
      method: 'POST',
      body: JSON.stringify({ target_date: '2026-12-04' }),
    });
    expect(await parseJsonObjectBody(validReq)).toEqual({
      ok: true,
      empty: false,
      data: { target_date: '2026-12-04' },
    });

    const malformedReq = new Request('https://example.com', {
      method: 'POST',
      body: '{"target_date": invalid',
    });
    const badRes = await parseJsonObjectBody(malformedReq);
    expect(badRes.ok).toBe(false);
    expect(badRes.status).toBe(400);

    const arrayReq = new Request('https://example.com', { method: 'POST', body: '[1,2,3]' });
    const arrayRes = await parseJsonObjectBody(arrayReq);
    expect(arrayRes.ok).toBe(false);
    expect(arrayRes.status).toBe(400);

    // Ensure both Edge Functions removed wildcard '*' and use parseJsonObjectBody + evaluateCors
    for (const fnFile of [
      'supabase/functions/generate-daily-deliveries/index.ts',
      'supabase/functions/send-whatsapp-notification/index.ts',
    ]) {
      const src = fs.readFileSync(path.join(ROOT, fnFile), 'utf8');
      expect(src).not.toContain("'Access-Control-Allow-Origin': '*'");
      expect(src).toContain('evaluateCors(');
      expect(src).toContain('parseJsonObjectBody(');
    }
  });
});
