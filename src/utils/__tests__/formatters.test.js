import { describe, it, expect } from 'vitest';
import {
  formatQuantity,
  calculateQualityMilkRate,
  buildWhatsAppUrl,
  slugify,
} from '../formatters';

describe('Dairy formatters & business calculations', () => {
  it('formats milk quantities accurately in ml and L', () => {
    expect(formatQuantity(0.25, 'litre')).toBe('250 ml');
    expect(formatQuantity(0.5, 'litre')).toBe('500 ml');
    expect(formatQuantity(0.75, 'litre')).toBe('750 ml');
    expect(formatQuantity(1, 'litre')).toBe('1 L');
    expect(formatQuantity(2, 'litre')).toBe('2 L');
  });

  it('calculates fixed, fat-based, and fat+SNF quality milk rates', () => {
    expect(
      calculateQualityMilkRate({
        pricingMode: 'fixed',
        baseRate: 80,
        fat: 7.0,
        snf: 9.0,
      })
    ).toBe(80);

    expect(
      calculateQualityMilkRate({
        pricingMode: 'fat_based',
        baseRate: 70,
        fat: 7.0,
        minFat: 6.0,
        fatMultiplier: 5,
      })
    ).toBe(75);

    expect(
      calculateQualityMilkRate({
        pricingMode: 'fat_snf_based',
        baseRate: 70,
        fat: 7.0,
        snf: 9.0,
        minFat: 6.0,
        fatMultiplier: 5,
        minSnf: 8.5,
        snfMultiplier: 4,
      })
    ).toBe(77);
  });

  it('builds URL-encoded WhatsApp click-to-chat links', () => {
    const url = buildWhatsAppUrl('9876543210', 'Hello Aminamma Garu Dairy!');
    expect(url).toBe('https://wa.me/919876543210?text=Hello%20Aminamma%20Garu%20Dairy!');
  });

  it('slugifies product and category names safely', () => {
    expect(slugify('Fresh Buffalo Milk 1L')).toBe('fresh-buffalo-milk-1l');
  });
});
