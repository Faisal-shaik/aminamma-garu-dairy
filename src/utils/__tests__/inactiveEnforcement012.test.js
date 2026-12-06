import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../../../');
const MIG_DIR = path.join(ROOT, 'supabase/migrations');

const migFiles = fs.readdirSync(MIG_DIR).sort();
const migContents = Object.fromEntries(
  migFiles.map((f) => [f, fs.readFileSync(path.join(MIG_DIR, f), 'utf8')])
);
const mig011 = migContents['011_table_privileges_and_column_security.sql'];
const mig012 = migContents['012_inactive_customer_backend_enforcement.sql'];
const mig009 = migContents['009_final_security_hardening.sql'];
const mig001 = migContents['001_core_auth_and_settings.sql'];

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

/**
 * Behavioral model of backend authorization post-migration 012.
 * Mirrors PostgreSQL helpers is_admin(), current_profile_id(), RLS policies,
 * and SECURITY DEFINER RPC checks in 001-012.
 */
function createAuthModel(profiles) {
  const getProfileByUid = (uid) => (uid ? profiles.find((p) => p.userId === uid) || null : null);

  const currentProfileId = (ctx) => {
    if (!ctx.uid) return null;
    const prof = getProfileByUid(ctx.uid);
    if (!prof || prof.isActive !== true) return null;
    return prof.id;
  };

  const isAdmin = (ctx) => {
    if (!ctx.uid) return false;
    const prof = getProfileByUid(ctx.uid);
    return Boolean(prof && prof.role === 'admin' && prof.isActive === true);
  };

  const canReadOwnProfile = (ctx, targetUid) =>
    (ctx.uid !== null && targetUid === ctx.uid) || isAdmin(ctx);

  const canUpdateOwnProfile = (ctx, targetUid) =>
    (ctx.uid !== null &&
      targetUid === ctx.uid &&
      getProfileByUid(ctx.uid)?.isActive === true) ||
    isAdmin(ctx);

  const canAccessCustomerOwnedRow = (ctx, ownerProfileId) =>
    isAdmin(ctx) ||
    (currentProfileId(ctx) !== null && ownerProfileId === currentProfileId(ctx));

  const placeOrder = (ctx) => {
    if (ctx.uid !== null) {
      const prof = getProfileByUid(ctx.uid);
      if (!prof || prof.isActive !== true) {
        return { allowed: false, reason: 'Unauthorized: user account is inactive' };
      }
      return { allowed: true, isGuest: false, customerId: prof.id };
    }
    return { allowed: true, isGuest: true, customerId: null };
  };

  const updateSubscriptionState = (ctx, subOwnerId) => {
    if (!ctx.uid) return { allowed: false, reason: 'Unauthorized: authentication required' };
    const profileId = currentProfileId(ctx);
    if (!isAdmin(ctx) && profileId === null) {
      return { allowed: false, reason: 'Unauthorized: active account required' };
    }
    if (!isAdmin(ctx) && subOwnerId !== profileId) {
      return { allowed: false, reason: 'Unauthorized to modify this subscription' };
    }
    return { allowed: true };
  };

  const getCustomerBalance = (ctx, targetCustomerId) => {
    const trustedServer =
      ctx.role === 'service_role' ||
      (!ctx.uid && !ctx.role && (ctx.sessionUser === 'postgres' || ctx.sessionUser === 'supabase_admin'));
    if (!trustedServer) {
      if (!ctx.uid) return { allowed: false, reason: 'Unauthorized: authentication required' };
      const callerProfileId = currentProfileId(ctx);
      if (!isAdmin(ctx) && (callerProfileId === null || targetCustomerId !== callerProfileId)) {
        return {
          allowed: false,
          reason:
            callerProfileId === null
              ? 'Unauthorized: active customer account required'
              : 'Unauthorized: cannot access another customer balance',
        };
      }
    }
    return { allowed: true };
  };

  const recordCustomerPayment = (ctx) => {
    if (!isAdmin(ctx)) return { allowed: false, reason: 'Unauthorized: admin access required' };
    return { allowed: true };
  };

  return {
    currentProfileId,
    isAdmin,
    canReadOwnProfile,
    canUpdateOwnProfile,
    canAccessCustomerOwnedRow,
    placeOrder,
    updateSubscriptionState,
    getCustomerBalance,
    recordCustomerPayment,
  };
}

describe('Migration 012: SQL Hardening, Non-Destructive Compatibility with 011 & RPC Preservation', () => {
  it('exists as additive migration 012 and conflicts with nothing in 011', () => {
    expect(mig012).toBeTruthy();
    expect(mig012).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(mig012).not.toMatch(/\bGRANT\s+ALL\b/i);
    expect(mig012).not.toMatch(/\bDROP\s+TRIGGER\b/i);

    // 011 grants & Public read products remain complementary
    expect(mig011).toContain('CREATE POLICY "Public read products" ON public.products');
    expect(mig011).toContain('(SELECT public.current_profile_id())');
    expect(mig012).not.toContain('ON public.products');
    expect(mig012).not.toContain('ON ALL TABLES');
  });

  it('hardens current_profile_id() and preserves is_admin() active-account enforcement + search_path', () => {
    const curProf = getLatestFunctionBody('public.current_profile_id');
    expect(curProf.file).toBe('012_inactive_customer_backend_enforcement.sql');
    expect(curProf.sql).toContain('AND is_active = TRUE');
    expect(curProf.sql).toContain('SET search_path = public');
    expect(curProf.sql).toContain('SECURITY DEFINER');

    const adminFn = getLatestFunctionBody('public.is_admin');
    expect(adminFn.sql).toContain('AND p.is_active = TRUE');
    expect(adminFn.sql).toContain("AND r.name = 'admin'");
    expect(adminFn.sql).toContain('SET search_path = public');
    expect(mig001).toContain('CREATE OR REPLACE FUNCTION public.is_admin()');
  });

  it('hardens "Users update own profile" while keeping auth bootstrap ("Users read own profile") and admin reactivation intact', () => {
    expect(mig012).toMatch(/DROP\s+POLICY\s+IF\s+EXISTS\s+"Users update own profile"\s+ON\s+public\.profiles;/i);
    expect(mig012).toContain('CREATE POLICY "Users update own profile" ON public.profiles');
    expect(mig012).toMatch(/USING\s*\(\s*user_id\s*=\s*\(SELECT auth\.uid\(\)\)\s+AND\s+is_active\s*=\s*TRUE\s*\)/i);
    expect(mig012).toContain('AND is_active = TRUE');
    expect(mig012).toContain('AND role_id = (SELECT role_id FROM public.profiles');

    // Auth bootstrap & admin reactivation policies from 009 remain untouched
    expect(mig009).toContain('CREATE POLICY "Users read own profile" ON public.profiles');
    expect(mig009).toContain('CREATE POLICY "Admin full access profiles" ON public.profiles');
  });

  it('hardens place_order(), update_subscription_state(), and get_customer_balance() while preserving guest lookup & EXECUTE grants', () => {
    const placeFn = getLatestFunctionBody('public.place_order');
    expect(placeFn.file).toBe('012_inactive_customer_backend_enforcement.sql');
    expect(placeFn.sql).toContain('IF auth.uid() IS NOT NULL THEN');
    expect(placeFn.sql).toContain('IF NOT FOUND OR v_caller_profile.is_active IS NOT TRUE THEN');
    expect(placeFn.sql).toContain("RAISE EXCEPTION 'Unauthorized: user account is inactive'");
    expect(placeFn.sql).toContain('SET search_path = public');
    expect(placeFn.sql).toContain('(v_profile_id IS NULL)');

    const subFn = getLatestFunctionBody('public.update_subscription_state');
    expect(subFn.file).toBe('012_inactive_customer_backend_enforcement.sql');
    expect(subFn.sql).toContain('IF NOT public.is_admin() AND v_profile_id IS NULL THEN');
    expect(subFn.sql).toContain("RAISE EXCEPTION 'Unauthorized: active account required'");

    const balFn = getLatestFunctionBody('public.get_customer_balance');
    expect(balFn.file).toBe('012_inactive_customer_backend_enforcement.sql');
    expect(balFn.sql).toContain("RAISE EXCEPTION 'Unauthorized: active customer account required'");

    // Grants re-affirmed in 012 and lookup_guest_order preserved in 009
    expect(mig012).toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.place_order\b[\s\S]*?\bTO\s+anon,\s*authenticated,\s*service_role;/i);
    expect(mig012).toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.update_subscription_state\b[\s\S]*?\bTO\s+authenticated,\s*service_role;/i);
    expect(mig012).toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.get_customer_balance\b[\s\S]*?\bTO\s+authenticated,\s*service_role;/i);
    expect(mig009).toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.lookup_guest_order\b[\s\S]*?\bTO\s+anon,\s*authenticated,\s*service_role;/i);
  });
});

describe('Migration 012 Behavioral Authorization Matrix', () => {
  const model = createAuthModel([
    { id: 'prof-cust-active', userId: 'uid-cust-active', role: 'customer', isActive: true },
    { id: 'prof-cust-inactive', userId: 'uid-cust-inactive', role: 'customer', isActive: false },
    { id: 'prof-cust-other', userId: 'uid-cust-other', role: 'customer', isActive: true },
    { id: 'prof-admin-active', userId: 'uid-admin-active', role: 'admin', isActive: true },
    { id: 'prof-admin-inactive', userId: 'uid-admin-inactive', role: 'admin', isActive: false },
  ]);

  const inactiveCustCtx = { uid: 'uid-cust-inactive', role: 'authenticated', sessionUser: 'authenticator' };
  const activeCustCtx = { uid: 'uid-cust-active', role: 'authenticated', sessionUser: 'authenticator' };
  const activeAdminCtx = { uid: 'uid-admin-active', role: 'authenticated', sessionUser: 'authenticator' };
  const inactiveAdminCtx = { uid: 'uid-admin-inactive', role: 'authenticated', sessionUser: 'authenticator' };
  const guestCtx = { uid: null, role: 'anon', sessionUser: 'authenticator' };

  it('blocks an inactive customer holding a valid unexpired JWT from all protected operations without breaking auth bootstrap', () => {
    expect(model.currentProfileId(inactiveCustCtx)).toBeNull();
    expect(model.isAdmin(inactiveCustCtx)).toBe(false);

    // Auth bootstrap can still inspect own profile row to show deactivation notice
    expect(model.canReadOwnProfile(inactiveCustCtx, 'uid-cust-inactive')).toBe(true);
    // Cannot update own profile or access own customer-scoped tables (orders, addresses, invoices, ledger, subscriptions)
    expect(model.canUpdateOwnProfile(inactiveCustCtx, 'uid-cust-inactive')).toBe(false);
    expect(model.canAccessCustomerOwnedRow(inactiveCustCtx, 'prof-cust-inactive')).toBe(false);

    // place_order rejects deactivated JWT rather than silently falling back to guest order
    expect(model.placeOrder(inactiveCustCtx)).toEqual({
      allowed: false,
      reason: 'Unauthorized: user account is inactive',
    });
    expect(model.updateSubscriptionState(inactiveCustCtx, 'prof-cust-inactive')).toEqual({
      allowed: false,
      reason: 'Unauthorized: active account required',
    });
    expect(model.getCustomerBalance(inactiveCustCtx, 'prof-cust-inactive')).toEqual({
      allowed: false,
      reason: 'Unauthorized: active customer account required',
    });
    expect(model.recordCustomerPayment(inactiveCustCtx).allowed).toBe(false);
  });

  it('preserves active customer ownership and blocks cross-customer access', () => {
    expect(model.currentProfileId(activeCustCtx)).toBe('prof-cust-active');
    expect(model.isAdmin(activeCustCtx)).toBe(false);

    expect(model.canReadOwnProfile(activeCustCtx, 'uid-cust-active')).toBe(true);
    expect(model.canUpdateOwnProfile(activeCustCtx, 'uid-cust-active')).toBe(true);
    expect(model.canAccessCustomerOwnedRow(activeCustCtx, 'prof-cust-active')).toBe(true);
    expect(model.canAccessCustomerOwnedRow(activeCustCtx, 'prof-cust-other')).toBe(false);

    expect(model.placeOrder(activeCustCtx)).toEqual({
      allowed: true,
      isGuest: false,
      customerId: 'prof-cust-active',
    });
    expect(model.updateSubscriptionState(activeCustCtx, 'prof-cust-active').allowed).toBe(true);
    expect(model.updateSubscriptionState(activeCustCtx, 'prof-cust-other').allowed).toBe(false);
    expect(model.getCustomerBalance(activeCustCtx, 'prof-cust-active').allowed).toBe(true);
    expect(model.getCustomerBalance(activeCustCtx, 'prof-cust-other').allowed).toBe(false);
    expect(model.recordCustomerPayment(activeCustCtx).allowed).toBe(false);
  });

  it('preserves active admin access (including reactivation & billing) while blocking inactive admins', () => {
    expect(model.isAdmin(activeAdminCtx)).toBe(true);
    expect(model.canReadOwnProfile(activeAdminCtx, 'uid-cust-inactive')).toBe(true);
    expect(model.canUpdateOwnProfile(activeAdminCtx, 'uid-cust-inactive')).toBe(true);
    expect(model.canAccessCustomerOwnedRow(activeAdminCtx, 'prof-cust-inactive')).toBe(true);
    expect(model.updateSubscriptionState(activeAdminCtx, 'prof-cust-active').allowed).toBe(true);
    expect(model.getCustomerBalance(activeAdminCtx, 'prof-cust-active').allowed).toBe(true);
    expect(model.recordCustomerPayment(activeAdminCtx).allowed).toBe(true);

    // Inactive admin blocked from both admin & customer operations
    expect(model.isAdmin(inactiveAdminCtx)).toBe(false);
    expect(model.currentProfileId(inactiveAdminCtx)).toBeNull();
    expect(model.canUpdateOwnProfile(inactiveAdminCtx, 'uid-admin-inactive')).toBe(false);
    expect(model.recordCustomerPayment(inactiveAdminCtx).allowed).toBe(false);
    expect(model.placeOrder(inactiveAdminCtx).allowed).toBe(false);
    expect(model.updateSubscriptionState(inactiveAdminCtx, 'prof-cust-active').allowed).toBe(false);
    expect(model.getCustomerBalance(inactiveAdminCtx, 'prof-cust-active').allowed).toBe(false);
  });

  it('preserves legitimate anonymous guest checkout while blocking authenticated customer RPCs from anon', () => {
    expect(model.currentProfileId(guestCtx)).toBeNull();
    expect(model.isAdmin(guestCtx)).toBe(false);

    expect(model.placeOrder(guestCtx)).toEqual({
      allowed: true,
      isGuest: true,
      customerId: null,
    });
    expect(model.updateSubscriptionState(guestCtx, 'prof-cust-active').allowed).toBe(false);
    expect(model.getCustomerBalance(guestCtx, 'prof-cust-active').allowed).toBe(false);
    expect(model.recordCustomerPayment(guestCtx).allowed).toBe(false);
  });
});
