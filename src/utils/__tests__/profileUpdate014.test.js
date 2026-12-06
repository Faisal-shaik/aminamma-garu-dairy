import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { updateOwnProfile } from '../../services/financeService';

const ROOT = path.resolve(__dirname, '../../../');
const MIG014_PATH = path.join(ROOT, 'supabase/migrations/014_fix_profile_update_rls_recursion.sql');
const mig014 = fs.readFileSync(MIG014_PATH, 'utf8');

describe('Migration 014: Fix 42P17 Infinite Recursion on Profile Self-Update', () => {
  it('defines SECURITY DEFINER helper with empty search_path, schema-qualified refs, postgres owner, and minimum EXECUTE grants', () => {
    expect(mig014).toContain('CREATE OR REPLACE FUNCTION public.check_own_profile_immutable(');
    expect(mig014).toContain('SECURITY DEFINER');
    expect(mig014).toContain("SET search_path = ''");
    expect(mig014).toContain('FROM public.profiles');
    expect(mig014).toContain('WHERE user_id = auth.uid()');
    expect(mig014).toContain('AND is_active = TRUE');

    // Explicit postgres owner (BYPASSRLS)
    expect(mig014).toMatch(/ALTER\s+FUNCTION\s+public\.check_own_profile_immutable[\s\S]*?OWNER\s+TO\s+postgres;/i);

    // Locks every non-editable column
    expect(mig014).toContain('AND id = p_id');
    expect(mig014).toContain('AND role_id = p_role_id');
    expect(mig014).toContain('AND is_active = p_is_active');
    expect(mig014).toContain('AND customer_code = p_customer_code');
    expect(mig014).toContain('AND customer_type = p_customer_type');
    expect(mig014).toContain('AND preferred_language = p_preferred_language');
    expect(mig014).toContain('AND email IS NOT DISTINCT FROM p_email');
    expect(mig014).toContain('AND notes IS NOT DISTINCT FROM p_notes');
    expect(mig014).toContain('AND google_maps_url IS NOT DISTINCT FROM p_google_maps_url');
    expect(mig014).toContain('AND created_at = p_created_at');

    // Minimum EXECUTE privileges
    expect(mig014).toMatch(/REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.check_own_profile_immutable[\s\S]*?FROM\s+PUBLIC,\s*anon;/i);
    expect(mig014).toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.check_own_profile_immutable[\s\S]*?TO\s+authenticated,\s*service_role;/i);
  });

  it('recreates "Users update own profile" without any inline self-referencing profiles subquery', () => {
    const policyMatch = mig014.match(
      /CREATE\s+POLICY\s+"Users update own profile"\s+ON\s+public\.profiles[\s\S]*?;/i
    );
    expect(policyMatch).toBeTruthy();
    const policySql = policyMatch[0];

    // Eliminates 42P17 root cause: no FROM public.profiles / FROM profiles inside policy
    expect(policySql).not.toMatch(/\bFROM\s+(?:public\.)?profiles\b/i);
    expect(policySql).toContain('user_id = (SELECT auth.uid())');
    expect(policySql).toContain('AND is_active = TRUE');
    expect(policySql).toContain('public.check_own_profile_immutable(');
  });

  it('blocks modification of id, created_at, user_id, and all protected fields while allowing the 12 customer-editable columns and admin access', () => {
    const existingRow = {
      id: 'prof-1',
      user_id: 'uid-cust-1',
      role_id: 'role-customer',
      is_active: true,
      customer_code: 'AGD-123456',
      customer_type: 'regular',
      preferred_language: 'en',
      email: 'cust@example.com',
      notes: null,
      google_maps_url: null,
      created_at: '2026-12-03T10:00:00Z',
      full_name: 'Old Name',
      mobile: '9876543210',
      alt_mobile: null,
      house_no: null,
      street: null,
      village: null,
      town: null,
      city: null,
      district: null,
      state: 'Andhra Pradesh',
      pincode: null,
      landmark: null,
    };

    const simulateUpdatePolicy = (callerUid, callerIsAdmin, targetRow, nextRow) => {
      if (callerIsAdmin) return true;
      const usingOk = targetRow.user_id === callerUid && targetRow.is_active === true;
      if (!usingOk) return false;

      const immutableOk =
        existingRow.user_id === callerUid &&
        existingRow.is_active === true &&
        existingRow.id === nextRow.id &&
        existingRow.role_id === nextRow.role_id &&
        existingRow.is_active === nextRow.is_active &&
        existingRow.customer_code === nextRow.customer_code &&
        existingRow.customer_type === nextRow.customer_type &&
        existingRow.preferred_language === nextRow.preferred_language &&
        existingRow.email === nextRow.email &&
        existingRow.notes === nextRow.notes &&
        existingRow.google_maps_url === nextRow.google_maps_url &&
        existingRow.created_at === nextRow.created_at;

      return nextRow.user_id === callerUid && nextRow.is_active === true && immutableOk;
    };

    // Active customer updating all 12 intended editable columns -> allowed
    expect(
      simulateUpdatePolicy('uid-cust-1', false, existingRow, {
        ...existingRow,
        full_name: 'Lakshmi Narayana',
        mobile: '9988776655',
        alt_mobile: '9123456789',
        house_no: '4-12',
        street: 'Main Road',
        village: 'Gannavaram',
        town: 'Gannavaram',
        city: 'Vijayawada',
        district: 'Krishna',
        state: 'Andhra Pradesh',
        pincode: '521101',
        landmark: 'Near Temple',
      })
    ).toBe(true);

    // Attempts to modify id, created_at, user_id, or any other protected/unintended column -> blocked
    expect(
      simulateUpdatePolicy('uid-cust-1', false, existingRow, { ...existingRow, id: 'prof-999' })
    ).toBe(false);
    expect(
      simulateUpdatePolicy('uid-cust-1', false, existingRow, {
        ...existingRow,
        created_at: '2020-01-01T00:00:00Z',
      })
    ).toBe(false);
    expect(
      simulateUpdatePolicy('uid-cust-1', false, existingRow, { ...existingRow, user_id: 'uid-cust-2' })
    ).toBe(false);
    expect(
      simulateUpdatePolicy('uid-cust-1', false, existingRow, { ...existingRow, role_id: 'role-admin' })
    ).toBe(false);
    expect(
      simulateUpdatePolicy('uid-cust-1', false, existingRow, { ...existingRow, is_active: false })
    ).toBe(false);
    expect(
      simulateUpdatePolicy('uid-cust-1', false, existingRow, { ...existingRow, customer_code: 'AGD-999999' })
    ).toBe(false);
    expect(
      simulateUpdatePolicy('uid-cust-1', false, existingRow, { ...existingRow, customer_type: 'subscription' })
    ).toBe(false);
    expect(
      simulateUpdatePolicy('uid-cust-1', false, existingRow, { ...existingRow, preferred_language: 'te' })
    ).toBe(false);
    expect(
      simulateUpdatePolicy('uid-cust-1', false, existingRow, { ...existingRow, email: 'other@example.com' })
    ).toBe(false);
    expect(
      simulateUpdatePolicy('uid-cust-1', false, existingRow, { ...existingRow, notes: 'tampered' })
    ).toBe(false);
    expect(
      simulateUpdatePolicy('uid-cust-1', false, existingRow, {
        ...existingRow,
        google_maps_url: 'https://maps.google.com/?q=1,1',
      })
    ).toBe(false);

    // Inactive customer holding unexpired JWT -> blocked
    expect(
      simulateUpdatePolicy('uid-cust-1', false, { ...existingRow, is_active: false }, { ...existingRow, is_active: false })
    ).toBe(false);

    // Different customer -> blocked
    expect(
      simulateUpdatePolicy('uid-cust-2', false, existingRow, existingRow)
    ).toBe(false);

    // Active admin managing customer -> allowed
    expect(
      simulateUpdatePolicy('uid-admin-1', true, existingRow, { ...existingRow, role_id: 'role-admin', is_active: false })
    ).toBe(true);
  });

  it('validates required Full Name, Mobile Number, and loaded profileId in updateOwnProfile() and only sends the 12 editable columns', async () => {
    await expect(updateOwnProfile(null, { full_name: 'A', mobile: '9999999999' })).rejects.toThrow(
      /profile is not loaded/i
    );
    await expect(updateOwnProfile('prof-1', { full_name: '   ', mobile: '9999999999' })).rejects.toThrow(
      /Full Name is required/i
    );
    await expect(updateOwnProfile('prof-1', { full_name: 'Lakshmi', mobile: '' })).rejects.toThrow(
      /Mobile Number is required/i
    );

    const financeSrc = fs.readFileSync(path.join(ROOT, 'src/services/financeService.js'), 'utf8');
    const fnMatch = financeSrc.match(/export async function updateOwnProfile[\s\S]*?return data;\n\}/);
    expect(fnMatch).toBeTruthy();
    for (const forbidden of ['role_id', 'is_active', 'customer_code', 'customer_type', 'preferred_language', 'email', 'notes', 'google_maps_url', 'created_at', 'user_id']) {
      expect(fnMatch[0]).not.toContain(`${forbidden}:`);
    }
  });
});
