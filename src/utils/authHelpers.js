/**
 * Normalizes email input before Supabase Auth signup, login, or password reset.
 */
export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

/**
 * Maps Supabase Auth errors into clear, customer-friendly messages.
 */
export function formatAuthError(err, fallback = 'Authentication failed. Please try again.') {
  const raw = String(err?.message || '').trim();
  if (!raw) return fallback;
  const lower = raw.toLowerCase();

  if (lower.includes('invalid login credentials')) {
    return 'Invalid email or password. Please verify your email and password or reset your password.';
  }
  if (lower.includes('email not confirmed')) {
    return 'This existing account still needs email confirmation. Please check your inbox for the verification link or contact the dairy administrator.';
  }
  if (
    lower.includes('user already registered') ||
    lower.includes('already been registered') ||
    lower.includes('already registered') ||
    lower.includes('email_exists') ||
    lower.includes('already exists')
  ) {
    return 'An account with this email already exists. Please use a different email address.';
  }
  if (lower.includes('different from the old email') || lower.includes('same email')) {
    return 'New email must be different from your current login email.';
  }
  if (
    lower.includes('unable to validate email address') ||
    lower.includes('invalid format') ||
    lower.includes('invalid email')
  ) {
    return 'Please enter a valid email address.';
  }
  if (
    lower.includes('reauthentication') ||
    lower.includes('requires recent login') ||
    lower.includes('nonce')
  ) {
    return 'For your security, please sign out and sign back in on the Admin Login page before changing your email address.';
  }
  if (lower.includes('otp_expired') || lower.includes('token has expired') || lower.includes('expired')) {
    return 'Your email verification link has expired or is no longer valid. Your current login email remains unchanged—please request a new email change.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('network request failed')) {
    return 'Network error while contacting authentication service. Please check your internet connection and try again.';
  }

  return raw;
}

/**
 * Resolves post-registration navigation and banner text based on whether
 * Supabase returned an active authenticated session immediately.
 */
export function resolveSignupOutcome(result) {
  if (result?.session) {
    return {
      authenticated: true,
      redirectTo: '/account',
      message: 'Account created! Welcome to Aminamma Gari Dairy.',
    };
  }
  return {
    authenticated: false,
    redirectTo: '/login',
    message: 'Account created! Please sign in with your email and password.',
  };
}
