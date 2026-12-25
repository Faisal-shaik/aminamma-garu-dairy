import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { en } from '../../translations/en';
import { te } from '../../translations/te';
import { uploadDairyImage } from '../../services/catalogService';
import {
  getTodayIST,
  addDaysIST,
  getMonthStartIST,
  getMonthEndIST,
  getWeekStartIST,
  formatShortDateIST,
} from '../istDate';
import {
  authorizeEdgeRequest,
  constantTimeEqual,
  isValidIsoDate,
} from '../../../supabase/functions/_shared/auth';

const ROOT = path.resolve(__dirname, '../../../');

function collectFiles(dir, exts) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, exts));
    } else if (exts.includes(path.extname(entry.name))) {
      results.push(full);
    }
  }
  return results;
}

function collectKeys(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

describe('Phase B & F: Environment Variables, Secret Hygiene & Upload Validation', () => {
  it('uses only VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, and VITE_APP_URL in frontend source', () => {
    const srcFiles = collectFiles(path.join(ROOT, 'src'), ['.js', '.jsx']);
    const discoveredEnvVars = new Set();
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const matches = content.match(/import\.meta\.env\.([A-Z0-9_]+)/g) || [];
      for (const m of matches) {
        discoveredEnvVars.add(m.replace('import.meta.env.', ''));
      }
    }
    expect(Array.from(discoveredEnvVars).sort()).toEqual([
      'VITE_APP_URL',
      'VITE_SUPABASE_ANON_KEY',
      'VITE_SUPABASE_URL',
    ]);

    const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
    const exampleViteVars = (envExample.match(/^VITE_[A-Z0-9_]+/gm) || []).sort();
    expect(exampleViteVars).toEqual([
      'VITE_APP_URL',
      'VITE_SUPABASE_ANON_KEY',
      'VITE_SUPABASE_URL',
    ]);
  });

  it('validates image MIME type and 5 MB limit in uploadDairyImage before calling storage', async () => {
    await expect(uploadDairyImage(null)).rejects.toThrow(/No image file selected/i);
    await expect(
      uploadDairyImage({ name: 'bad.svg', type: 'image/svg+xml', size: 1024 })
    ).rejects.toThrow(/Only JPG, PNG, and WebP/i);
    await expect(
      uploadDairyImage({ name: 'huge.png', type: 'image/png', size: 6 * 1024 * 1024 })
    ).rejects.toThrow(/5 MB or smaller/i);
  });
});

describe('Phase C & F: Edge Function Security Hardening', () => {
  it('enforces HTTP methods and avoids leaking upstream errors or runtime details', () => {
    const genFn = fs.readFileSync(
      path.join(ROOT, 'supabase/functions/generate-daily-deliveries/index.ts'),
      'utf8'
    );
    const waFn = fs.readFileSync(
      path.join(ROOT, 'supabase/functions/send-whatsapp-notification/index.ts'),
      'utf8'
    );

    expect(genFn).toContain('status: 405');
    expect(genFn).toContain('Failed to generate daily deliveries');
    expect(genFn).not.toContain('err.message');

    expect(waFn).toContain('status: 405');
    expect(waFn).toContain('WhatsApp provider request failed');
    expect(waFn).not.toContain('err.message');
    expect(waFn).not.toContain('new Response(JSON.stringify(data)');
  });
});

describe('Phase B & D: Auth Session Resilience & Inactive Account Guards', () => {
  it('blocks inactive users in ProtectedRoute, LoginPage, and AdminLoginPage', () => {
    const authCtx = fs.readFileSync(path.join(ROOT, 'src/context/AuthContext.jsx'), 'utf8');
    const protectedRoute = fs.readFileSync(
      path.join(ROOT, 'src/components/common/ProtectedRoute.jsx'),
      'utf8'
    );
    const loginPage = fs.readFileSync(path.join(ROOT, 'src/pages/auth/LoginPage.jsx'), 'utf8');
    const adminLoginPage = fs.readFileSync(
      path.join(ROOT, 'src/pages/auth/AdminLoginPage.jsx'),
      'utf8'
    );

    expect(authCtx).toContain('.catch(');
    expect(authCtx).toContain('isActive');

    expect(protectedRoute).toContain('if (!isActive)');
    expect(protectedRoute).toContain('Account Deactivated');
    expect(protectedRoute).not.toContain('<a');

    expect(loginPage).toContain('profile?.is_active === false');
    expect(adminLoginPage).toContain('profile?.is_active === false');
  });
});

describe('Phase G: Translations, Public Images, PWA Manifest & Route Integrity', () => {
  it('maintains 100% key parity between English and Telugu translation dictionaries', () => {
    expect(collectKeys(te)).toEqual(collectKeys(en));
  });

  it('verifies all referenced /images/* and PWA icon assets exist in public/', () => {
    const srcFiles = collectFiles(path.join(ROOT, 'src'), ['.js', '.jsx']);
    const imgRefs = new Set();
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const matches = content.match(/['"](\/images\/[^'"]+)['"]/g) || [];
      for (const m of matches) {
        imgRefs.add(m.slice(1, -1));
      }
    }
    expect(imgRefs.size).toBeGreaterThan(0);
    for (const rel of imgRefs) {
      expect(fs.existsSync(path.join(ROOT, 'public', rel)), `Missing asset: ${rel}`).toBe(true);
    }

    expect(fs.existsSync(path.join(ROOT, 'public/favicon.svg'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'public/icons/icon-192x192.png'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'public/icons/icon-512x512.png'))).toBe(true);

    const viteCfg = fs.readFileSync(path.join(ROOT, 'vite.config.js'), 'utf8');
    expect(viteCfg).toContain('VitePWA');
    expect(viteCfg).toContain('/icons/icon-192x192.png');
    expect(viteCfg).toContain('/icons/icon-512x512.png');
  });

  it('verifies all static internal routes referenced in src/ are declared in App.jsx', () => {
    const declaredRoutes = new Set([
      '/',
      '/products',
      '/cart',
      '/checkout',
      '/track-order',
      '/about',
      '/subscriptions',
      '/login',
      '/register',
      '/forgot-password',
      '/reset-password',
      '/account',
      '/account/subscriptions',
      '/admin',
      '/admin/login',
      '/admin/collections',
      '/admin/milk-inventory',
      '/admin/stock-inventory',
      '/admin/labour',
      '/admin/inventory',
      '/admin/products',
      '/admin/categories',
      '/admin/customers',
      '/admin/subscriptions',
      '/admin/deliveries',
      '/admin/orders',
      '/admin/billing',
      '/admin/payments',
      '/admin/ledger',
      '/admin/rates',
      '/admin/reports',
      '/admin/promotions',
      '/admin/qr-code',
      '/admin/dairy-info',
      '/admin/settings',
    ]);

    const srcFiles = collectFiles(path.join(ROOT, 'src'), ['.js', '.jsx']).filter(
      (f) => !f.includes('__tests__')
    );
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const linkMatches = content.match(/\bto="(\/[^"]*)"/g) || [];
      for (const m of linkMatches) {
        const target = m.slice(4, -1);
        expect(declaredRoutes.has(target), `Undeclared route ${target} in ${file}`).toBe(true);
      }
      const navMatches = content.match(/\bnavigate\(\s*['"](\/[^'"]*)['"]/g) || [];
      for (const m of navMatches) {
        const target = m.replace(/^navigate\(\s*['"]/, '').replace(/['"]$/, '');
        expect(declaredRoutes.has(target), `Undeclared navigate target ${target} in ${file}`).toBe(true);
      }
    }
  });
});

describe('Phase B & D: Walk-in Customer / Category Insert Integrity, Admin Reactivation & IST Helpers', () => {
  it('builds explicit payloads in saveCategory and saveCustomerProfile without forwarding id: null', () => {
    const catalogSvc = fs.readFileSync(path.join(ROOT, 'src/services/catalogService.js'), 'utf8');
    const financeSvc = fs.readFileSync(path.join(ROOT, 'src/services/financeService.js'), 'utf8');

    expect(catalogSvc).not.toContain('.insert(category)');
    expect(catalogSvc).toContain('.insert(payload)');

    expect(financeSvc).not.toContain('...customer,');
    expect(financeSvc).toContain('export async function setCustomerActiveStatus(');
  });

  it('provides Admin deactivation & reactivation UI in AdminCustomersPage', () => {
    const custPage = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminCustomersPage.jsx'),
      'utf8'
    );
    expect(custPage).toContain('setCustomerActiveStatus');
    expect(custPage).toContain('Reactivate Customer');
    expect(custPage).toContain('Deactivate Customer');
    expect(custPage).toContain('Active Account');
  });

  it('computes IST dates, week/month bounds, and admin page defaults consistently in Asia/Kolkata', () => {
    const earlyMorningUtc = new Date('2026-12-03T19:00:00Z'); // 2026-12-04 00:30:00 IST
    expect(getTodayIST(earlyMorningUtc)).toBe('2026-12-04');
    expect(getMonthStartIST(earlyMorningUtc)).toBe('2026-12-01');
    expect(getMonthEndIST(earlyMorningUtc)).toBe('2026-12-31');
    expect(addDaysIST('2026-12-04', -6)).toBe('2026-11-28');
    expect(getWeekStartIST(earlyMorningUtc)).toBe('2026-11-29'); // Sunday of that week
    expect(formatShortDateIST('2026-12-04')).toMatch(/04\s+Dec/i);

    const adminPagesToCheck = [
      'src/pages/admin/AdminDashboardPage.jsx',
      'src/pages/admin/AdminCollectionsPage.jsx',
      'src/pages/admin/AdminInventoryPage.jsx',
      'src/pages/admin/AdminRateManagementPage.jsx',
      'src/pages/admin/AdminPromotionsPage.jsx',
      'src/pages/admin/AdminBillingPage.jsx',
      'src/pages/admin/AdminPaymentsPage.jsx',
      'src/pages/admin/AdminReportsPage.jsx',
    ];
    for (const rel of adminPagesToCheck) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(content, `${rel} still uses local format(new Date(), 'yyyy-MM-dd')`).not.toContain(
        "format(new Date(), 'yyyy-MM-dd')"
      );
      expect(content, `${rel} still slices UTC created_at`).not.toContain('created_at?.slice(0, 10)');
    }
  });

  it('splits public.products SELECT RLS by role in migration 013 so anon queries never reference subscriptions', () => {
    const mig013 = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/013_fix_public_products_policy_anon.sql'),
      'utf8'
    );
    expect(mig013).toMatch(/DROP\s+POLICY\s+IF\s+EXISTS\s+"Public read products"\s+ON\s+public\.products;/i);
    expect(mig013).toMatch(
      /CREATE\s+POLICY\s+"Anon read available products"[\s\S]*?TO\s+anon\s+USING\s*\(\s*is_available\s*=\s*TRUE\s*\);/i
    );
    expect(mig013).toMatch(
      /CREATE\s+POLICY\s+"Authenticated read products"[\s\S]*?TO\s+authenticated\s+USING\s*\(/i
    );
    expect(mig013).toContain('FROM public.subscriptions s');
    expect(mig013).toContain('(SELECT public.current_profile_id())');
  });

  it('verifies Edge Function auth helpers (constantTimeEqual, isValidIsoDate, authorizeEdgeRequest)', async () => {
    expect(constantTimeEqual('secret-123', 'secret-123')).toBe(true);
    expect(constantTimeEqual('secret-123', 'secret-124')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(false);

    expect(isValidIsoDate('2026-12-03')).toBe(true);
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('not-a-date')).toBe(false);

    const noCreds = await authorizeEdgeRequest({
      headers: new Headers(),
      secretHeaderName: 'x-cron-secret',
      expectedSecret: 'top-secret',
      verifyAdminJwt: async () => false,
    });
    expect(noCreds.authorized).toBe(false);

    const validSecret = await authorizeEdgeRequest({
      headers: new Headers({ 'x-cron-secret': 'top-secret' }),
      secretHeaderName: 'x-cron-secret',
      expectedSecret: 'top-secret',
      verifyAdminJwt: async () => false,
    });
    expect(validSecret).toEqual({ authorized: true, method: 'secret' });

    const nonAdminJwt = await authorizeEdgeRequest({
      headers: new Headers({ authorization: 'Bearer user-jwt' }),
      secretHeaderName: 'x-cron-secret',
      expectedSecret: 'top-secret',
      verifyAdminJwt: async () => false,
    });
    expect(nonAdminJwt.authorized).toBe(false);
    expect(nonAdminJwt.status).toBe(403);

    const adminJwt = await authorizeEdgeRequest({
      headers: new Headers({ authorization: 'Bearer admin-jwt' }),
      secretHeaderName: 'x-cron-secret',
      expectedSecret: 'top-secret',
      verifyAdminJwt: async () => true,
    });
    expect(adminJwt).toEqual({ authorized: true, method: 'admin_jwt' });
  });

  it('verifies vercel.json, .vercelignore, and .gitignore protect secrets and configure PWA headers', () => {
    const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
    expect(vercelCfg.rewrites).toEqual([{ source: '/(.*)', destination: '/index.html' }]);
    const headerSources = vercelCfg.headers.map((h) => h.source);
    expect(headerSources).toContain('/sw.js');
    expect(headerSources).toContain('/manifest.webmanifest');
    expect(headerSources).toContain('/(.*)');

    const vercelIgnore = fs.readFileSync(path.join(ROOT, '.vercelignore'), 'utf8');
    for (const entry of ['.env', '.env.*', '!.env.example', 'supabase/.temp/', 'backups/', 'dist/', 'node_modules/', '.git/']) {
      expect(vercelIgnore).toContain(entry);
    }

    const gitIgnore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    for (const entry of ['.env', '.env.*', '!.env.example', 'supabase/.temp/', 'backups/']) {
      expect(gitIgnore).toContain(entry);
    }
  });
});
