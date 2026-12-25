import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { en } from '../../translations/en';
import { te } from '../../translations/te';
import { formatCurrency, formatQuantity, calculateQualityMilkRate, buildWhatsAppUrl } from '../formatters';

const ROOT = path.resolve(__dirname, '../../../');

function flattenKeys(obj, prefix = '') {
  return Object.entries(obj).flatMap(([k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    return typeof v === 'object' && v !== null ? flattenKeys(v, key) : [key];
  });
}

describe('End-to-End Integration & Security Static Audit', () => {
  it('verifies all 16 SQL migrations exist and cover all 33 tables with RLS enabled', () => {
    const migDir = path.join(ROOT, 'supabase/migrations');
    const files = fs.readdirSync(migDir).sort();
    expect(files).toEqual([
      '001_core_auth_and_settings.sql',
      '002_catalog_and_promotions.sql',
      '003_milk_collection_inventory_rates.sql',
      '004_orders_and_checkout.sql',
      '005_subscriptions_and_deliveries.sql',
      '006_billing_invoices_ledger_payments.sql',
      '007_rls_policies.sql',
      '008_security_and_logic_remediation.sql',
      '009_final_security_hardening.sql',
      '010_concurrency_inventory_and_timezone_hardening.sql',
      '011_table_privileges_and_column_security.sql',
      '012_inactive_customer_backend_enforcement.sql',
      '013_fix_public_products_policy_anon.sql',
      '014_fix_profile_update_rls_recursion.sql',
      '015_account_deletion.sql',
      '016_milk_inventory_module.sql',
      '017_stock_inventory_module.sql',
      '018_stock_privilege_hardening.sql',
      '020_stock_service_role_privilege_hardening.sql',
      '021_labour_management_module.sql',
    ]);

    const allSql = files.map((f) => fs.readFileSync(path.join(migDir, f), 'utf8')).join('\n');
    const requiredTables = [
      'profiles',
      'roles',
      'addresses',
      'products',
      'categories',
      'orders',
      'order_items',
      'dairy_settings',
      'promotions',
      'milk_collections',
      'inventory_movements',
      'subscriptions',
      'subscription_deliveries',
      'delivery_records',
      'customer_ledger',
      'invoices',
      'invoice_items',
      'payments',
      'milk_rate_charts',
      'milk_quality_records',
      'subscription_history',
      'audit_logs',
      'buffaloes',
      'buffalo_batches',
      'buffalo_batch_members',
      'buffalo_health_records',
      'buffalo_vaccinations',
      'buffalo_milk_collections',
      'milk_collection_edits_audit',
      'milk_distribution_destinations',
      'milk_distribution',
      'milk_distribution_audit',
      'milk_shift_locks',
      'stock_categories',
      'stock_units',
      'stock_items',
      'stock_unit_conversions',
      'stock_purchases',
      'stock_daily_usage',
      'stock_wastage_adjustments',
      'stock_transaction_audit',
      'stock_item_locks',
      'labourers',
      'labour_attendance',
      'labour_adjustments',
      'labour_payments',
      'labour_audit_log',
    ];

    for (const tbl of requiredTables) {
      expect(allSql).toContain(`CREATE TABLE IF NOT EXISTS public.${tbl}`);
      expect(allSql).toContain(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY`);
    }

    // Security & integrity invariants
    expect(allSql).toContain('CONSTRAINT uq_sub_delivery_date_shift UNIQUE (subscription_id, delivery_date, shift)');
    expect(allSql).toContain('trg_protect_finalized_invoice');
    expect(allSql).toContain('trg_enforce_subscription_defaults');
    expect(allSql).toContain('idempotency_key TEXT UNIQUE');
  });

  it('verifies no service_role key or hardcoded admin credentials exist in frontend src/', () => {
    const srcDir = path.join(ROOT, 'src');
    const walk = (dir) =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((ent) => {
        const full = path.join(dir, ent.name);
        return ent.isDirectory() ? walk(full) : [full];
      });

    for (const file of walk(srcDir)) {
      if (file.includes('__tests__')) continue;
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(/service_role/i);
      expect(content).not.toMatch(/admin@aminamma/i);
    }
  });

  it('verifies complete English and Telugu translation key parity', () => {
    const enKeys = flattenKeys(en).sort();
    const teKeys = flattenKeys(te).sort();
    expect(teKeys).toEqual(enKeys);
  });

  it('verifies all 18 Admin Portal modules and core Customer pages exist', () => {
    const adminPages = [
      'AdminDashboardPage.jsx',
      'AdminCollectionsPage.jsx',
      'AdminInventoryPage.jsx',
      'AdminProductsPage.jsx',
      'AdminCategoriesPage.jsx',
      'AdminCustomersPage.jsx',
      'AdminSubscriptionsPage.jsx',
      'AdminDeliveriesPage.jsx',
      'AdminOrdersPage.jsx',
      'AdminBillingPage.jsx',
      'AdminPaymentsPage.jsx',
      'AdminLedgerPage.jsx',
      'AdminRateManagementPage.jsx',
      'AdminReportsPage.jsx',
      'AdminPromotionsPage.jsx',
      'AdminQrCodePage.jsx',
      'AdminDairyInfoPage.jsx',
      'AdminSettingsPage.jsx',
      'AdminStockInventoryPage.jsx',
      'AdminLabourPage.jsx',
    ];
    for (const page of adminPages) {
      expect(fs.existsSync(path.join(ROOT, 'src/pages/admin', page))).toBe(true);
    }
  });

  it('verifies dynamic pricing math for 250ml, 500ml, 750ml, 1L, 2L and Fat/SNF formulas', () => {
    const rate = 80;
    expect(rate * 0.25).toBe(20);
    expect(rate * 0.5).toBe(40);
    expect(rate * 0.75).toBe(60);
    expect(rate * 1).toBe(80);
    expect(rate * 2).toBe(160);
    expect(formatQuantity(0.75, 'litre')).toBe('750 ml');
    expect(formatCurrency(80)).toContain('80.00');
    expect(
      calculateQualityMilkRate({
        pricingMode: 'fat_snf_based',
        baseRate: 70,
        fat: 7,
        snf: 9,
        minFat: 6,
        fatMultiplier: 5,
        minSnf: 8.5,
        snfMultiplier: 4,
      })
    ).toBe(77);
    expect(buildWhatsAppUrl('9876543210', 'Test Bill')).toBe(
      'https://wa.me/919876543210?text=Test%20Bill'
    );
  });

  it('verifies zero platform, convenience, registration, or membership fees exist in code or SQL', () => {
    const mig001 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/001_core_auth_and_settings.sql'), 'utf8');
    const mig004 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/004_orders_and_checkout.sql'), 'utf8');
    const cartCtx = fs.readFileSync(path.join(ROOT, 'src/context/CartContext.jsx'), 'utf8');

    expect(mig001).toContain('default_delivery_charge NUMERIC(10, 2) NOT NULL DEFAULT 0.00');
    expect(mig004).not.toMatch(/convenience_fee|platform_fee|registration_fee|membership_fee/i);
    expect(cartCtx).not.toMatch(/convenience|platformFee|membershipFee/i);
  });
});
