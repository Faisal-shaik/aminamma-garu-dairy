import { isSafeHttpUrl } from './formatters';

export const DAIRY_CONTACT_NUMBERS = [
  '9966362530',
  '9538411434',
  '9951885199',
];

export const DAIRY_COORDINATES = {
  dms: '15°39\'48.5"N 77°28\'31.1"E',
  lat: 15.663472,
  lng: 77.475306,
  decimal: '15.663472, 77.475306',
  directionsUrl: 'https://www.google.com/maps/dir/?api=1&destination=15.663472,77.475306',
};

export const SELLING_LOCATION_COORDINATES = {
  name: 'Aminamma Gari Dairy – Product Selling Location',
  label: 'Product Selling Location',
  dms: '15°46\'06.7"N 77°29\'02.3"E',
  lat: 15.768528,
  lng: 77.483972,
  decimal: '15.768528, 77.483972',
  directionsUrl: 'https://www.google.com/maps/dir/?api=1&destination=15.768528,77.483972',
};

/**
 * Formats a phone number as a clickable tel: URI (defaults 10-digit Indian numbers to +91).
 */
export function buildTelUrl(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `tel:+91${digits}`;
  return `tel:+${digits}`;
}

/**
 * Normalizes a phone string into its 10-digit suffix when possible for deduplication.
 */
function normalizePhoneKey(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

/**
 * Returns the owner's confirmed contact numbers merged with any custom admin contact_phone entries.
 */
export function getMergedContactNumbers(configuredPhone) {
  const seen = new Set();
  const result = [];

  const pushNumber = (raw) => {
    const cleaned = String(raw || '').trim();
    const key = normalizePhoneKey(cleaned);
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(cleaned);
  };

  if (configuredPhone) {
    String(configuredPhone)
      .split(/[,/;|\n]+/)
      .forEach(pushNumber);
  }
  DAIRY_CONTACT_NUMBERS.forEach(pushNumber);

  return result;
}

/**
 * Returns the configured WhatsApp number or falls back to the primary confirmed dairy mobile number.
 */
export function getPrimaryWhatsAppNumber(configuredWhatsapp) {
  const trimmed = String(configuredWhatsapp || '').trim();
  return trimmed || DAIRY_CONTACT_NUMBERS[0];
}

/**
 * Returns a validated Google Maps URL (admin-configured if valid http/https, otherwise owner directions URL).
 */
export function getDirectionsUrl(configuredMapsUrl) {
  if (isSafeHttpUrl(configuredMapsUrl)) {
    return String(configuredMapsUrl).trim();
  }
  return DAIRY_COORDINATES.directionsUrl;
}

/**
 * Returns both confirmed business locations (Dairy Farm + Product Selling Location)
 * from a single shared source so components never duplicate hardcoded coordinates.
 */
export function getDairyLocations({ configuredFarmUrl } = {}) {
  return [
    {
      id: 'dairy_farm',
      name: 'Dairy Farm',
      labelKey: 'nav.dairyFarm',
      dms: DAIRY_COORDINATES.dms,
      lat: DAIRY_COORDINATES.lat,
      lng: DAIRY_COORDINATES.lng,
      decimal: DAIRY_COORDINATES.decimal,
      directionsUrl: getDirectionsUrl(configuredFarmUrl),
    },
    {
      id: 'selling_location',
      name: SELLING_LOCATION_COORDINATES.name,
      shortName: SELLING_LOCATION_COORDINATES.label,
      labelKey: 'nav.sellingLocation',
      dms: SELLING_LOCATION_COORDINATES.dms,
      lat: SELLING_LOCATION_COORDINATES.lat,
      lng: SELLING_LOCATION_COORDINATES.lng,
      decimal: SELLING_LOCATION_COORDINATES.decimal,
      directionsUrl: SELLING_LOCATION_COORDINATES.directionsUrl,
    },
  ];
}

/**
 * Builds a standard UPI intent URI when an authentic merchant VPA (`upi_id`) is configured.
 * Payment status remains unpaid on the server until verified by the dairy administrator.
 */
export function buildUpiPaymentUrl({ upiId, payeeName, amount, orderNumber }) {
  const pa = String(upiId || '').trim();
  const numAmount = Number(amount || 0);
  if (!pa || !Number.isFinite(numAmount) || numAmount <= 0) return '';
  const params = new URLSearchParams({
    pa,
    pn: String(payeeName || 'Aminamma Gari Dairy').trim(),
    am: numAmount.toFixed(2),
    cu: 'INR',
    tn: orderNumber ? `Order ${orderNumber}` : 'Aminamma Gari Dairy Order',
  });
  return `upi://pay?${params.toString()}`;
}
