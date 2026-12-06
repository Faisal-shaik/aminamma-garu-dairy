import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  getISTClock,
  validateSubscriptionDateIST,
  getEarliestCustomerChangeDateIST,
} from '../istDate';
import {
  SUBSCRIPTION_MODIFIABLE_STATUSES,
  formatSavedAddress,
  canResumeSubscription,
  assertSubscriptionOwnership,
  evaluateSkipTomorrow,
  validatePauseDates,
  validateSubscriptionAddress,
} from '../subscriptionHelpers';

const ROOT = path.resolve(__dirname, '../../../');

// 2026-12-04 21:30:00 IST (UTC +05:30)
const BEFORE_CUTOFF_IST = new Date('2026-12-04T16:00:00Z');
// 2026-12-04 22:05:00 IST (UTC +05:30)
const AFTER_CUTOFF_IST = new Date('2026-12-04T16:35:00Z');

describe('Phase 2: Customer Subscription Management & IST Cutoff Rules', () => {
  it('computes IST clock and earliest customer change date around 10:00 PM IST cutoff', () => {
    expect(getISTClock(BEFORE_CUTOFF_IST)).toEqual({
      dateIST: '2026-12-04',
      hour: 21,
      minute: 30,
    });
    expect(getISTClock(AFTER_CUTOFF_IST)).toEqual({
      dateIST: '2026-12-04',
      hour: 22,
      minute: 5,
    });

    expect(getEarliestCustomerChangeDateIST(BEFORE_CUTOFF_IST)).toBe('2026-12-05');
    expect(getEarliestCustomerChangeDateIST(AFTER_CUTOFF_IST)).toBe('2026-12-06');
  });

  it('rejects past dates, same-day changes, and post-cutoff tomorrow changes in IST', () => {
    expect(validateSubscriptionDateIST('2026-12-03', BEFORE_CUTOFF_IST).allowed).toBe(false);
    expect(validateSubscriptionDateIST('2026-12-04', BEFORE_CUTOFF_IST).allowed).toBe(false);
    expect(validateSubscriptionDateIST('2026-12-05', BEFORE_CUTOFF_IST).allowed).toBe(true);

    const postCutoffTomorrow = validateSubscriptionDateIST('2026-12-05', AFTER_CUTOFF_IST);
    expect(postCutoffTomorrow.allowed).toBe(false);
    expect(postCutoffTomorrow.reason).toContain('10:00 PM IST');

    expect(validateSubscriptionDateIST('2026-12-06', AFTER_CUTOFF_IST).allowed).toBe(true);
  });

  it('evaluates Skip Tomorrow rules against IST cutoff, subscription window, scheduled pause, and route sheet rows', () => {
    const activeSub = {
      id: 'sub-1',
      customer_id: 'cust-1',
      status: 'active',
      start_date: '2026-12-01',
      end_date: null,
      paused_from: null,
      paused_until: null,
    };

    expect(evaluateSkipTomorrow(activeSub, [], BEFORE_CUTOFF_IST)).toEqual({
      allowed: true,
      tomorrowIST: '2026-12-05',
    });

    expect(evaluateSkipTomorrow(activeSub, [], AFTER_CUTOFF_IST).allowed).toBe(false);

    const scheduledSkipSub = {
      ...activeSub,
      paused_from: '2026-12-05',
      paused_until: '2026-12-05',
    };
    const alreadySkipped = evaluateSkipTomorrow(scheduledSkipSub, [], BEFORE_CUTOFF_IST);
    expect(alreadySkipped.allowed).toBe(false);
    expect(alreadySkipped.alreadySkipped).toBe(true);

    const onRouteSheet = evaluateSkipTomorrow(
      activeSub,
      [{ subscription_id: 'sub-1', delivery_date: '2026-12-05', status: 'pending' }],
      BEFORE_CUTOFF_IST
    );
    expect(onRouteSheet.allowed).toBe(false);
    expect(onRouteSheet.alreadySkipped).toBe(false);
    expect(onRouteSheet.reason).toContain('route sheet');

    const pausedSub = { ...activeSub, status: 'paused' };
    expect(evaluateSkipTomorrow(pausedSub, [], BEFORE_CUTOFF_IST).allowed).toBe(false);
  });

  it('validates pause date ranges and resume eligibility', () => {
    const activeSub = {
      id: 'sub-1',
      status: 'active',
      end_date: '2026-12-31',
      paused_from: null,
    };

    expect(validatePauseDates(activeSub, '2026-12-05', '2026-12-08', BEFORE_CUTOFF_IST)).toEqual({
      allowed: true,
      pausedFrom: '2026-12-05',
      pausedUntil: '2026-12-08',
    });
    expect(validatePauseDates(activeSub, '2026-12-08', '2026-12-06', BEFORE_CUTOFF_IST).allowed).toBe(false);
    expect(validatePauseDates(activeSub, '2026-12-05', '2026-12-08', AFTER_CUTOFF_IST).allowed).toBe(false);

    expect(canResumeSubscription({ status: 'paused', paused_from: '2026-12-05' })).toBe(true);
    expect(canResumeSubscription({ status: 'active', paused_from: '2026-12-06' })).toBe(true);
    expect(canResumeSubscription({ status: 'active', paused_from: null })).toBe(false);
    expect(canResumeSubscription({ status: 'cancelled', paused_from: null })).toBe(false);
  });

  it('validates delivery address updates, formats saved addresses, and enforces ownership', () => {
    expect(
      formatSavedAddress({
        house_no: '12-3',
        street: 'Main Rd',
        village: 'Bhimavaram',
        city: 'Bhimavaram',
        district: 'West Godavari',
        pincode: '534201',
        landmark: 'Near Temple',
      })
    ).toBe('12-3, Main Rd, Bhimavaram, Bhimavaram, West Godavari, 534201 (Landmark: Near Temple)');

    expect(validateSubscriptionAddress('123', 'Old Address').allowed).toBe(false);
    expect(validateSubscriptionAddress('Same Address Line', 'Same Address Line').allowed).toBe(false);
    expect(validateSubscriptionAddress('  45-A, Canal Road, 534201  ', 'Old Address')).toEqual({
      allowed: true,
      address: '45-A, Canal Road, 534201',
    });

    expect(() =>
      assertSubscriptionOwnership({ id: 'sub-1', customer_id: 'cust-1' }, 'cust-2')
    ).toThrow(/own subscription/i);
    expect(() =>
      assertSubscriptionOwnership({ id: 'sub-1', customer_id: 'cust-1' }, 'cust-1')
    ).not.toThrow();
  });

  it('wires Phase 2 controls and guards inside CustomerAccountPage.jsx', () => {
    const pageSrc = fs.readFileSync(
      path.join(ROOT, 'src/pages/customer/CustomerAccountPage.jsx'),
      'utf8'
    );
    expect(SUBSCRIPTION_MODIFIABLE_STATUSES).toEqual(['pending_approval', 'active', 'paused']);
    expect(pageSrc).toContain('updateSubscriptionState');
    expect(pageSrc).toContain('assertSubscriptionOwnership');
    expect(pageSrc).toContain('evaluateSkipTomorrow');
    expect(pageSrc).toContain('validatePauseDates');
    expect(pageSrc).toContain('validateSubscriptionAddress');
    expect(pageSrc).toContain('Skip Tomorrow');
    expect(pageSrc).toContain('Pause Dates');
    expect(pageSrc).toContain('Change Address');
    expect(pageSrc).toContain('await loadAll()');
  });
});
