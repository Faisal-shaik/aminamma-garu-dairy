export const SOCIAL_LINK_PLATFORMS = [
  { id: 'instagram', label: 'Instagram', defaultPlaceholder: 'https://www.instagram.com/yourhandle' },
  { id: 'facebook', label: 'Facebook', defaultPlaceholder: 'https://www.facebook.com/yourpage' },
  {
    id: 'whatsapp_business',
    label: 'WhatsApp Business',
    defaultPlaceholder: 'https://wa.me/919966362530',
  },
  { id: 'youtube', label: 'YouTube', defaultPlaceholder: 'https://www.youtube.com/@yourchannel' },
  {
    id: 'google_maps_profile',
    label: 'Google Maps / Business Profile',
    defaultPlaceholder: 'https://maps.app.goo.gl/...',
  },
  {
    id: 'other',
    label: 'Other Custom Business Link',
    defaultPlaceholder: 'https://your-business-link.com',
  },
];

const PLATFORM_MAP = new Map(SOCIAL_LINK_PLATFORMS.map((p) => [p.id, p]));

const BLOCKED_PLACEHOLDER_PATTERNS = [
  /^example\.(com|org|net)$/i,
  /^(www\.)?example\.com$/i,
  /^your(page|handle|channel|website|business|link)/i,
  /placeholder/i,
  /^localhost$/i,
  /^127\.0\.0\.1$/,
  /^0\.0\.0\.0$/,
];

/**
 * Generates a compact, stable identifier for a social/business link item.
 */
export function createSocialLinkId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `slink_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `slink_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Validates a public social media or business link URL.
 * Allows only safe http/https URLs with a real hostname and rejects empty or placeholder URLs.
 */
export function validateSocialLinkUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, url: '', reason: 'URL is required.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      url: '',
      reason: 'Enter a valid URL starting with https:// or http://.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      url: '',
      reason: 'Only https:// or http:// URLs are allowed.',
    };
  }

  const host = String(parsed.hostname || '').toLowerCase();
  if (!host || !host.includes('.')) {
    return {
      valid: false,
      url: '',
      reason: 'Enter a valid website domain (for example, https://instagram.com/...).',
    };
  }

  if (BLOCKED_PLACEHOLDER_PATTERNS.some((rx) => rx.test(host) || rx.test(parsed.pathname.replace(/^\/+/, '')))) {
    return {
      valid: false,
      url: '',
      reason: 'Please enter a real business URL instead of a placeholder.',
    };
  }

  if (host === 'wa.me' && /^\/?(1234567890|0000000000|9999999999)$/i.test(parsed.pathname)) {
    return {
      valid: false,
      url: '',
      reason: 'Please enter a real WhatsApp Business link.',
    };
  }

  return { valid: true, url: parsed.toString(), reason: '' };
}

/**
 * Normalizes a persisted array of social/business links safely for Admin and Storefront use.
 */
export function normalizeSocialBusinessLinks(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seenIds = new Set();
  const normalized = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const platform = PLATFORM_MAP.has(item.platform) ? item.platform : 'other';
    const rawUrl = String(item.url || '').trim();
    const check = validateSocialLinkUrl(rawUrl);
    if (!check.valid) continue;

    const rawId = String(item.id || '').trim() || `${platform}_${normalized.length + 1}`;
    if (seenIds.has(rawId)) continue;
    seenIds.add(rawId);

    normalized.push({
      id: rawId,
      platform,
      label: String(item.label || '').trim().slice(0, 60),
      url: check.url,
      enabled: item.enabled !== false,
    });
  }

  return normalized;
}

/**
 * Filters social/business links for customer-facing surfaces:
 * hides disabled, empty, invalid, and placeholder links.
 */
export function getVisibleSocialLinks(rawList) {
  return normalizeSocialBusinessLinks(rawList).filter((item) => item.enabled === true);
}

/**
 * Resolves the localized display label for a social/business link.
 */
export function getSocialLinkDisplayLabel(link, t) {
  if (!link) return '';
  if (link.label && link.label.trim()) return link.label.trim();
  const platformKey = PLATFORM_MAP.has(link.platform) ? link.platform : 'other';
  const translated = typeof t === 'function' ? t(`social.platforms.${platformKey}`) : '';
  if (translated && translated !== `social.platforms.${platformKey}`) {
    return translated;
  }
  return PLATFORM_MAP.get(platformKey)?.label || 'Business Link';
}
