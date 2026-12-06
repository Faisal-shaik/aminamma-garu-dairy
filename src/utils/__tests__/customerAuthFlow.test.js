import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeEmail,
  formatAuthError,
  resolveSignupOutcome,
} from '../authHelpers';

const ROOT = path.resolve(__dirname, '../../../');

describe('Customer Auth Simplification: Email Normalization, Session Auto-Login & Security', () => {
  it('normalizes whitespace and uppercase characters in email inputs', () => {
    expect(normalizeEmail('  Lakshmi.Customer@Example.COM  ')).toBe('lakshmi.customer@example.com');
    expect(normalizeEmail('')).toBe('');
    expect(normalizeEmail(null)).toBe('');
  });

  it('formats invalid credentials, unconfirmed accounts, duplicate signup, and rate-limit errors clearly', () => {
    expect(formatAuthError({ message: 'Invalid login credentials' })).toMatch(
      /invalid email or password/i
    );
    expect(formatAuthError({ message: 'Email not confirmed' })).toMatch(
      /email confirmation/i
    );
    expect(formatAuthError({ message: 'User already registered' })).toMatch(
      /already exists/i
    );
    expect(formatAuthError({ message: 'Email rate limit exceeded' })).toMatch(
      /too many attempts/i
    );
    expect(formatAuthError({ message: 'Custom backend error' })).toBe('Custom backend error');
    expect(formatAuthError({}, 'Fallback message')).toBe('Fallback message');
  });

  it('redirects immediately to /account without email-verification messaging when signup returns a session', () => {
    const withSession = resolveSignupOutcome({
      user: { id: 'u-1', email: 'test@example.com' },
      session: { access_token: 'tok-123', user: { id: 'u-1' } },
      profile: { id: 'p-1', roles: { name: 'customer' } },
    });

    expect(withSession.authenticated).toBe(true);
    expect(withSession.redirectTo).toBe('/account');
    expect(withSession.message.toLowerCase()).not.toContain('verify');

    const withoutSession = resolveSignupOutcome({ user: { id: 'u-1' }, session: null });
    expect(withoutSession.authenticated).toBe(false);
    expect(withoutSession.redirectTo).toBe('/login');
  });

  it('wires session sync, immediate profile loading, duplicate-submit guard, and admin protections', () => {
    const authCtx = fs.readFileSync(path.join(ROOT, 'src/context/AuthContext.jsx'), 'utf8');
    const registerPage = fs.readFileSync(path.join(ROOT, 'src/pages/auth/RegisterPage.jsx'), 'utf8');
    const loginPage = fs.readFileSync(path.join(ROOT, 'src/pages/auth/LoginPage.jsx'), 'utf8');
    const adminLoginPage = fs.readFileSync(path.join(ROOT, 'src/pages/auth/AdminLoginPage.jsx'), 'utf8');

    // AuthContext normalizes email in both signIn & signUp and syncs session + profile immediately
    expect(authCtx).toContain('normalizeEmail(email)');
    expect(authCtx).toContain('setSession(activeSession)');
    expect(authCtx).toContain('setUser(activeUser)');
    expect(authCtx).toContain('await fetchProfile(activeUser)');
    expect(authCtx).toContain('const isAdmin = Boolean(user && roleName === \'admin\' && isActive)');
    expect(authCtx).not.toContain('service_role');

    // RegisterPage guards double submits and routes to /account without email verification prompt
    expect(registerPage).toContain('submitLockRef');
    expect(registerPage).toContain('resolveSignupOutcome');
    expect(registerPage).toContain('navigate(outcome.redirectTo');
    expect(registerPage.toLowerCase()).not.toContain('verify your email');

    // LoginPage normalizes email, maps auth errors, and preserves inactive & admin checks
    expect(loginPage).toContain('normalizeEmail(values.email)');
    expect(loginPage).toContain('formatAuthError(');
    expect(loginPage).toContain('profile?.is_active === false');
    expect(loginPage).toContain("profile?.roles?.name === 'admin'");

    // Admin login remains strictly gated
    expect(adminLoginPage).toContain("profile?.roles?.name !== 'admin' || profile?.is_active === false");
  });
});
