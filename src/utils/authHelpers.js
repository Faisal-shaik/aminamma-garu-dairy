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
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'An account with this email already exists. Please sign in instead.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Too many attempts. Please wait a moment and try again.';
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
