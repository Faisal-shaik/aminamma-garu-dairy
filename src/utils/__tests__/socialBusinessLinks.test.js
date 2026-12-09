import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  SOCIAL_LINK_PLATFORMS,
  createSocialLinkId,
  getSocialLinkDisplayLabel,
  getVisibleSocialLinks,
  normalizeSocialBusinessLinks,
  validateSocialLinkUrl,
} from '../socialLinks';
import { en } from '../../translations/en';
import { te } from '../../translations/te';

const ROOT = process.cwd();

describe('Dynamic Social Media & Business Links Utility', () => {
  it('supports all 6 requested platforms cleanly', () => {
    const ids = SOCIAL_LINK_PLATFORMS.map((p) => p.id);
    expect(ids).toEqual([
      'instagram',
      'facebook',
      'whatsapp_business',
      'youtube',
      'google_maps_profile',
      'other',
    ]);
  });

  it('validates external URLs safely and rejects javascript:, empty, localhost, and placeholder URLs', () => {
    expect(validateSocialLinkUrl('')).toMatchObject({ valid: false });
    expect(validateSocialLinkUrl('   ')).toMatchObject({ valid: false });
    expect(validateSocialLinkUrl('javascript:alert(1)')).toMatchObject({ valid: false });
    expect(validateSocialLinkUrl('data:text/html,<script>')).toMatchObject({ valid: false });
    expect(validateSocialLinkUrl('https://example.com/dairy')).toMatchObject({ valid: false });
    expect(validateSocialLinkUrl('https://localhost:5173/dairy')).toMatchObject({ valid: false });
    expect(validateSocialLinkUrl('https://wa.me/1234567890')).toMatchObject({ valid: false });
    expect(validateSocialLinkUrl('not-a-url')).toMatchObject({ valid: false });

    expect(validateSocialLinkUrl('  https://instagram.com/aminammadairy  ')).toEqual({
      valid: true,
      url: 'https://instagram.com/aminammadairy',
      reason: '',
    });
    expect(validateSocialLinkUrl('https://maps.app.goo.gl/abc123XYZ')).toMatchObject({ valid: true });
    expect(validateSocialLinkUrl('https://www.youtube.com/@aminammadairy')).toMatchObject({ valid: true });
  });

  it('normalizes links, deduplicates IDs, and hides disabled/invalid/placeholder links from customers', () => {
    const raw = [
      { id: '1', platform: 'instagram', url: 'https://instagram.com/aminammadairy', enabled: true },
      { id: '1', platform: 'instagram', url: 'https://instagram.com/duplicate', enabled: true },
      { id: '2', platform: 'facebook', url: 'https://facebook.com/aminammadairy', enabled: false },
      { id: '3', platform: 'youtube', url: '', enabled: true },
      { id: '4', platform: 'other', label: 'Bad', url: 'https://example.com/fake', enabled: true },
      { id: '5', platform: 'other', label: 'Dairy Blog', url: 'https://dairy-five-omega.vercel.app/about', enabled: true },
    ];

    const normalized = normalizeSocialBusinessLinks(raw);
    expect(normalized).toHaveLength(3); // enabled + disabled valid items preserved for admin management

    const visible = getVisibleSocialLinks(raw);
    expect(visible).toHaveLength(2);
    expect(visible.map((l) => l.id)).toEqual(['1', '5']);
    expect(createSocialLinkId().startsWith('slink_')).toBe(true);
  });

  it('resolves English and Telugu display labels cleanly', () => {
    const tEn = (key) => key.split('.').reduce((a, k) => a?.[k], en) || key;
    const tTe = (key) => key.split('.').reduce((a, k) => a?.[k], te) || key;

    const insta = { platform: 'instagram', label: '', url: 'https://instagram.com/aminamma' };
    const custom = { platform: 'other', label: 'Wholesale Inquiry', url: 'https://dairy.in/wholesale' };

    expect(getSocialLinkDisplayLabel(insta, tEn)).toBe('Instagram');
    expect(getSocialLinkDisplayLabel(insta, tTe)).toBe('Instagram');
    expect(getSocialLinkDisplayLabel({ platform: 'google_maps_profile', label: '' }, tTe)).toBe(
      'Google బిజినెస్ ప్రొఫైల్'
    );
    expect(getSocialLinkDisplayLabel(custom, tEn)).toBe('Wholesale Inquiry');
  });
});

describe('SocialBusinessLinks Component & Admin/Customer Integration', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('renders nothing on customer pages when empty or all links are disabled (never renders placeholder URLs)', async () => {
    vi.doMock('../../context/DairySettingsContext', () => ({
      useDairySettings: () => ({
        settings: {
          social_links: [
            { id: 'd1', platform: 'facebook', url: 'https://facebook.com/hidden', enabled: false },
            { id: 'd2', platform: 'instagram', url: 'https://example.com/placeholder', enabled: true },
          ],
        },
      }),
    }));
    vi.doMock('../../context/LanguageContext', () => ({
      useLanguage: () => ({
        t: (key) => key.split('.').reduce((a, k) => a?.[k], en) || key,
      }),
    }));

    const { SocialBusinessLinks } = await import('../../components/common/SocialBusinessLinks');
    const html = renderToStaticMarkup(React.createElement(SocialBusinessLinks));
    expect(html).toBe('');

    vi.doUnmock('../../context/DairySettingsContext');
    vi.doUnmock('../../context/LanguageContext');
  });

  it('renders enabled valid links with target="_blank" and rel="noopener noreferrer"', async () => {
    vi.doMock('../../context/DairySettingsContext', () => ({
      useDairySettings: () => ({
        settings: {
          social_links: [
            { id: '1', platform: 'instagram', url: 'https://instagram.com/aminammadairy', enabled: true },
            { id: '2', platform: 'youtube', url: 'https://youtube.com/@aminammadairy', enabled: true },
            { id: '3', platform: 'facebook', url: 'https://facebook.com/disabled', enabled: false },
          ],
        },
      }),
    }));
    vi.doMock('../../context/LanguageContext', () => ({
      useLanguage: () => ({
        t: (key) => key.split('.').reduce((a, k) => a?.[k], en) || key,
      }),
    }));

    const { SocialBusinessLinks } = await import('../../components/common/SocialBusinessLinks');
    const html = renderToStaticMarkup(React.createElement(SocialBusinessLinks, { variant: 'light' }));
    expect(html).toContain('Follow &amp; Connect');
    expect(html).toContain('https://instagram.com/aminammadairy');
    expect(html).toContain('https://youtube.com/@aminammadairy');
    expect(html).not.toContain('facebook.com/disabled');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');

    vi.doUnmock('../../context/DairySettingsContext');
    vi.doUnmock('../../context/LanguageContext');
  });

  it('wires AdminSettingsPage CRUD, Finance persistence, Footer, Home Contact, About Dairy, and Customer Portal cleanly', () => {
    const settingsPage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminSettingsPage.jsx'), 'utf8');
    const adminSocial = fs.readFileSync(path.join(ROOT, 'src/components/admin/AdminSocialLinksSection.jsx'), 'utf8');
    const financeSvc = fs.readFileSync(path.join(ROOT, 'src/services/financeService.js'), 'utf8');
    const layout = fs.readFileSync(path.join(ROOT, 'src/layouts/CustomerLayout.jsx'), 'utf8');
    const home = fs.readFileSync(path.join(ROOT, 'src/pages/customer/HomePage.jsx'), 'utf8');
    const about = fs.readFileSync(path.join(ROOT, 'src/pages/customer/AboutDairyPage.jsx'), 'utf8');
    const account = fs.readFileSync(path.join(ROOT, 'src/pages/customer/CustomerAccountPage.jsx'), 'utf8');

    expect(settingsPage).toContain('AdminSocialLinksSection');
    expect(adminSocial).toContain('Social Media &amp; Business Links');
    expect(adminSocial).toContain('updateSocialBusinessLinks');
    expect(adminSocial).toContain('Remove Business Link?');
    expect(financeSvc).toContain('export async function updateSocialBusinessLinks');

    // Wired across all 4 required customer surfaces while preserving phone numbers and both dairy locations
    for (const src of [layout, home, about, account]) {
      expect(src).toContain('SocialBusinessLinks');
      expect(src).toContain('Dairy Farm');
      expect(src).toContain('SELLING_LOCATION_COORDINATES');
      expect(src).toContain('getMergedContactNumbers');
    }
  });
});
