import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  normalizeCustomerSearchQuery,
  matchesCustomerQuery,
  dedupeCustomers,
  filterCustomersByQuery,
  formatCustomerOptionLabel,
  paginateItems,
} from '../customerSearch';
import {
  DAIRY_COORDINATES,
  SELLING_LOCATION_COORDINATES,
  getDairyLocations,
} from '../dairyContact';
import { en } from '../../translations/en';
import { te } from '../../translations/te';

const ROOT = process.cwd();

const SAMPLE_CUSTOMERS = [
  {
    id: 'a1b2c3d4-1111-4111-8111-111111111111',
    customer_code: 'CUS-0001',
    full_name: 'Suresh Kumar Reddy',
    mobile: '9876543210',
    alt_mobile: '9123456780',
    email: 'suresh.reddy@example.com',
    village: 'Nandikotkur',
    customer_type: 'regular',
    is_active: true,
    user_id: 'u-1',
  },
  {
    id: 'b2c3d4e5-2222-4222-8222-222222222222',
    customer_code: 'CUS-0002',
    full_name: 'Lakshmi Devi',
    mobile: '9988776655',
    alt_mobile: '',
    email: 'lakshmi.devi@dairy.in',
    village: 'Kurnool',
    customer_type: 'subscription',
    is_active: true,
    user_id: 'u-2',
  },
  {
    id: 'c3d4e5f6-3333-4333-8333-333333333333',
    customer_code: 'CUS-0003',
    full_name: 'Ramesh Babu',
    mobile: '9000111222',
    alt_mobile: null,
    email: 'ramesh99@gmail.com',
    village: 'Atmakur',
    customer_type: 'one_time',
    is_active: false,
    user_id: null,
  },
];

describe('Admin Customer Search Utilities & Server Search', () => {
  it('1. searches customers by full name (case-insensitive)', () => {
    const hits = filterCustomersByQuery(SAMPLE_CUSTOMERS, 'Lakshmi Devi');
    expect(hits).toHaveLength(1);
    expect(hits[0].id).toBe('b2c3d4e5-2222-4222-8222-222222222222');
  });

  it('2. searches customers by partial name and trims extra spaces', () => {
    const hits = filterCustomersByQuery(SAMPLE_CUSTOMERS, '   suresh   KUMAR  ');
    expect(hits).toHaveLength(1);
    expect(hits[0].full_name).toBe('Suresh Kumar Reddy');
    expect(normalizeCustomerSearchQuery('  ramesh , (babu)  ')).toBe('ramesh babu');
  });

  it('3. searches customers by primary or alternate mobile number (partial and full)', () => {
    expect(filterCustomersByQuery(SAMPLE_CUSTOMERS, '998877')[0]?.customer_code).toBe('CUS-0002');
    expect(filterCustomersByQuery(SAMPLE_CUSTOMERS, '9123456780')[0]?.customer_code).toBe('CUS-0001');
  });

  it('4. searches customers by email address (case-insensitive & partial)', () => {
    const hits = filterCustomersByQuery(SAMPLE_CUSTOMERS, '  LAKSHMI.DEVI@DAIRY.IN ');
    expect(hits).toHaveLength(1);
    expect(hits[0].customer_code).toBe('CUS-0002');
    expect(filterCustomersByQuery(SAMPLE_CUSTOMERS, '@gmail.com')).toHaveLength(1);
  });

  it('5. searches customers by customer ID (customer_code and UUID)', () => {
    expect(filterCustomersByQuery(SAMPLE_CUSTOMERS, 'cus-0003')[0]?.full_name).toBe('Ramesh Babu');
    expect(
      filterCustomersByQuery(SAMPLE_CUSTOMERS, 'a1b2c3d4-1111-4111-8111-111111111111')[0]?.full_name
    ).toBe('Suresh Kumar Reddy');
  });

  it('6. returns empty array for unmatched queries and preserves empty-state UI copy', () => {
    expect(filterCustomersByQuery(SAMPLE_CUSTOMERS, 'nonexistent-person-999')).toEqual([]);
    expect(matchesCustomerQuery(null, 'test')).toBe(false);
    const selectSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/admin/CustomerSearchSelect.jsx'),
      'utf8'
    );
    const customersSrc = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminCustomersPage.jsx'),
      'utf8'
    );
    expect(selectSrc).toContain('No customers found');
    expect(customersSrc).toContain('No customers found');
  });

  it('7. formats selected customer cleanly and exposes clear selection controls', () => {
    expect(formatCustomerOptionLabel(SAMPLE_CUSTOMERS[0])).toBe(
      'Suresh Kumar Reddy · 9876543210 · CUS-0001'
    );
    expect(formatCustomerOptionLabel(null)).toBe('');

    const selectSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/admin/CustomerSearchSelect.jsx'),
      'utf8'
    );
    expect(selectSrc).toContain('aria-label="Clear selected customer"');
    expect(selectSrc).toContain('aria-label="Clear search query"');
    expect(selectSrc).toContain('allowAll ? allValue : \'\'');
  });

  it('8. handles large customer lists, pagination, deduplication, and server query paging', async () => {
    const many = Array.from({ length: 120 }, (_, i) => ({
      id: `cust-${i + 1}`,
      customer_code: `CUS-${String(i + 1).padStart(4, '0')}`,
      full_name: `Customer ${i + 1}`,
      mobile: `900000${String(i).padStart(4, '0')}`,
      email: `c${i + 1}@dairy.test`,
    }));

    // Deduplication prevents duplicate rows
    const withDupes = [...many, many[0], many[5]];
    const deduped = dedupeCustomers(withDupes);
    expect(deduped).toHaveLength(120);

    const p1 = paginateItems(deduped, 1, 20);
    const p6 = paginateItems(deduped, 6, 20);
    expect(p1.totalCount).toBe(120);
    expect(p1.totalPages).toBe(6);
    expect(p1.rows).toHaveLength(20);
    expect(p1.rows[0].customer_code).toBe('CUS-0001');
    expect(p6.rows[19].customer_code).toBe('CUS-0120');

    // Verify searchCustomers builds server-side range, count, and OR filter without full-table dump
    vi.resetModules();
    const calls = { range: null, orFilter: null };
    const builder = {
      select: vi.fn(() => builder),
      eq: vi.fn(() => builder),
      neq: vi.fn(() => builder),
      is: vi.fn(() => builder),
      or: vi.fn((expr) => {
        calls.orFilter = expr;
        return builder;
      }),
      order: vi.fn(() => builder),
      range: vi.fn((from, to) => {
        calls.range = [from, to];
        return Promise.resolve({
          data: [SAMPLE_CUSTOMERS[0], SAMPLE_CUSTOMERS[0]],
          count: 45,
          error: null,
        });
      }),
    };
    vi.doMock('../../lib/supabase', () => ({
      supabase: { from: vi.fn(() => builder) },
      requireSupabase: vi.fn(),
    }));

    const { searchCustomers } = await import('../../services/financeService');
    const res = await searchCustomers({ search: '  Suresh  ', page: 2, pageSize: 20 });

    expect(calls.range).toEqual([20, 39]);
    expect(calls.orFilter).toContain('full_name.ilike.%suresh%');
    expect(calls.orFilter).toContain('mobile.ilike.%suresh%');
    expect(calls.orFilter).toContain('email.ilike.%suresh%');
    expect(calls.orFilter).toContain('customer_code.ilike.%suresh%');
    expect(res.rows).toHaveLength(1); // deduped server rows
    expect(res.totalCount).toBe(45);
    expect(res.totalPages).toBe(3);

    vi.doUnmock('../../lib/supabase');
  });

  it('9. wires reusable customer search & server pagination across all relevant admin pages', () => {
    const pagesUsingReusableSelector = [
      'src/pages/admin/AdminSubscriptionsPage.jsx',
      'src/pages/admin/AdminBillingPage.jsx',
      'src/pages/admin/AdminPaymentsPage.jsx',
      'src/pages/admin/AdminLedgerPage.jsx',
      'src/pages/admin/AdminReportsPage.jsx',
    ];

    for (const relPath of pagesUsingReusableSelector) {
      const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      expect(code).toContain('CustomerSearchSelect');
      expect(code).not.toMatch(/getCustomers\s*\(/);
    }

    const adminCustomers = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminCustomersPage.jsx'),
      'utf8'
    );
    expect(adminCustomers).toContain('searchCustomers');
    expect(adminCustomers).toContain('Previous');
    expect(adminCustomers).toContain('Next');
    expect(adminCustomers).toContain('Clear customer search');
    expect(adminCustomers).not.toMatch(/getCustomers\s*\(/);

    const adminDeliveries = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminDeliveriesPage.jsx'),
      'utf8'
    );
    expect(adminDeliveries).toContain('search.trim().toLowerCase()');
    expect(adminDeliveries).toContain('d.customer_code');

    const adminOrders = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminOrdersPage.jsx'),
      'utf8'
    );
    expect(adminOrders).toContain('searchTerm.trim().toLowerCase()');
    expect(adminOrders).toContain('ord.email');
  });
});

describe('Customer Portal Top Location Navigation & Two-Location Consistency', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('10 & 13. places LocationMenu prominently in customer header for desktop and mobile with bilingual labels', async () => {
    const layoutSrc = fs.readFileSync(path.join(ROOT, 'src/layouts/CustomerLayout.jsx'), 'utf8');
    expect(layoutSrc).toContain("from '../components/common/LocationMenu'");
    expect(layoutSrc).toContain('<LocationMenu />');

    // Bilingual EN/TE keys
    expect(en.nav.ourLocations).toBe('Our Locations');
    expect(en.nav.locationsShort).toBe('Location');
    expect(en.nav.dairyFarm).toBe('Dairy Farm');
    expect(te.nav.ourLocations).toBeTruthy();
    expect(te.nav.locationsShort).toBeTruthy();

    // Render LocationMenu cleanly via mocked contexts to test responsive trigger + menu ARIA
    vi.doMock('../../context/DairySettingsContext', () => ({
      useDairySettings: () => ({ settings: { google_maps_url: '' } }),
    }));
    vi.doMock('../../context/LanguageContext', () => ({
      useLanguage: () => ({
        t: (key) => key.split('.').reduce((acc, part) => acc?.[part], en) || key,
      }),
    }));

    const { LocationMenu } = await import('../../components/common/LocationMenu');
    const html = renderToStaticMarkup(React.createElement(LocationMenu));

    expect(html).toContain('Our Locations');
    expect(html).toContain('Location');
    expect(html).toContain('aria-haspopup="menu"');
    // Main button text does not dump raw physical address or coordinate strings
    expect(html).not.toContain('15.663472');
    expect(html).not.toContain('15.768528');

    vi.doUnmock('../../context/DairySettingsContext');
    vi.doUnmock('../../context/LanguageContext');
  });

  it('11 & 12. preserves exact Dairy Farm and Product Selling Location Google Maps URLs separately', () => {
    const locations = getDairyLocations();
    expect(locations).toHaveLength(2);

    const farm = locations.find((l) => l.id === 'dairy_farm');
    const shop = locations.find((l) => l.id === 'selling_location');

    expect(farm).toBeTruthy();
    expect(farm.lat).toBe(15.663472);
    expect(farm.lng).toBe(77.475306);
    expect(farm.directionsUrl).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=15.663472,77.475306'
    );
    expect(DAIRY_COORDINATES.directionsUrl).toBe(farm.directionsUrl);

    expect(shop).toBeTruthy();
    expect(shop.name).toBe('Aminamma Gari Dairy – Product Selling Location');
    expect(shop.lat).toBe(15.768528);
    expect(shop.lng).toBe(77.483972);
    expect(shop.directionsUrl).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=15.768528,77.483972'
    );
    expect(SELLING_LOCATION_COORDINATES.directionsUrl).toBe(shop.directionsUrl);
    expect(farm.directionsUrl).not.toBe(shop.directionsUrl);
  });

  it('14. preserves existing customer routes, cart, login/account navigation, and avoids long address display', () => {
    const layoutSrc = fs.readFileSync(path.join(ROOT, 'src/layouts/CustomerLayout.jsx'), 'utf8');
    const homeSrc = fs.readFileSync(path.join(ROOT, 'src/pages/customer/HomePage.jsx'), 'utf8');
    const aboutSrc = fs.readFileSync(path.join(ROOT, 'src/pages/customer/AboutDairyPage.jsx'), 'utf8');
    const accountSrc = fs.readFileSync(
      path.join(ROOT, 'src/pages/customer/CustomerAccountPage.jsx'),
      'utf8'
    );

    // Core customer navigation intact
    for (const route of ['to="/"', 'to="/products"', 'to="/subscriptions"', 'to="/about"', 'to="/cart"', 'to="/login"', 'to="/account"']) {
      expect(layoutSrc).toContain(route);
    }
    expect(layoutSrc).toContain('<LanguageSwitcher');

    // No customer-facing pages display raw business_address string
    expect(layoutSrc).not.toContain('settings.business_address');
    expect(homeSrc).not.toContain('settings.business_address');
    expect(aboutSrc).not.toContain('settings.business_address');
    expect(accountSrc).not.toContain('settings.business_address');
  });
});
