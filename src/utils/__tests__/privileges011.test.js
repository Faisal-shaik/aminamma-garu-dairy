import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  PUBLIC_PRODUCT_COLUMNS,
  AUTHENTICATED_PRODUCT_COLUMNS,
} from '../../services/catalogService';
import {
  PUBLIC_DAIRY_SETTINGS_COLUMNS,
  AUTHENTICATED_DAIRY_SETTINGS_COLUMNS,
} from '../../context/DairySettingsContext';

const ROOT = path.resolve(__dirname, '../../../');
const MIG_DIR = path.join(ROOT, 'supabase/migrations');

const migFiles = fs.readdirSync(MIG_DIR).sort();
const migContents = Object.fromEntries(
  migFiles.map((f) => [f, fs.readFileSync(path.join(MIG_DIR, f), 'utf8')])
);
const mig011 = migContents['011_table_privileges_and_column_security.sql'];
const mig009 = migContents['009_final_security_hardening.sql'];
const mig010 = migContents['010_concurrency_inventory_and_timezone_hardening.sql'];

const catalogServiceSrc = fs.readFileSync(
  path.join(ROOT, 'src/services/catalogService.js'),
  'utf8'
);
const dairySettingsContextSrc = fs.readFileSync(
  path.join(ROOT, 'src/context/DairySettingsContext.jsx'),
  'utf8'
);

function stripSqlComments(sql) {
  return sql
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
}

function extractColumnGrantColumns(sql, tableName, role) {
  const escapedTable = tableName.replace('.', '\\.');
  const re = new RegExp(
    `GRANT\\s+SELECT\\s*\\(([^)]+)\\)\\s*ON\\s+TABLE\\s+${escapedTable}\\s+TO\\s+${role}\\s*;`,
    'i'
  );
  const match = sql.match(re);
  if (!match) return null;
  return match[1]
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
}

describe('Migration 011: Least-Privilege Matrix & Non-Destructive Hardening', () => {
  it('exists, avoids GRANT ALL, revokes excessive privileges, and preserves service_role', () => {
    expect(mig011).toBeTruthy();
    const mig011Statements = stripSqlComments(mig011);
    expect(mig011Statements).not.toMatch(/\bGRANT\s+ALL\b/i);
    expect(mig011Statements).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(mig011Statements).not.toMatch(/\bALTER\s+TABLE[\s\S]*?\bDISABLE\s+ROW\s+LEVEL\s+SECURITY\b/i);

    expect(mig011Statements).toMatch(
      /REVOKE\s+SELECT,\s*INSERT,\s*UPDATE,\s*DELETE,\s*TRUNCATE,\s*REFERENCES,\s*TRIGGER\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+FROM\s+PUBLIC,\s*anon,\s*authenticated;/i
    );
    expect(mig011Statements).toMatch(
      /GRANT\s+SELECT,\s*INSERT,\s*UPDATE,\s*DELETE\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+TO\s+service_role;/i
    );
  });

  it('grants anon access ONLY to categories, promotions, and column-scoped products & dairy_settings', () => {
    const anonAllowedTables = [
      'categories',
      'promotions',
      'products',
      'dairy_settings',
    ];
    const allTables = [
      'roles',
      'profiles',
      'addresses',
      'dairy_settings',
      'audit_logs',
      'categories',
      'products',
      'promotions',
      'milk_collections',
      'milk_quality_records',
      'milk_rate_charts',
      'inventory_movements',
      'orders',
      'order_items',
      'subscriptions',
      'subscription_history',
      'subscription_deliveries',
      'delivery_records',
      'invoices',
      'invoice_items',
      'payments',
      'customer_ledger',
    ];

    expect(allTables).toHaveLength(22);

    expect(mig011).toMatch(/GRANT\s+SELECT\s+ON\s+TABLE\s+public\.categories\s+TO\s+anon;/i);
    expect(mig011).toMatch(/GRANT\s+SELECT\s+ON\s+TABLE\s+public\.promotions\s+TO\s+anon;/i);

    for (const tbl of allTables) {
      if (!anonAllowedTables.includes(tbl)) {
        const re = new RegExp(`public\\.${tbl}\\b[^;]*\\bTO\\s+[^;]*\\banon\\b`, 'i');
        expect(mig011).not.toMatch(re);
      }
    }
    expect(mig011).not.toMatch(/\bGRANT\s+(?:INSERT|UPDATE|DELETE)\b[^;]*\bTO\s+[^;]*\banon\b/i);
  });

  it('enforces the exact 22-table minimum privilege matrix for authenticated', () => {
    const selectOnly = [
      'roles',
      'inventory_movements',
      'orders',
      'order_items',
      'subscription_history',
      'subscription_deliveries',
      'delivery_records',
      'invoices',
      'invoice_items',
      'payments',
      'customer_ledger',
    ];
    const selectInsert = ['subscriptions'];
    const selectUpdate = ['dairy_settings'];
    const selectInsertUpdate = ['profiles', 'milk_rate_charts'];
    const fullCrud = [
      'addresses',
      'categories',
      'products',
      'promotions',
      'milk_collections',
    ];
    const zeroAccess = ['audit_logs', 'milk_quality_records'];

    expect(
      selectOnly.length +
        selectInsert.length +
        selectUpdate.length +
        selectInsertUpdate.length +
        fullCrud.length +
        zeroAccess.length
    ).toBe(22);

    for (const tbl of selectOnly) {
      expect(mig011).toMatch(
        new RegExp(`GRANT\\s+SELECT\\s+ON\\s+TABLE\\s+public\\.${tbl}\\s+TO\\s+authenticated;`, 'i')
      );
    }
    for (const tbl of selectInsert) {
      expect(mig011).toMatch(
        new RegExp(
          `GRANT\\s+SELECT,\\s*INSERT\\s+ON\\s+TABLE\\s+public\\.${tbl}\\s+TO\\s+authenticated;`,
          'i'
        )
      );
    }
    for (const tbl of selectUpdate) {
      expect(mig011).toMatch(
        new RegExp(
          `GRANT\\s+SELECT,\\s*UPDATE\\s+ON\\s+TABLE\\s+public\\.${tbl}\\s+TO\\s+authenticated;`,
          'i'
        )
      );
    }
    for (const tbl of selectInsertUpdate) {
      expect(mig011).toMatch(
        new RegExp(
          `GRANT\\s+SELECT,\\s*INSERT,\\s*UPDATE\\s+ON\\s+TABLE\\s+public\\.${tbl}\\s+TO\\s+authenticated;`,
          'i'
        )
      );
    }
    for (const tbl of fullCrud) {
      expect(mig011).toMatch(
        new RegExp(
          `GRANT\\s+SELECT,\\s*INSERT,\\s*UPDATE,\\s*DELETE\\s+ON\\s+TABLE\\s+public\\.${tbl}\\s+TO\\s+authenticated;`,
          'i'
        )
      );
    }
    for (const tbl of zeroAccess) {
      expect(mig011).not.toMatch(
        new RegExp(`GRANT\\s+[^;]*public\\.${tbl}\\b[^;]*\\bTO\\s+[^;]*\\bauthenticated\\b`, 'i')
      );
    }
  });
});

describe('Migration 011 & Frontend: Column Security, Product Visibility & Settings Exposure', () => {
  it('uses explicit column-level SELECT grants for anon on dairy_settings and hides upi_id from anon', () => {
    const anonSettingsCols = extractColumnGrantColumns(mig011, 'public.dairy_settings', 'anon');
    expect(anonSettingsCols).toBeTruthy();
    expect(anonSettingsCols).toEqual(PUBLIC_DAIRY_SETTINGS_COLUMNS);

    expect(anonSettingsCols).not.toContain('upi_id');
    expect(anonSettingsCols).not.toContain('public_app_url');
    expect(anonSettingsCols).not.toContain('id');
    expect(anonSettingsCols).not.toContain('created_at');
    expect(anonSettingsCols).not.toContain('updated_at');

    // Authenticated customers and admins still receive upi_id
    expect(AUTHENTICATED_DAIRY_SETTINGS_COLUMNS).toContain('upi_id');
    expect(AUTHENTICATED_DAIRY_SETTINGS_COLUMNS).toContain('public_app_url');
    expect(dairySettingsContextSrc).not.toContain(".select('*')");
    expect(dairySettingsContextSrc).toContain('PUBLIC_DAIRY_SETTINGS_COLUMNS');
    expect(dairySettingsContextSrc).toContain('AUTHENTICATED_DAIRY_SETTINGS_COLUMNS');
  });

  it('uses explicit column-level SELECT grants for anon on products aligned with catalogService.js', () => {
    const anonProductCols = extractColumnGrantColumns(mig011, 'public.products', 'anon');
    expect(anonProductCols).toBeTruthy();
    expect(anonProductCols).toEqual(PUBLIC_PRODUCT_COLUMNS);

    expect(anonProductCols).not.toContain('slug');
    expect(anonProductCols).not.toContain('updated_at');
    // Preserved per explicit public stock-display and guest cart validation requirements
    expect(anonProductCols).toContain('available_stock');
    expect(anonProductCols).toContain('show_stock_to_customer');

    expect(AUTHENTICATED_PRODUCT_COLUMNS).toContain('slug');
    expect(AUTHENTICATED_PRODUCT_COLUMNS).toContain('updated_at');

    // getProducts & getProductById no longer use select('*, ...')
    expect(catalogServiceSrc).not.toContain(".select('*, categories");
    expect(catalogServiceSrc).toContain('PUBLIC_PRODUCT_COLUMNS');
    expect(catalogServiceSrc).toContain('AUTHENTICATED_PRODUCT_COLUMNS');
  });

  it('prevents anonymous callers from reading unavailable products via RLS while preserving admin & subscriber reads', () => {
    expect(mig011).toMatch(/DROP\s+POLICY\s+IF\s+EXISTS\s+"Public read products"\s+ON\s+public\.products;/i);
    expect(mig011).toMatch(
      /CREATE\s+POLICY\s+"Public read products"\s+ON\s+public\.products\s+FOR\s+SELECT\s+USING\s*\(/i
    );
    expect(mig011).toContain('is_available = TRUE');
    expect(mig011).toContain('(SELECT public.is_admin())');
    expect(mig011).toContain('(SELECT auth.uid()) IS NOT NULL');
    expect(mig011).toContain('FROM public.subscriptions s');
  });
});

describe('Migration 011: Ownership RLS, Immutability Triggers & SECURITY DEFINER RPC Preservation', () => {
  it('keeps customer ownership RLS, invoice immutability, and customer_ledger append-only protections intact', () => {
    // Customer ownership policies hardened in 009 remain defined in latest policy set
    expect(mig009).toContain('CREATE POLICY "Users read own profile" ON public.profiles');
    expect(mig009).toContain('CREATE POLICY "Customer manage own addresses" ON public.addresses');
    expect(mig009).toContain('CREATE POLICY "Customer read own orders" ON public.orders');
    expect(mig009).toContain('CREATE POLICY "Customer read own invoices" ON public.invoices');
    expect(mig009).toContain('CREATE POLICY "Customer read own ledger" ON public.customer_ledger');

    // Invoice & ledger triggers in 009 remain intact, plus DML revoked at table level in 011
    expect(mig009).toContain('CREATE OR REPLACE FUNCTION public.protect_finalized_invoice()');
    expect(mig009).toContain('CREATE OR REPLACE FUNCTION public.prevent_finalized_invoice_delete()');
    expect(mig009).toContain('CREATE OR REPLACE FUNCTION public.prevent_ledger_mutation()');
    expect(mig011).not.toMatch(/DROP\s+TRIGGER/i);
  });

  it('preserves SECURITY DEFINER RPC EXECUTE privileges for storefront, customer & admin workflows', () => {
    // Public / guest + authenticated RPCs (009)
    expect(mig009).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.place_order\b[\s\S]*?\bTO\s+anon,\s*authenticated,\s*service_role;/i
    );
    expect(mig009).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.lookup_guest_order\b[\s\S]*?\bTO\s+anon,\s*authenticated,\s*service_role;/i
    );

    // Customer & admin authenticated RPCs across 009 & 010
    expect(mig009).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.get_customer_balance\b[\s\S]*?\bTO\s+authenticated,\s*service_role;/i
    );
    expect(mig009).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.mark_delivery_status\b[\s\S]*?\bTO\s+authenticated,\s*service_role;/i
    );
    expect(mig009).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.update_order_status\b[\s\S]*?\bTO\s+authenticated,\s*service_role;/i
    );
    expect(mig010).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.update_subscription_state\b[\s\S]*?\bTO\s+authenticated,\s*service_role;/i
    );
    expect(mig010).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.generate_daily_deliveries\b[\s\S]*?\bTO\s+authenticated,\s*service_role;/i
    );
    expect(mig010).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.generate_customer_invoice\b[\s\S]*?\bTO\s+authenticated,\s*service_role;/i
    );
    expect(mig010).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.record_customer_payment\b[\s\S]*?\bTO\s+authenticated,\s*service_role;/i
    );
    expect(mig010).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.record_inventory_adjustment\b[\s\S]*?\bTO\s+authenticated,\s*service_role;/i
    );
  });
});
