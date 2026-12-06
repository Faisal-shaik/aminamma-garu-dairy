import {
  addDaysIST,
  DELIVERY_CUTOFF_HOUR_IST,
  getISTClock,
  validateSubscriptionDateIST,
} from './istDate';

export const SUBSCRIPTION_MODIFIABLE_STATUSES = ['pending_approval', 'active', 'paused'];

/**
 * Formats a customer_addresses record into a clean single-line delivery address.
 */
export function formatSavedAddress(addr) {
  if (!addr) return '';
  const base = [
    addr.house_no,
    addr.street,
    addr.village,
    addr.city,
    addr.district,
    addr.pincode,
  ]
    .filter(Boolean)
    .join(', ');
  if (addr.landmark) {
    return base ? `${base} (Landmark: ${addr.landmark})` : addr.landmark;
  }
  return base;
}

/**
 * Checks whether a subscription can be resumed (either currently paused or has a scheduled skip/pause).
 */
export function canResumeSubscription(sub) {
  return Boolean(
    sub && (sub.status === 'paused' || (sub.status === 'active' && Boolean(sub.paused_from)))
  );
}

/**
 * Guards against client-side attempts to act on another customer's subscription.
 */
export function assertSubscriptionOwnership(sub, profileId) {
  if (!sub) {
    throw new Error('Subscription record not found.');
  }
  if (sub.customer_id && profileId && sub.customer_id !== profileId) {
    throw new Error('Unauthorized: you can only modify your own subscription.');
  }
}

/**
 * Determines whether a customer can self-skip tomorrow's delivery via a 1-day scheduled pause
 * under the IST 10:00 PM cutoff and existing route-sheet state.
 */
export function evaluateSkipTomorrow(sub, deliveries = [], now = new Date()) {
  const { dateIST } = getISTClock(now);
  const tomorrowIST = addDaysIST(dateIST, 1);

  if (!sub || sub.status !== 'active') {
    return {
      allowed: false,
      tomorrowIST,
      reason: 'Only active subscriptions can skip tomorrow’s delivery.',
    };
  }

  const cutoffCheck = validateSubscriptionDateIST(tomorrowIST, now, DELIVERY_CUTOFF_HOUR_IST);
  if (!cutoffCheck.allowed) {
    return {
      allowed: false,
      tomorrowIST,
      reason: cutoffCheck.reason,
    };
  }

  if (sub.start_date && sub.start_date > tomorrowIST) {
    return {
      allowed: false,
      tomorrowIST,
      reason: 'Subscription has not started for tomorrow yet.',
    };
  }

  if (sub.end_date && sub.end_date < tomorrowIST) {
    return {
      allowed: false,
      tomorrowIST,
      reason: 'Subscription ends before tomorrow.',
    };
  }

  if (
    sub.paused_from &&
    sub.paused_from <= tomorrowIST &&
    (!sub.paused_until || sub.paused_until >= tomorrowIST)
  ) {
    return {
      allowed: false,
      tomorrowIST,
      alreadySkipped: true,
      reason: "Tomorrow's delivery is already skipped or paused.",
    };
  }

  const existingTomorrowDelivery = (deliveries || []).find(
    (d) => d.subscription_id === sub.id && d.delivery_date === tomorrowIST
  );
  if (existingTomorrowDelivery) {
    const alreadySkippedOnSheet =
      existingTomorrowDelivery.status === 'skipped' ||
      existingTomorrowDelivery.status === 'cancelled';
    return {
      allowed: false,
      tomorrowIST,
      alreadySkipped: alreadySkippedOnSheet,
      reason: alreadySkippedOnSheet
        ? "Tomorrow's delivery is already marked skipped on the delivery sheet."
        : "Tomorrow's delivery is already on the route sheet. Contact the dairy to skip it.",
    };
  }

  return { allowed: true, tomorrowIST };
}

/**
 * Validates customer-selected pause date range [pausedFrom, pausedUntil] in IST.
 */
export function validatePauseDates(sub, pausedFrom, pausedUntil, now = new Date()) {
  if (!sub || sub.status !== 'active') {
    return { allowed: false, reason: 'Only active subscriptions can be paused.' };
  }

  const fromCheck = validateSubscriptionDateIST(pausedFrom, now, DELIVERY_CUTOFF_HOUR_IST);
  if (!fromCheck.allowed) {
    return { allowed: false, reason: fromCheck.reason };
  }

  if (!pausedUntil || !/^\d{4}-\d{2}-\d{2}$/.test(pausedUntil)) {
    return { allowed: false, reason: 'Please select a valid pause end date.' };
  }

  if (pausedUntil < pausedFrom) {
    return { allowed: false, reason: 'Pause end date must be on or after the pause start date.' };
  }

  if (sub.end_date && pausedFrom > sub.end_date) {
    return { allowed: false, reason: 'Pause start date cannot be after the subscription end date.' };
  }

  return { allowed: true, pausedFrom, pausedUntil };
}

/**
 * Validates customer delivery address updates before calling update_subscription_state.
 */
export function validateSubscriptionAddress(newAddress, currentAddress = '') {
  const trimmed = String(newAddress || '').trim();
  if (trimmed.length < 5) {
    return { allowed: false, reason: 'Delivery address must be at least 5 characters.' };
  }
  if (currentAddress && trimmed === String(currentAddress).trim()) {
    return { allowed: false, reason: 'Please enter or select a different delivery address.' };
  }
  return { allowed: true, address: trimmed };
}
