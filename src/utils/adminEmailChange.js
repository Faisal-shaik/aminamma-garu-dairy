import { formatAuthError, normalizeEmail } from './authHelpers';
import { PRODUCTION_APP_URL } from './qrConfig';

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Checks whether an authenticated user and loaded profile represent an active
 * administrator authorized to change their own login email.
 */
export function assertAdminEmailChangeAuthorized({ user, profile } = {}) {
  if (!user?.id) {
    return {
      authorized: false,
      reason: 'You must be signed in as an active administrator to change your login email.',
    };
  }
  if (!profile?.id || profile.user_id !== user.id) {
    return {
      authorized: false,
      reason: 'Your administrator profile does not match the active authenticated session.',
    };
  }
  if (profile.roles?.name !== 'admin') {
    return {
      authorized: false,
      reason: 'Access denied: only active administrators may change the admin login email.',
    };
  }
  if (profile.is_active !== true) {
    return {
      authorized: false,
      reason: 'Access denied: deactivated administrator accounts cannot change their login email.',
    };
  }
  return { authorized: true };
}

/**
 * Validates and normalizes admin email change inputs against the actual
 * authenticated Supabase Auth email.
 */
export function validateAdminEmailChange({ currentEmail, newEmail, confirmEmail } = {}) {
  const normalizedCurrent = normalizeEmail(currentEmail);
  const normalizedNew = normalizeEmail(newEmail);
  const normalizedConfirm = normalizeEmail(confirmEmail);

  if (!normalizedNew) {
    return { valid: false, reason: 'Please enter a new email address.' };
  }
  if (normalizedNew.includes('..') || !EMAIL_FORMAT_REGEX.test(normalizedNew)) {
    return { valid: false, reason: 'Please enter a valid email address.' };
  }
  if (!normalizedConfirm) {
    return { valid: false, reason: 'Please confirm your new email address.' };
  }
  if (normalizedNew !== normalizedConfirm) {
    return { valid: false, reason: 'New email and confirm new email do not match.' };
  }
  if (normalizedCurrent && normalizedNew === normalizedCurrent) {
    return { valid: false, reason: 'New email must be different from your current login email.' };
  }

  return { valid: true, newEmail: normalizedNew };
}

/**
 * Resolves a safe HTTP(S) redirect URL for Supabase email change verification
 * using the current origin when running in browser, or configured app URLs.
 */
export function resolveAdminEmailRedirectUrl({
  path = '/admin/settings',
  runtimeOrigin = '',
  publicAppUrl = '',
  envAppUrl = '',
} = {}) {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  for (const candidate of [runtimeOrigin, publicAppUrl, envAppUrl, PRODUCTION_APP_URL]) {
    const trimmed = String(candidate || '').trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return `${parsed.origin}${cleanPath}`;
      }
    } catch {
      // Ignore malformed candidate and fall back to next configured origin.
    }
  }
  return `${new URL(PRODUCTION_APP_URL).origin}${cleanPath}`;
}

/**
 * Parses Supabase Auth redirect feedback parameters (errors, expired links,
 * or intermediate double-confirmation notices) from URL search and hash params.
 */
export function parseAuthRedirectOutcome({ search = '', hash = '' } = {}) {
  const cleanSearch = String(search || '').replace(/^\?/, '');
  const cleanHash = String(hash || '').replace(/^#/, '');

  const searchParams = new URLSearchParams(cleanSearch);
  const hashParams = new URLSearchParams(cleanHash);

  const errorCode =
    hashParams.get('error_code') ||
    searchParams.get('error_code') ||
    hashParams.get('error') ||
    searchParams.get('error') ||
    '';
  const errorDescription =
    hashParams.get('error_description') ||
    searchParams.get('error_description') ||
    '';
  const noticeMessage = hashParams.get('message') || searchParams.get('message') || '';
  const redirectType = hashParams.get('type') || searchParams.get('type') || '';
  const hasAuthCode = Boolean(searchParams.get('code') || hashParams.get('access_token'));

  if (errorCode || errorDescription) {
    return {
      type: 'error',
      errorCode,
      message: formatAuthError(
        { message: errorDescription || errorCode },
        'The email verification link is invalid or has expired. Please request a new email change.'
      ),
      shouldRefreshSession: false,
    };
  }

  if (noticeMessage) {
    return {
      type: 'notice',
      message: noticeMessage,
      shouldRefreshSession: true,
    };
  }

  if (redirectType === 'email_change' || hasAuthCode) {
    return {
      type: 'callback',
      message: '',
      shouldRefreshSession: true,
    };
  }

  return {
    type: 'none',
    message: '',
    shouldRefreshSession: false,
  };
}

/**
 * Synchronizes public.profiles.email with Supabase Auth's confirmed user.email
 * strictly for active administrators after Auth verification completes.
 * Never alters customer/staff profiles, role_id, user_id, or unverified emails.
 */
export async function syncAdminProfileEmailIfNeeded({ supabaseClient, authUser, profile } = {}) {
  if (!supabaseClient || !authUser?.id || !authUser?.email || !profile?.id) {
    return { synced: false, profile: profile || null, reason: 'missing_context' };
  }

  const authCheck = assertAdminEmailChangeAuthorized({ user: authUser, profile });
  if (!authCheck.authorized) {
    return { synced: false, profile, reason: 'unauthorized', errorMessage: authCheck.reason };
  }

  const confirmedAuthEmail = normalizeEmail(authUser.email);
  const pendingNewEmail = normalizeEmail(authUser.new_email || '');

  if (pendingNewEmail && pendingNewEmail !== confirmedAuthEmail) {
    return { synced: false, profile, reason: 'verification_pending' };
  }

  if (normalizeEmail(profile.email || '') === confirmedAuthEmail) {
    return { synced: false, profile, reason: 'already_synced' };
  }

  const { data, error } = await supabaseClient
    .from('profiles')
    .update({ email: confirmedAuthEmail })
    .eq('id', profile.id)
    .eq('user_id', authUser.id)
    .select('*, roles(name, description)')
    .single();

  if (error) {
    throw error;
  }

  return {
    synced: true,
    profile: data || { ...profile, email: confirmedAuthEmail },
    reason: 'synced',
  };
}

/**
 * Initiates a Supabase Auth login email change for the currently authenticated
 * active administrator without mutating public.profiles before confirmation.
 */
export async function requestAdminEmailChange({
  supabaseClient,
  authUser,
  profile,
  newEmail,
  confirmEmail,
  emailRedirectTo,
} = {}) {
  if (!supabaseClient?.auth?.updateUser) {
    throw new Error('Supabase Auth is not configured.');
  }

  const authCheck = assertAdminEmailChangeAuthorized({ user: authUser, profile });
  if (!authCheck.authorized) {
    throw new Error(authCheck.reason);
  }

  const validation = validateAdminEmailChange({
    currentEmail: authUser.email,
    newEmail,
    confirmEmail,
  });
  if (!validation.valid) {
    throw new Error(validation.reason);
  }

  const redirectUrl = emailRedirectTo || resolveAdminEmailRedirectUrl();
  const { data, error } = await supabaseClient.auth.updateUser(
    { email: validation.newEmail },
    { emailRedirectTo: redirectUrl }
  );
  if (error) {
    throw new Error(formatAuthError(error, 'Failed to initiate email change.'));
  }

  const updatedUser = data?.user || null;
  const updatedEmail = normalizeEmail(updatedUser?.email || '');
  const pendingEmail = normalizeEmail(updatedUser?.new_email || '');

  if (updatedEmail === validation.newEmail && !pendingEmail) {
    const syncResult = await syncAdminProfileEmailIfNeeded({
      supabaseClient,
      authUser: updatedUser,
      profile,
    });
    return {
      status: 'updated',
      user: updatedUser,
      profile: syncResult.profile,
      currentEmail: updatedEmail,
      pendingEmail: '',
      message: 'Your administrator login email has been updated and synchronized.',
    };
  }

  return {
    status: 'verification_pending',
    user: updatedUser,
    profile,
    currentEmail: normalizeEmail(updatedUser?.email || authUser.email),
    pendingEmail: pendingEmail || validation.newEmail,
    message:
      'Verification link sent! Please check your new email inbox (and current email inbox if double confirmation is enabled) to complete the change.',
  };
}
