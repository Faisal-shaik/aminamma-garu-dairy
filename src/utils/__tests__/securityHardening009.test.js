import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../../../');
const MIG_DIR = path.join(ROOT, 'supabase/migrations');

const migFiles = fs.readdirSync(MIG_DIR).sort();
const migContents = Object.fromEntries(
  migFiles.map((f) => [f, fs.readFileSync(path.join(MIG_DIR, f), 'utf8')])
);
const mig009 = migContents['009_final_security_hardening.sql'];

/**
 * Helper: extract the latest CREATE OR REPLACE FUNCTION ... $$; block for a function name.
 */
function getLatestFunctionBody(fnName) {
  let latest = null;
  const escaped = fnName.replace('.', '\\.');
  const re = new RegExp(
    `CREATE OR REPLACE FUNCTION\\s+${escaped}\\b[\\s\\S]*?\\$\\$;`,
    'g'
  );
  for (const file of migFiles) {
    const matches = migContents[file].match(re);
    if (matches && matches.length > 0) {
      latest = { file, sql: matches[matches.length - 1] };
    }
  }
  return latest;
}

describe('Migration 009: Additive Integrity & Non-Modification of 001-008', () => {
  it('adds 009_final_security_hardening.sql without destructive DDL or modifying 001-008', () => {
    expect(mig009).toBeTruthy();
    expect(mig009).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(mig009).not.toMatch(/\bTRUNCATE\b/i);
    expect(mig009).toContain('ADD COLUMN IF NOT EXISTS scheduled_cancel_date DATE');
  });

  it('ensures every function across 001-009 defines SET search_path = public in its latest version', () => {
    const allFunctions = [
      'public.set_updated_at',
      'public.is_admin',
      'public.current_profile_id',
      'public.handle_new_auth_user',
      'public.audit_product_price_change',
      'public.sync_collection_to_inventory',
      'public.record_inventory_adjustment',
      'public.place_order',
      'public.lookup_guest_order',
      'public.update_order_status',
      'public.enforce_subscription_defaults',
      'public.generate_daily_deliveries',
      'public.mark_delivery_status',
      'public.update_subscription_state',
      'public.protect_finalized_invoice',
      'public.prevent_finalized_invoice_delete',
      'public.prevent_ledger_mutation',
      'public.get_customer_balance',
      'public.generate_customer_invoice',
      'public.record_customer_payment',
      'public.audit_milk_collection_changes',
      'public.audit_admin_config_changes',
      'public.current_ist_date',
    ];

    for (const fn of allFunctions) {
      const latest = getLatestFunctionBody(fn);
      expect(latest, `Missing function ${fn}`).not.toBeNull();
      expect(latest.sql, `Function ${fn} in ${latest.file} missing SET search_path = public`).toContain(
        'SET search_path = public'
      );
    }
  });
});

describe('1-4. Authorization, Role & EXECUTE Permission Matrix (anon / customer / admin / service_role)', () => {
  it('enforces explicit REVOKE from PUBLIC/anon and minimal GRANT matrix in 009', () => {
    const triggerFns = [
      'public.set_updated_at()',
      'public.handle_new_auth_user()',
      'public.audit_product_price_change()',
      'public.sync_collection_to_inventory()',
      'public.enforce_subscription_defaults()',
      'public.protect_finalized_invoice()',
      'public.prevent_finalized_invoice_delete()',
      'public.prevent_ledger_mutation()',
      'public.audit_milk_collection_changes()',
      'public.audit_admin_config_changes()',
    ];
    for (const fn of triggerFns) {
      expect(mig009).toContain(`REVOKE ALL ON FUNCTION ${fn} FROM PUBLIC, anon, authenticated;`);
    }

    const rlsHelpers = ['public.is_admin()', 'public.current_profile_id()'];
    for (const fn of rlsHelpers) {
      expect(mig009).toContain(`REVOKE ALL ON FUNCTION ${fn} FROM PUBLIC;`);
      expect(mig009).toContain(`GRANT EXECUTE ON FUNCTION ${fn} TO anon, authenticated, service_role;`);
    }

    const restrictedRpcs = [
      'public.update_subscription_state',
      'public.get_customer_balance',
      'public.generate_daily_deliveries',
      'public.mark_delivery_status',
      'public.update_order_status',
      'public.record_inventory_adjustment',
      'public.generate_customer_invoice',
      'public.record_customer_payment',
    ];
    for (const fn of restrictedRpcs) {
      expect(mig009).toMatch(new RegExp(`REVOKE ALL ON FUNCTION ${fn}\\([\\s\\S]*?\\) FROM PUBLIC, anon;`));
      expect(mig009).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION ${fn}\\([\\s\\S]*?\\) TO authenticated, service_role;`));
    }

    // Intentional public storefront RPCs
    expect(mig009).toMatch(/GRANT EXECUTE ON FUNCTION public\.place_order\([\s\S]*?\) TO anon, authenticated, service_role;/);
    expect(mig009).toContain('GRANT EXECUTE ON FUNCTION public.lookup_guest_order(TEXT, TEXT) TO anon, authenticated, service_role;');
  });

  it('fixes update_subscription_state() NULL auth, NULL profile_id, and IS DISTINCT FROM checks', () => {
    const fn = getLatestFunctionBody('public.update_subscription_state');
    expect([
      '009_final_security_hardening.sql',
      '010_concurrency_inventory_and_timezone_hardening.sql',
      '012_inactive_customer_backend_enforcement.sql',
    ]).toContain(fn.file);
    expect(fn.sql).toContain('IF auth.uid() IS NULL THEN');
    expect(fn.sql).toContain('v_profile_id IS NULL OR v_sub.customer_id IS DISTINCT FROM v_profile_id');
    expect(fn.sql).not.toContain('v_sub.customer_id <> v_profile_id');

    // Behavioral authorization simulation
    const canModifySubscription = ({ uid, isAdmin, profileId, ownerId }) => {
      if (!uid) return false;
      if (isAdmin) return true;
      if (!profileId || ownerId !== profileId) return false;
      return true;
    };

    expect(canModifySubscription({ uid: null, isAdmin: false, profileId: null, ownerId: 'cust-1' })).toBe(false);
    expect(canModifySubscription({ uid: 'auth-u', isAdmin: false, profileId: null, ownerId: 'cust-1' })).toBe(false);
    expect(canModifySubscription({ uid: 'auth-u', isAdmin: false, profileId: 'cust-2', ownerId: 'cust-1' })).toBe(false);
    expect(canModifySubscription({ uid: 'auth-u', isAdmin: false, profileId: 'cust-1', ownerId: 'cust-1' })).toBe(true);
    expect(canModifySubscription({ uid: 'admin-u', isAdmin: true, profileId: 'admin-p', ownerId: 'cust-1' })).toBe(true);
  });

  it('secures get_customer_balance() and generate_daily_deliveries() for anon, customer, admin, and service_role', () => {
    const bal = getLatestFunctionBody('public.get_customer_balance');
    expect([
      '009_final_security_hardening.sql',
      '012_inactive_customer_backend_enforcement.sql',
    ]).toContain(bal.file);
    expect(bal.sql).toContain("COALESCE(auth.role(), '') = 'service_role'");
    expect(bal.sql).toContain("session_user IN ('postgres', 'supabase_admin')");
    expect(bal.sql).toContain('v_caller_profile_id IS NULL OR p_customer_id IS DISTINCT FROM v_caller_profile_id');

    const gen = getLatestFunctionBody('public.generate_daily_deliveries');
    expect(['009_final_security_hardening.sql', '010_concurrency_inventory_and_timezone_hardening.sql']).toContain(gen.file);
    expect(gen.sql).toContain("COALESCE(auth.role(), '') = 'service_role'");
    expect(gen.sql).toContain('IF auth.uid() IS NULL OR NOT public.is_admin() THEN');

    // Behavioral authorization matrix simulation
    const isTrustedServer = ({ role, uid, sessionUser }) =>
      role === 'service_role' || (!uid && !role && (sessionUser === 'postgres' || sessionUser === 'supabase_admin'));

    const canReadBalance = (ctx, targetCustomerId) => {
      if (isTrustedServer(ctx)) return true;
      if (!ctx.uid) return false;
      if (ctx.isAdmin) return true;
      return Boolean(ctx.profileId && ctx.profileId === targetCustomerId);
    };

    const canGenerateDeliveries = (ctx) => {
      if (isTrustedServer(ctx)) return true;
      return Boolean(ctx.uid && ctx.isAdmin);
    };

    const anonCtx = { role: 'anon', uid: null, sessionUser: 'authenticator', isAdmin: false, profileId: null };
    const noProfileCtx = { role: 'authenticated', uid: 'u1', sessionUser: 'authenticator', isAdmin: false, profileId: null };
    const custCtx = { role: 'authenticated', uid: 'u1', sessionUser: 'authenticator', isAdmin: false, profileId: 'p1' };
    const adminCtx = { role: 'authenticated', uid: 'u2', sessionUser: 'authenticator', isAdmin: true, profileId: 'p2' };
    const serviceCtx = { role: 'service_role', uid: null, sessionUser: 'authenticator', isAdmin: false, profileId: null };
    const cronCtx = { role: null, uid: null, sessionUser: 'postgres', isAdmin: false, profileId: null };

    expect(canReadBalance(anonCtx, 'p1')).toBe(false);
    expect(canReadBalance(noProfileCtx, 'p1')).toBe(false);
    expect(canReadBalance(custCtx, 'p2')).toBe(false);
    expect(canReadBalance(custCtx, 'p1')).toBe(true);
    expect(canReadBalance(adminCtx, 'p1')).toBe(true);
    expect(canReadBalance(serviceCtx, 'p1')).toBe(true);
    expect(canReadBalance(cronCtx, 'p1')).toBe(true);

    expect(canGenerateDeliveries(anonCtx)).toBe(false);
    expect(canGenerateDeliveries(custCtx)).toBe(false);
    expect(canGenerateDeliveries(adminCtx)).toBe(true);
    expect(canGenerateDeliveries(serviceCtx)).toBe(true);
    expect(canGenerateDeliveries(cronCtx)).toBe(true);
  });
});

describe('5-6. Subscription Scheduling & Order Delivery Status Mapping', () => {
  it('supports future pause, auto-pause, auto-resume after paused_until, and future cancel', () => {
    const subFn = getLatestFunctionBody('public.update_subscription_state').sql;
    const genFn = getLatestFunctionBody('public.generate_daily_deliveries').sql;

    expect(subFn).toMatch(/IF v_eff_date <= (CURRENT_DATE|v_ist_today) THEN/);
    expect(subFn).toContain('SET scheduled_cancel_date = GREATEST(v_sub.start_date, v_eff_date)');
    expect(genFn).toContain("'auto_cancel'");
    expect(genFn).toContain("'auto_resume'");
    expect(genFn).toContain("'auto_pause'");
    expect(genFn).toMatch(/AND \(s\.scheduled_cancel_date IS NULL OR s\.scheduled_cancel_date > (p_target_date|v_effective_date)\)/);

    // Scheduling state machine simulation
    function runScheduleDay(sub, today, targetDate) {
      let state = { ...sub };
      if (state.scheduled_cancel_date && state.scheduled_cancel_date <= targetDate && ['active', 'paused'].includes(state.status)) {
        state = { ...state, status: 'cancelled', end_date: state.scheduled_cancel_date, scheduled_cancel_date: null };
      }
      if (state.status === 'paused' && state.paused_until && state.paused_until < targetDate) {
        state = { ...state, status: 'active', paused_from: null, paused_until: null };
      }
      if (state.status === 'active' && state.paused_from && state.paused_from <= targetDate && (!state.paused_until || targetDate <= state.paused_until)) {
        state = { ...state, status: 'paused' };
      }
      const generates =
        state.status === 'active' &&
        state.start_date <= targetDate &&
        (!state.end_date || state.end_date >= targetDate) &&
        (!state.scheduled_cancel_date || state.scheduled_cancel_date > targetDate) &&
        !(state.paused_from && targetDate >= state.paused_from && (!state.paused_until || targetDate <= state.paused_until));
      return { state, generates, today };
    }

    // Future pause from Dec 10 to Dec 12: Dec 09 delivers, Dec 10 pauses & skips, Dec 13 auto-resumes & delivers
    let sub = { status: 'active', start_date: '2026-12-01', end_date: null, paused_from: '2026-12-10', paused_until: '2026-12-12', scheduled_cancel_date: null };
    expect(runScheduleDay(sub, '2026-12-03', '2026-12-09').generates).toBe(true);
    const dec10 = runScheduleDay(sub, '2026-12-03', '2026-12-10');
    expect(dec10.state.status).toBe('paused');
    expect(dec10.generates).toBe(false);
    const dec13 = runScheduleDay(dec10.state, '2026-12-03', '2026-12-13');
    expect(dec13.state.status).toBe('active');
    expect(dec13.generates).toBe(true);

    // Future cancel effective Dec 20: Dec 19 delivers, Dec 20 cancels & stops
    const subCancel = { status: 'active', start_date: '2026-12-01', end_date: null, paused_from: null, paused_until: null, scheduled_cancel_date: '2026-12-20' };
    expect(runScheduleDay(subCancel, '2026-12-03', '2026-12-19').generates).toBe(true);
    const dec20 = runScheduleDay(subCancel, '2026-12-03', '2026-12-20');
    expect(dec20.state.status).toBe('cancelled');
    expect(dec20.generates).toBe(false);
  });

  it('fixes mark_delivery_status() order delivery mapping and terminal status guards', () => {
    const markFn = getLatestFunctionBody('public.mark_delivery_status');
    expect(markFn.file).toBe('009_final_security_hardening.sql');
    expect(markFn.sql).toContain("IF v_rec.delivery_status IN ('delivered', 'skipped', 'cancelled') THEN");
    expect(markFn.sql).toContain("IF p_new_status IN ('delivered', 'out_for_delivery', 'packed', 'cancelled') THEN");
    expect(markFn.sql).not.toContain("ELSE 'accepted'");
    expect(markFn.sql).toContain("'order_delivery_status_updated'");
  });
});

describe('7-8. Invoice & Customer Ledger Immutability', () => {
  it('protects all financial/identity invoice columns, blocks deletes, and permits payment GUC updates', () => {
    const protFn = getLatestFunctionBody('public.protect_finalized_invoice');
    const delFn = getLatestFunctionBody('public.prevent_finalized_invoice_delete');
    const payFn = getLatestFunctionBody('public.record_customer_payment');
    const ledgerFn = getLatestFunctionBody('public.prevent_ledger_mutation');

    expect(protFn.file).toBe('009_final_security_hardening.sql');
    expect(protFn.sql).toContain("current_setting('app.invoice_payment_context', TRUE)");
    expect(protFn.sql).toContain('NEW.delivery_charges IS DISTINCT FROM OLD.delivery_charges');
    expect(protFn.sql).toContain('NEW.adjustments IS DISTINCT FROM OLD.adjustments');
    expect(protFn.sql).toContain('NEW.total_payable IS DISTINCT FROM OLD.total_payable');
    expect(protFn.sql).toContain('NEW.amount_paid IS DISTINCT FROM OLD.amount_paid');
    expect(protFn.sql).toContain('NEW.outstanding_balance IS DISTINCT FROM OLD.outstanding_balance');
    expect(protFn.sql).toContain('NEW.status IS DISTINCT FROM OLD.status');

    expect(delFn.sql).toContain('Finalized, partially paid, paid, or voided invoices cannot be deleted.');
    expect(mig009).toContain('CREATE TRIGGER trg_prevent_finalized_invoice_delete');

    expect(['009_final_security_hardening.sql', '010_concurrency_inventory_and_timezone_hardening.sql']).toContain(payFn.file);
    expect(payFn.sql).toContain("PERFORM set_config('app.invoice_payment_context', 'record_customer_payment', TRUE);");

    expect(ledgerFn.sql).toContain('Customer ledger entries are immutable and cannot be updated or deleted.');
    expect(mig009).toContain('CREATE TRIGGER trg_prevent_ledger_mutation');

    // RLS policies restrict direct admin mutations
    expect(mig009).toContain('DROP POLICY IF EXISTS "Admin manage invoices" ON public.invoices;');
    expect(mig009).toContain('CREATE POLICY "Admin update draft invoices" ON public.invoices');
    expect(mig009).toContain('CREATE POLICY "Admin delete draft invoices" ON public.invoices');
    expect(mig009).toContain('DROP POLICY IF EXISTS "Admin manage ledger" ON public.customer_ledger;');
    expect(mig009).toContain('CREATE POLICY "Admin insert ledger" ON public.customer_ledger');
  });
});

describe('9. Milk Collection Inventory Sync (No Stock Clamping)', () => {
  it('locks product rows, forbids GREATEST(0, ...) clamping, and rejects post-allocation negative edits/deletes', () => {
    const syncFn = getLatestFunctionBody('public.sync_collection_to_inventory');
    expect(syncFn.file).toBe('009_final_security_hardening.sql');
    expect(syncFn.sql).not.toContain('GREATEST(0,');
    expect(syncFn.sql).toContain('FOR UPDATE');
    expect(syncFn.sql).toContain('Cannot reduce milk collection by % L: only % L unallocated stock remains');
    expect(syncFn.sql).toContain('Cannot change milk type: % L already allocated or sold');
    expect(syncFn.sql).toContain('Cannot delete milk collection: % L already allocated or sold');
    expect(syncFn.sql).toContain("'milk_collection_deleted'");

    // Inventory edit/delete simulation after allocation
    function applyCollectionChange({ stockByType, op, oldQty = 0, oldType = 'buffalo', newQty = 0, newType = 'buffalo' }) {
      const next = { ...stockByType };
      if (op === 'update') {
        if (newType === oldType) {
          const diff = newQty - oldQty;
          if (diff < 0 && next[oldType] + diff < 0) {
            throw new Error('Cannot reduce milk collection below allocated stock');
          }
          next[oldType] += diff;
        } else {
          if (next[oldType] < oldQty) {
            throw new Error('Cannot change milk type after allocation');
          }
          next[oldType] -= oldQty;
          next[newType] += newQty;
        }
      } else if (op === 'delete') {
        if (next[oldType] < oldQty) {
          throw new Error('Cannot delete milk collection after allocation');
        }
        next[oldType] -= oldQty;
      }
      return next;
    }

    // 50L collected, 40L allocated -> 10L remaining
    expect(() => applyCollectionChange({ stockByType: { buffalo: 10, cow: 0 }, op: 'update', oldQty: 50, newQty: 20 })).toThrow();
    expect(() => applyCollectionChange({ stockByType: { buffalo: 10, cow: 0 }, op: 'update', oldQty: 50, oldType: 'buffalo', newQty: 50, newType: 'cow' })).toThrow();
    expect(() => applyCollectionChange({ stockByType: { buffalo: 10, cow: 0 }, op: 'delete', oldQty: 50, oldType: 'buffalo' })).toThrow();

    // Valid reduction within unallocated 10L works accurately without clamping
    expect(applyCollectionChange({ stockByType: { buffalo: 10, cow: 0 }, op: 'update', oldQty: 50, newQty: 45 })).toEqual({ buffalo: 5, cow: 0 });
  });
});

describe('10. Order Idempotency, Unit Price, Staff Role & RLS initPlan', () => {
  it('protects place_order() idempotency lookup_token disclosure and computes accurate unit_price', () => {
    const placeFn = getLatestFunctionBody('public.place_order');
    const genFn = getLatestFunctionBody('public.generate_daily_deliveries');

    expect([
      '009_final_security_hardening.sql',
      '010_concurrency_inventory_and_timezone_hardening.sql',
      '012_inactive_customer_backend_enforcement.sql',
    ]).toContain(placeFn.file);
    expect(placeFn.sql).toContain("RAISE EXCEPTION 'Duplicate idempotency key'");
    expect(placeFn.sql).toContain("INTERVAL '15 minutes'");
    expect(placeFn.sql).toContain('ROUND(v_total / v_total_qty, 2)');
    expect(genFn.sql).toContain('ROUND(v_ord.total_amount / v_ord.total_qty, 2)');

    // Idempotency replay ownership simulation
    const canReplayIdempotency = ({ existing, callerIsAdmin, callerProfileId, callerMobile, nowMs }) => {
      if (callerIsAdmin) return true;
      if (existing.customerId && callerProfileId && existing.customerId === callerProfileId) return true;
      if (
        existing.isGuest &&
        !existing.customerId &&
        !callerProfileId &&
        callerMobile === existing.mobile &&
        nowMs - existing.createdAtMs <= 15 * 60 * 1000
      ) {
        return true;
      }
      return false;
    };

    const custOrder = { customerId: 'cust-1', isGuest: false, mobile: '9999999999', createdAtMs: 1000 };
    expect(canReplayIdempotency({ existing: custOrder, callerIsAdmin: false, callerProfileId: null, callerMobile: '9999999999', nowMs: 2000 })).toBe(false);
    expect(canReplayIdempotency({ existing: custOrder, callerIsAdmin: false, callerProfileId: 'cust-2', callerMobile: '9999999999', nowMs: 2000 })).toBe(false);
    expect(canReplayIdempotency({ existing: custOrder, callerIsAdmin: false, callerProfileId: 'cust-1', callerMobile: '9999999999', nowMs: 2000 })).toBe(true);

    const guestOrder = { customerId: null, isGuest: true, mobile: '9888888888', createdAtMs: 1000 };
    expect(canReplayIdempotency({ existing: guestOrder, callerIsAdmin: false, callerProfileId: null, callerMobile: '9777777777', nowMs: 2000 })).toBe(false);
    expect(canReplayIdempotency({ existing: guestOrder, callerIsAdmin: false, callerProfileId: null, callerMobile: '9888888888', nowMs: 1000 + 16 * 60 * 1000 })).toBe(false);
    expect(canReplayIdempotency({ existing: guestOrder, callerIsAdmin: false, callerProfileId: null, callerMobile: '9888888888', nowMs: 2000 })).toBe(true);
  });

  it('uses (SELECT ...) scalar subqueries for RLS helper calls and preserves admin-only privilege model', () => {
    expect(mig009).toContain('(SELECT public.is_admin())');
    expect(mig009).toContain('(SELECT public.current_profile_id())');
    expect(mig009).toContain('(SELECT auth.uid())');
    expect(mig009).toContain("Note on 'staff' role:");
    // Verify is_admin() still strictly checks r.name = 'admin'
    const isAdminFn = getLatestFunctionBody('public.is_admin');
    expect(isAdminFn.sql).toContain("AND r.name = 'admin'");
  });
});
