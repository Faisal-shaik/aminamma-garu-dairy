import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  DAIRY_CONTACT_NUMBERS,
  DAIRY_COORDINATES,
  SELLING_LOCATION_COORDINATES,
  buildTelUrl,
  getMergedContactNumbers,
  getPrimaryWhatsAppNumber,
  getDirectionsUrl,
  buildUpiPaymentUrl,
} from '../dairyContact';

const ROOT = path.resolve(__dirname, '../../../');

describe('Task 1 & Task 2: Checkout UPI Flow & Confirmed Dairy Contact Information', () => {
  it('builds safe clickable tel:, Google Maps directions, and WhatsApp defaults with all 3 confirmed numbers', () => {
    expect(DAIRY_CONTACT_NUMBERS).toEqual(['9966362530', '9538411434', '9951885199']);
    expect(DAIRY_COORDINATES.decimal).toBe('15.663472, 77.475306');
    expect(DAIRY_COORDINATES.directionsUrl).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=15.663472,77.475306'
    );
    expect(SELLING_LOCATION_COORDINATES).toEqual({
      name: 'Aminamma Gari Dairy – Product Selling Location',
      label: 'Product Selling Location',
      dms: '15°46\'06.7"N 77°29\'02.3"E',
      lat: 15.768528,
      lng: 77.483972,
      decimal: '15.768528, 77.483972',
      directionsUrl: 'https://www.google.com/maps/dir/?api=1&destination=15.768528,77.483972',
    });

    expect(buildTelUrl('9966362530')).toBe('tel:+919966362530');
    expect(buildTelUrl('+91 95384 11434')).toBe('tel:+919538411434');

    // Merges custom admin phone without duplicating confirmed owner numbers
    expect(getMergedContactNumbers('')).toEqual(['9966362530', '9538411434', '9951885199']);
    expect(getMergedContactNumbers('9966362530, 9123456780')).toEqual([
      '9966362530',
      '9123456780',
      '9538411434',
      '9951885199',
    ]);

    expect(getPrimaryWhatsAppNumber('')).toBe('9966362530');
    expect(getPrimaryWhatsAppNumber('9538411434')).toBe('9538411434');

    // Ignores unsafe URLs and defaults to confirmed Google Maps coordinates directions URL
    expect(getDirectionsUrl('')).toBe(DAIRY_COORDINATES.directionsUrl);
    expect(getDirectionsUrl('javascript:alert(1)')).toBe(DAIRY_COORDINATES.directionsUrl);
    expect(getDirectionsUrl('https://maps.google.com/?q=15.663472,77.475306')).toBe(
      'https://maps.google.com/?q=15.663472,77.475306'
    );
  });

  it('generates UPI intent URLs safely only when valid upiId and positive amount exist', () => {
    expect(buildUpiPaymentUrl({ upiId: '', amount: 250 })).toBe('');
    expect(buildUpiPaymentUrl({ upiId: 'dairy@upi', amount: 0 })).toBe('');

    const uri = buildUpiPaymentUrl({
      upiId: 'aminamma@upi',
      payeeName: 'Aminamma Gari Dairy',
      amount: 145.5,
      orderNumber: 'ORD-1024',
    });
    expect(uri.startsWith('upi://pay?')).toBe(true);
    expect(uri).toContain('pa=aminamma%40upi');
    expect(uri).toContain('am=145.50');
    expect(uri).toContain('cu=INR');
    expect(uri).toContain('tn=Order+ORD-1024');
  });

  it('wires confirmed contact details and honest unpaid UPI handling across customer pages', () => {
    const checkout = fs.readFileSync(path.join(ROOT, 'src/pages/customer/CheckoutPage.jsx'), 'utf8');
    const layout = fs.readFileSync(path.join(ROOT, 'src/layouts/CustomerLayout.jsx'), 'utf8');
    const home = fs.readFileSync(path.join(ROOT, 'src/pages/customer/HomePage.jsx'), 'utf8');
    const about = fs.readFileSync(path.join(ROOT, 'src/pages/customer/AboutDairyPage.jsx'), 'utf8');
    const account = fs.readFileSync(path.join(ROOT, 'src/pages/customer/CustomerAccountPage.jsx'), 'utf8');

    // Checkout never forces paid status client-side and explains manual UPI + handles retry
    expect(checkout).toContain("payment_status || 'unpaid'");
    expect(checkout).toContain('Retry Place Order');
    expect(checkout).toContain('buildUpiPaymentUrl');
    expect(checkout).not.toMatch(/payment_status\s*:\s*['"]paid['"]/);

    // All customer contact surfaces render clickable tel:, Google Maps directions, and WhatsApp links
    for (const src of [layout, home, about, account]) {
      expect(src).toContain('getMergedContactNumbers');
      expect(src).toContain('buildTelUrl');
      expect(src).toContain('getDirectionsUrl');
      expect(src).toContain('getPrimaryWhatsAppNumber');
      expect(src).toContain('Dairy Farm');
      expect(src).toContain('SELLING_LOCATION_COORDINATES');
    }
  });
});
