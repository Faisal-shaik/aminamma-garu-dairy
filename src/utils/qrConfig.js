export const PRODUCTION_APP_URL = 'https://dairy-five-omega.vercel.app/';

export const QR_IMAGE_OPTIONS = {
  width: 640,
  margin: 4,
  errorCorrectionLevel: 'H',
  color: {
    dark: '#143D18',
    light: '#FFFFFF',
  },
};

/**
 * Checks whether a URL string targets localhost or loopback addresses.
 */
export function isLocalhostUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local')
    );
  } catch {
    return /localhost|127\.0\.0\.1|\[::1\]/i.test(trimmed);
  }
}

/**
 * Validates that a QR target URL uses http/https and is not a localhost/loopback address.
 */
export function validateQrTargetUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      isLocalhost: false,
      url: '',
      reason: 'Please enter a deployed customer website URL.',
    };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      isLocalhost: false,
      url: trimmed,
      reason: 'Please enter a valid URL starting with https:// (e.g. https://dairy-five-omega.vercel.app/).',
    };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      isLocalhost: false,
      url: trimmed,
      reason: 'QR URL must use https:// or http://.',
    };
  }
  if (isLocalhostUrl(trimmed)) {
    return {
      valid: false,
      isLocalhost: true,
      url: trimmed,
      reason: `Localhost URLs cannot be scanned by customers. Use your production URL (${PRODUCTION_APP_URL}).`,
    };
  }
  return { valid: true, isLocalhost: false, url: trimmed };
}

/**
 * Resolves the production URL for QR code generation and sharing without ever
 * falling back to localhost or 127.0.0.1.
 */
export function resolveProductionQrUrl({
  publicAppUrl = '',
  envAppUrl = '',
  runtimeOrigin = '',
} = {}) {
  for (const candidate of [publicAppUrl, envAppUrl, runtimeOrigin]) {
    const check = validateQrTargetUrl(candidate);
    if (check.valid) {
      return check.url;
    }
  }
  return PRODUCTION_APP_URL;
}
