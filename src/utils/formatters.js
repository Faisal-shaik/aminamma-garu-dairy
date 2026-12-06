import { format, parseISO } from 'date-fns';

export function formatCurrency(amount) {
  const num = Number(amount || 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatQuantity(qty, unitType = 'litre') {
  const num = Number(qty || 0);
  if (unitType === 'litre') {
    if (num !== 0 && Math.abs(num) < 1) {
      return `${Math.round(num * 1000)} ml`;
    }
    return `${Number(num.toFixed(2))} L`;
  }
  if (unitType === 'kg') {
    if (num !== 0 && Math.abs(num) < 1) {
      return `${Math.round(num * 1000)} g`;
    }
    return `${Number(num.toFixed(2))} kg`;
  }
  return `${Number(num.toFixed(2))} ${unitType}`;
}

const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

const IST_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

export function formatDate(dateVal, pattern = 'dd MMM yyyy') {
  if (!dateVal) return '—';
  try {
    if (typeof dateVal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateVal.trim())) {
      const parsed = parseISO(dateVal.trim());
      return format(parsed, pattern);
    }
    const parsed = typeof dateVal === 'string' ? parseISO(dateVal) : dateVal;
    if (Number.isNaN(parsed?.getTime?.())) return String(dateVal);
    if (pattern === 'dd MMM yyyy') {
      return IST_DATE_FORMATTER.format(parsed);
    }
    return format(parsed, pattern);
  } catch {
    return String(dateVal);
  }
}

export function formatDateTime(dateVal) {
  if (!dateVal) return '—';
  try {
    const parsed = typeof dateVal === 'string' ? parseISO(dateVal) : dateVal;
    if (Number.isNaN(parsed?.getTime?.())) return String(dateVal);
    return IST_DATETIME_FORMATTER.format(parsed);
  } catch {
    return String(dateVal);
  }
}

export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

/**
 * Builds a properly URL-encoded WhatsApp click-to-chat link (wa.me).
 * Strips non-digits and prepends India country code 91 if 10 digits.
 */
export function buildWhatsAppUrl(phone, message) {
  const digits = String(phone || '').replace(/\D/g, '');
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  const encoded = encodeURIComponent(message || '');
  if (!normalized) {
    return `https://wa.me/?text=${encoded}`;
  }
  return `https://wa.me/${normalized}?text=${encoded}`;
}

/**
 * Computes milk rate per litre from a configured rate chart formula.
 * Does not assume a universal formula — uses the exact admin-saved parameters.
 */
export function calculateQualityMilkRate({
  pricingMode,
  baseRate,
  fat = 0,
  snf = 0,
  minFat = 0,
  fatMultiplier = 0,
  minSnf = 0,
  snfMultiplier = 0,
}) {
  const base = Number(baseRate || 0);
  const f = Number(fat || 0);
  const s = Number(snf || 0);
  const fDiff = f - Number(minFat || 0);
  const sDiff = s - Number(minSnf || 0);

  if (pricingMode === 'fixed') {
    return Number(base.toFixed(2));
  }
  if (pricingMode === 'fat_based') {
    const rate = base + fDiff * Number(fatMultiplier || 0);
    return Number(Math.max(0, rate).toFixed(2));
  }
  if (pricingMode === 'fat_snf_based') {
    const rate = base + fDiff * Number(fatMultiplier || 0) + sDiff * Number(snfMultiplier || 0);
    return Number(Math.max(0, rate).toFixed(2));
  }
  return Number(base.toFixed(2));
}

export function formatDeliveryQuantity(record) {
  if (!record) return '—';
  if (record.source_type === 'order') {
    const qty = Number(record.quantity || 0);
    return `${Number(qty.toFixed(2))} item${qty === 1 ? '' : 's'}`;
  }
  return formatQuantity(record.quantity, 'litre');
}

export function formatDbError(err, fallback = 'Operation could not be completed. Please try again.') {
  if (!err) return fallback;
  const code = err.code || '';
  const msg = String(err.message || '');

  if (/user account is inactive|active.*account required|account.*deactivated/i.test(msg)) {
    return 'Your account is currently deactivated. Please contact the dairy administrator.';
  }
  if (code === '42501' || /unauthorized|permission denied|row-level security/i.test(msg)) {
    return 'You do not have permission to perform this action.';
  }
  if (code === '23505' || /duplicate key/i.test(msg)) {
    return 'A record with this value already exists.';
  }
  if (code === '23503') {
    return 'This record is linked to existing dairy transactions and cannot be removed.';
  }
  if (code === '23514') {
    return 'One or more values are outside the allowed range.';
  }
  // Safe custom RPC business validation messages
  if (
    /insufficient stock|currently unavailable|cannot be empty|must be between|cannot be in the past|already billed|only paused|only active|only pending|already closed|no unbilled delivered/i.test(
      msg
    )
  ) {
    return msg;
  }
  return msg && msg.length < 160 && !/constraint|relation|schema|pg_/i.test(msg) ? msg : fallback;
}

export function exportRowsToCsv(filename, headers, rows) {
  const escapeCell = (val) => {
    const str = val === null || val === undefined ? '' : String(val);
    if (str.includes('"') || str.includes(',') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Validates external URLs (such as Google Maps links) to allow only http/https schemes.
 */
export function isSafeHttpUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
