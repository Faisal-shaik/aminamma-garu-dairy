// Shared Edge Function authorization, CORS, IST date & validation helpers
// Compatible with both Deno and Node/Vitest.

const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

export function getHeaderValue(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const lower = name.toLowerCase();
  return headers[name] || headers[lower] || '';
}

export function getTodayIST(date = new Date()) {
  const target = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(target.getTime())) {
    throw new TypeError('Invalid date supplied to getTodayIST');
  }
  return IST_DATE_FORMATTER.format(target);
}

export function parseAllowedOrigins(rawOrigins) {
  if (typeof rawOrigins !== 'string' || rawOrigins.trim().length === 0) {
    return [...DEFAULT_ALLOWED_ORIGINS];
  }
  return rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && origin !== '*');
}

export function evaluateCors({
  headers,
  allowedOrigins = DEFAULT_ALLOWED_ORIGINS,
  allowHeaders = 'authorization, x-client-info, apikey, content-type',
  methods = 'GET, POST, OPTIONS',
}) {
  const origin = getHeaderValue(headers, 'origin').trim();
  const baseHeaders = {
    'Access-Control-Allow-Headers': allowHeaders,
    'Access-Control-Allow-Methods': methods,
  };

  if (!origin) {
    return { allowed: true, headers: baseHeaders };
  }

  if (Array.isArray(allowedOrigins) && allowedOrigins.includes(origin)) {
    return {
      allowed: true,
      headers: {
        ...baseHeaders,
        'Access-Control-Allow-Origin': origin,
        Vary: 'Origin',
      },
    };
  }

  return {
    allowed: false,
    headers: { Vary: 'Origin' },
  };
}

export async function parseJsonObjectBody(req) {
  const raw = await req.text();
  if (!raw || raw.trim().length === 0) {
    return { ok: true, empty: true, data: {} };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'Invalid JSON request body: expected a JSON object' };
    }
    return { ok: true, empty: false, data: parsed };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON request body' };
  }
}

export function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || b.length === 0) {
    return false;
  }
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

export function isValidIsoDate(value) {
  if (typeof value !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const dt = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === value;
}

export function isValidUuid(value) {
  if (typeof value !== 'string') return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value.trim()
  );
}

/**
 * Authorizes an incoming Edge Function request using either:
 * 1) A matching shared secret header (e.g. `x-cron-secret` or `x-internal-secret`)
 * 2) A Bearer JWT verified as an active `admin` profile via `verifyAdminJwt(token)`
 */
export async function authorizeEdgeRequest({
  headers,
  secretHeaderName,
  expectedSecret,
  verifyAdminJwt,
}) {
  const providedSecret = getHeaderValue(headers, secretHeaderName);
  if (expectedSecret && providedSecret && constantTimeEqual(providedSecret, expectedSecret)) {
    return { authorized: true, method: 'secret' };
  }

  const authHeader = getHeaderValue(headers, 'authorization');
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && typeof verifyAdminJwt === 'function') {
      const isAdmin = await verifyAdminJwt(token);
      if (isAdmin) {
        return { authorized: true, method: 'admin_jwt' };
      }
      return { authorized: false, status: 403, error: 'Forbidden: admin privileges required' };
    }
  }

  if (!expectedSecret && !authHeader) {
    return {
      authorized: false,
      status: 401,
      error: 'Unauthorized: missing credentials or server secret configuration',
    };
  }

  return { authorized: false, status: 401, error: 'Unauthorized request' };
}
