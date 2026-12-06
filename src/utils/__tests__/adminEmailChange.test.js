import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertAdminEmailChangeAuthorized,
  parseAuthRedirectOutcome,
  requestAdminEmailChange,
  resolveAdminEmailRedirectUrl,
  syncAdminProfileEmailIfNeeded,
  validateAdminEmailChange,
} from '../adminEmailChange';
import { formatAuthError } from '../authHelpers';

const ROOT = path.resolve(__dirname, '../../../');

function createMockSupabase({
  updateUserResult = { data: { user: null }, error: null },
  profileUpdateResult = { data: null, error: null },
} = {}) {
  const updateCalls = [];
  const profileFilters = [];

  const queryBuilder = {
    update: vi.fn((payload) => {
      updateCalls.push(payload);
      return queryBuilder;
    }),
    eq: vi.fn((col, val) => {
      profileFilters.push([col, val]);
      return queryBuilder;
    }),
    select: vi.fn(() => queryBuilder),
    single: vi.fn(async () => profileUpdateResult),
  };

  const client = {
    auth: {
      updateUser: vi.fn(async () => updateUserResult),
    },
    from: vi.fn(() => queryBuilder),
    _updateCalls: updateCalls,
    _profileFilters: profileFilters,
  };

  return client;
}

const activeAdminUser = {
  id: 'admin-auth-uuid-1',
  email: 'admin.current@aminammadairy.com',
};

const activeAdminProfile = {
  id: 'admin-profile-uuid-1',
  user_id: 'admin-auth-uuid-1',
  email: 'admin.current@aminammadairy.com',
  is_active: true,
  roles: { name: 'admin', description: 'Administrator' },
};

describe('Secure Admin Login Email Change', () => {
  it('validates and executes a valid email change entering verification pending state without modifying profile prematurely', async () => {
    const supabaseClient = createMockSupabase({
      updateUserResult: {
        data: {
          user: {
            id: 'admin-auth-uuid-1',
            email: 'admin.current@aminammadairy.com',
            new_email: 'admin.next@aminammadairy.com',
          },
        },
        error: null,
      },
    });

    const outcome = await requestAdminEmailChange({
      supabaseClient,
      authUser: activeAdminUser,
      profile: activeAdminProfile,
      newEmail: '  ADMIN.Next@AminammaDairy.COM  ',
      confirmEmail: 'admin.next@aminammadairy.com',
      emailRedirectTo: 'https://dairy-five-omega.vercel.app/admin/settings',
    });

    expect(supabaseClient.auth.updateUser).toHaveBeenCalledWith(
      { email: 'admin.next@aminammadairy.com' },
      { emailRedirectTo: 'https://dairy-five-omega.vercel.app/admin/settings' }
    );
    expect(outcome.status).toBe('verification_pending');
    expect(outcome.currentEmail).toBe('admin.current@aminammadairy.com');
    expect(outcome.pendingEmail).toBe('admin.next@aminammadairy.com');
    expect(supabaseClient.from).not.toHaveBeenCalled();
  });

  it('rejects invalid email formats cleanly before calling Supabase Auth', () => {
    expect(
      validateAdminEmailChange({
        currentEmail: activeAdminUser.email,
        newEmail: 'invalid-email',
        confirmEmail: 'invalid-email',
      })
    ).toEqual({
      valid: false,
      reason: 'Please enter a valid email address.',
    });

    expect(
      validateAdminEmailChange({
        currentEmail: activeAdminUser.email,
        newEmail: 'admin..bad@example.com',
        confirmEmail: 'admin..bad@example.com',
      })
    ).toEqual({
      valid: false,
      reason: 'Please enter a valid email address.',
    });
  });

  it('rejects mismatched new email and confirmation email', () => {
    expect(
      validateAdminEmailChange({
        currentEmail: activeAdminUser.email,
        newEmail: 'newadmin@example.com',
        confirmEmail: 'otheradmin@example.com',
      })
    ).toEqual({
      valid: false,
      reason: 'New email and confirm new email do not match.',
    });
  });

  it('prevents submitting the current authenticated email again even with different casing/whitespace', () => {
    expect(
      validateAdminEmailChange({
        currentEmail: 'admin.current@aminammadairy.com',
        newEmail: '  ADMIN.CURRENT@AminammaDairy.COM ',
        confirmEmail: 'admin.current@aminammadairy.com',
      })
    ).toEqual({
      valid: false,
      reason: 'New email must be different from your current login email.',
    });
  });

  it('maps duplicate email errors clearly and leaves profile untouched', async () => {
    const supabaseClient = createMockSupabase({
      updateUserResult: {
        data: { user: null },
        error: { message: 'A user with this email address has already been registered' },
      },
    });

    await expect(
      requestAdminEmailChange({
        supabaseClient,
        authUser: activeAdminUser,
        profile: activeAdminProfile,
        newEmail: 'existing.customer@example.com',
        confirmEmail: 'existing.customer@example.com',
      })
    ).rejects.toThrow(/already exists/i);

    expect(supabaseClient.from).not.toHaveBeenCalled();
  });

  it('blocks unauthorized customer and staff accounts from changing admin email', async () => {
    const customerUser = { id: 'cust-uuid-1', email: 'customer@example.com' };
    const customerProfile = {
      id: 'cust-prof-1',
      user_id: 'cust-uuid-1',
      email: 'customer@example.com',
      is_active: true,
      roles: { name: 'customer' },
    };
    const staffProfile = {
      ...customerProfile,
      roles: { name: 'staff' },
    };

    const supabaseClient = createMockSupabase();

    expect(assertAdminEmailChangeAuthorized({ user: customerUser, profile: customerProfile }).authorized).toBe(false);
    expect(assertAdminEmailChangeAuthorized({ user: customerUser, profile: staffProfile }).authorized).toBe(false);

    await expect(
      requestAdminEmailChange({
        supabaseClient,
        authUser: customerUser,
        profile: customerProfile,
        newEmail: 'hijack@example.com',
        confirmEmail: 'hijack@example.com',
      })
    ).rejects.toThrow(/only active administrators/i);

    expect(supabaseClient.auth.updateUser).not.toHaveBeenCalled();
  });

  it('blocks inactive administrators from changing email or syncing profile email', async () => {
    const inactiveAdminProfile = {
      ...activeAdminProfile,
      is_active: false,
    };
    const supabaseClient = createMockSupabase();

    expect(assertAdminEmailChangeAuthorized({ user: activeAdminUser, profile: inactiveAdminProfile })).toEqual({
      authorized: false,
      reason: 'Access denied: deactivated administrator accounts cannot change their login email.',
    });

    await expect(
      requestAdminEmailChange({
        supabaseClient,
        authUser: activeAdminUser,
        profile: inactiveAdminProfile,
        newEmail: 'newadmin@example.com',
        confirmEmail: 'newadmin@example.com',
      })
    ).rejects.toThrow(/deactivated administrator/i);

    const syncAttempt = await syncAdminProfileEmailIfNeeded({
      supabaseClient,
      authUser: { ...activeAdminUser, email: 'verified@example.com' },
      profile: inactiveAdminProfile,
    });
    expect(syncAttempt.synced).toBe(false);
    expect(supabaseClient.from).not.toHaveBeenCalled();
  });

  it('keeps profile email unchanged during verification pending state and handles expired links cleanly', async () => {
    const supabaseClient = createMockSupabase();

    const pendingSync = await syncAdminProfileEmailIfNeeded({
      supabaseClient,
      authUser: {
        id: 'admin-auth-uuid-1',
        email: 'admin.current@aminammadairy.com',
        new_email: 'admin.verified@aminammadairy.com',
      },
      profile: activeAdminProfile,
    });

    expect(pendingSync.synced).toBe(false);
    expect(pendingSync.reason).toBe('verification_pending');
    expect(supabaseClient.from).not.toHaveBeenCalled();

    const expiredOutcome = parseAuthRedirectOutcome({
      hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
    });
    expect(expiredOutcome.type).toBe('error');
    expect(expiredOutcome.message).toMatch(/expired/i);

    expect(formatAuthError({ message: 'Requires reauthentication' })).toMatch(/sign out and sign back in/i);
    expect(formatAuthError({ message: 'Failed to fetch' })).toMatch(/network error/i);
  });

  it('synchronizes profile email only for matching active admin after Supabase Auth confirms the new email', async () => {
    const syncedProfile = {
      ...activeAdminProfile,
      email: 'admin.verified@aminammadairy.com',
    };
    const supabaseClient = createMockSupabase({
      profileUpdateResult: { data: syncedProfile, error: null },
    });

    const result = await syncAdminProfileEmailIfNeeded({
      supabaseClient,
      authUser: {
        id: 'admin-auth-uuid-1',
        email: 'ADMIN.VERIFIED@AminammaDairy.com',
      },
      profile: activeAdminProfile,
    });

    expect(result.synced).toBe(true);
    expect(result.profile.email).toBe('admin.verified@aminammadairy.com');
    expect(supabaseClient.from).toHaveBeenCalledWith('profiles');
    expect(supabaseClient._updateCalls).toEqual([{ email: 'admin.verified@aminammadairy.com' }]);
    expect(supabaseClient._profileFilters).toEqual([
      ['id', 'admin-profile-uuid-1'],
      ['user_id', 'admin-auth-uuid-1'],
    ]);
  });

  it('prevents unauthorized cross-user or customer profile updates and resolves redirect URLs safely', async () => {
    const supabaseClient = createMockSupabase();

    // Cross-user mismatch must never update another user's profile
    const crossUserSync = await syncAdminProfileEmailIfNeeded({
      supabaseClient,
      authUser: { id: 'admin-auth-uuid-1', email: 'admin.verified@aminammadairy.com' },
      profile: { ...activeAdminProfile, user_id: 'different-user-uuid' },
    });
    expect(crossUserSync.synced).toBe(false);
    expect(supabaseClient.from).not.toHaveBeenCalled();

    // Customer email sync is also rejected before hitting DB (and RLS 014 locks email in DB)
    const customerSync = await syncAdminProfileEmailIfNeeded({
      supabaseClient,
      authUser: { id: 'cust-1', email: 'new@example.com' },
      profile: { id: 'p-cust', user_id: 'cust-1', email: 'old@example.com', is_active: true, roles: { name: 'customer' } },
    });
    expect(customerSync.synced).toBe(false);
    expect(supabaseClient.from).not.toHaveBeenCalled();

    // Redirect URL config uses runtime or configured app URLs cleanly
    expect(
      resolveAdminEmailRedirectUrl({
        runtimeOrigin: 'https://dairy-five-omega.vercel.app',
      })
    ).toBe('https://dairy-five-omega.vercel.app/admin/settings');
    expect(
      resolveAdminEmailRedirectUrl({
        runtimeOrigin: 'invalid-url',
        publicAppUrl: 'https://dairy-five-omega.vercel.app/',
      })
    ).toBe('https://dairy-five-omega.vercel.app/admin/settings');

    // Verify source guards & DB RLS integrity are intact
    const rls014 = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/014_fix_profile_update_rls_recursion.sql'),
      'utf8'
    );
    const settingsPage = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminSettingsPage.jsx'),
      'utf8'
    );
    const authCtx = fs.readFileSync(path.join(ROOT, 'src/context/AuthContext.jsx'), 'utf8');

    expect(rls014).toContain('AND email IS NOT DISTINCT FROM p_email');
    expect(settingsPage).toContain('Admin Account Settings');
    expect(settingsPage).toContain('emailSubmitLockRef');
    expect(settingsPage).toContain('ConfirmDialog');
    expect(settingsPage).not.toContain('service_role');
    expect(authCtx).toContain('syncAdminProfileEmailIfNeeded');
    expect(authCtx).toContain('requestAdminEmailChange');
    expect(authCtx).not.toContain('service_role');
  });
});
