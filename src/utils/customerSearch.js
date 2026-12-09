/**
 * Normalizes a customer search query by trimming extra whitespace and stripping
 * PostgREST `.or()` filter syntax characters while keeping email, phone, and ID tokens intact.
 */
export function normalizeCustomerSearchQuery(rawQuery) {
  return String(rawQuery || '')
    .replace(/[(),]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Checks whether a customer profile matches a search query (case-insensitive,
 * whitespace-trimmed) across full name, mobile number, email, customer code, and UUID ID.
 */
export function matchesCustomerQuery(customer, rawQuery, { includeVillage = false } = {}) {
  const q = String(rawQuery || '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (!q) return true;
  if (!customer) return false;

  const candidates = [
    customer.full_name,
    customer.mobile,
    customer.alt_mobile,
    customer.email,
    customer.customer_code,
    customer.id,
  ];
  if (includeVillage) {
    candidates.push(customer.village, customer.town, customer.city);
  }

  return candidates.some((val) => String(val || '').toLowerCase().includes(q));
}

/**
 * Deduplicates a customer profile list by `id` while preserving array order.
 */
export function dedupeCustomers(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];
  for (const item of list) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

/**
 * Filters a customer list by trimmed query and deduplicates by customer ID.
 */
export function filterCustomersByQuery(list, rawQuery, options = {}) {
  return dedupeCustomers(list).filter((c) => matchesCustomerQuery(c, rawQuery, options));
}

/**
 * Formats a concise display label for a selected customer.
 */
export function formatCustomerOptionLabel(customer) {
  if (!customer) return '';
  const name = customer.full_name || 'Customer';
  const mobile = customer.mobile && customer.mobile !== 'DELETED' ? customer.mobile : '';
  const code = customer.customer_code || '';
  const parts = [name];
  if (mobile) parts.push(mobile);
  if (code) parts.push(code);
  return parts.join(' · ');
}

/**
 * Client-side pagination slicer used for local lists and tests.
 */
export function paginateItems(list, page = 1, pageSize = 25) {
  const safeList = Array.isArray(list) ? list : [];
  const safeSize = Math.max(1, Number(pageSize) || 25);
  const totalCount = safeList.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / safeSize));
  const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const start = (safePage - 1) * safeSize;
  return {
    rows: safeList.slice(start, start + safeSize),
    totalCount,
    totalPages,
    page: safePage,
    pageSize: safeSize,
  };
}
