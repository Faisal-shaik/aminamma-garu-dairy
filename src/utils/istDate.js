const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const IST_SHORT_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
});

/**
 * Returns the YYYY-MM-DD calendar date in Asia/Kolkata (IST, UTC+05:30).
 * Prevents UTC date drift between 00:00 and 05:30 IST.
 */
export function getTodayIST(date = new Date()) {
  const target = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(target.getTime())) {
    throw new TypeError('Invalid date supplied to getTodayIST');
  }
  return IST_DATE_FORMATTER.format(target);
}

/**
 * Adds (or subtracts) whole calendar days to a YYYY-MM-DD date string.
 */
export function addDaysIST(dateStr, deltaDays) {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) {
    throw new TypeError('Invalid YYYY-MM-DD date string');
  }
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

/**
 * Returns YYYY-MM-01 for the current month in Asia/Kolkata.
 */
export function getMonthStartIST(date = new Date()) {
  return `${getTodayIST(date).slice(0, 7)}-01`;
}

/**
 * Returns the last calendar date (YYYY-MM-DD) of the current month in Asia/Kolkata.
 */
export function getMonthEndIST(date = new Date()) {
  const [year, month] = getTodayIST(date).split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/**
 * Returns Sunday (start of week) YYYY-MM-DD in Asia/Kolkata.
 */
export function getWeekStartIST(date = new Date()) {
  const today = getTodayIST(date);
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  return addDaysIST(today, -dow);
}

export const DELIVERY_CUTOFF_HOUR_IST = 22;

const IST_TIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/**
 * Returns { dateIST, hour, minute } in Asia/Kolkata (IST).
 */
export function getISTClock(date = new Date()) {
  const target = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(target.getTime())) {
    throw new TypeError('Invalid date supplied to getISTClock');
  }
  const dateIST = getTodayIST(target);
  const parts = IST_TIME_FORMATTER.formatToParts(target);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  return { dateIST, hour, minute };
}

/**
 * Validates whether a customer self-service subscription change (skip/pause)
 * for `targetDateStr` satisfies the Asia/Kolkata (IST) delivery cutoff.
 * Same-day and past dates are disallowed; tomorrow requires time < 22:00 IST.
 */
export function validateSubscriptionDateIST(
  targetDateStr,
  now = new Date(),
  cutoffHour = DELIVERY_CUTOFF_HOUR_IST
) {
  if (!targetDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(targetDateStr)) {
    return { allowed: false, reason: 'Please select a valid date.' };
  }
  const { dateIST, hour } = getISTClock(now);
  const tomorrowIST = addDaysIST(dateIST, 1);

  if (targetDateStr < dateIST) {
    return { allowed: false, reason: 'Selected date cannot be in the past (IST).' };
  }
  if (targetDateStr === dateIST) {
    return {
      allowed: false,
      reason: 'Same-day changes are closed. Please select tomorrow or a later date.',
    };
  }
  if (targetDateStr === tomorrowIST && hour >= cutoffHour) {
    return {
      allowed: false,
      reason:
        "Cutoff time (10:00 PM IST) for tomorrow's delivery has passed. Please select a later date or contact the dairy.",
    };
  }
  return { allowed: true, dateIST, tomorrowIST };
}

/**
 * Returns the earliest selectable IST date for customer subscription skip/pause.
 */
export function getEarliestCustomerChangeDateIST(
  now = new Date(),
  cutoffHour = DELIVERY_CUTOFF_HOUR_IST
) {
  const { dateIST, hour } = getISTClock(now);
  return addDaysIST(dateIST, hour >= cutoffHour ? 2 : 1);
}

/**
 * Formats a YYYY-MM-DD string as "dd MMM" (e.g. "03 Dec") in Asia/Kolkata.
 */
export function formatShortDateIST(dateStr) {
  const dt = new Date(`${dateStr}T12:00:00+05:30`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return IST_SHORT_FORMATTER.format(dt);
}
