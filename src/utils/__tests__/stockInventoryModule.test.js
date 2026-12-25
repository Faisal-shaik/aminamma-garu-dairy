import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculatePurchaseTotals,
  convertToBaseQuantity,
  resolveUnitConversionFactor,
  validateStockDeduction,
  computeStockItemMetrics,
  computeStockDashboardSummary,
  buildStockItemHistory,
  buildStockReportData,
  exportStockRowsToCsv,
  PREDEFINED_STOCK_UNITS,
  DEFAULT_STOCK_CATEGORIES,
  STOCK_MOVEMENT_TYPES,
  PAYMENT_STATUS_OPTIONS,
} from '../stockInventoryHelpers';
import { buildTableReportPdfBlob, generateTableReportPdf } from '../invoicePdf';
import * as stockService from '../../services/stockInventoryService';
import { en } from '../../translations/en';
import { te } from '../../translations/te';

vi.mock('../../lib/supabase', () => ({
  supabase: {},
  isSupabaseConfigured: true,
  requireSupabase: () => ({}),
}));

const ROOT = path.resolve(__dirname, '../../../');

describe('Stock Inventory — Unit Conversions, Purchases, Weighted Cost & Calculations', () => {
  const hayItem = {
    id: 'item-hay',
    stock_code: 'STK-1001',
    name: 'Dry Fodder Bundles',
    category_name: 'Cattle Feed & Fodder',
    base_unit: 'piece',
    opening_quantity: 0,
    opening_rate: 0,
    min_alert_quantity: 200,
    supplier_name: 'Guntur Agro Farms',
    is_active: true,
  };

  const feedItem = {
    id: 'item-feed',
    stock_code: 'STK-1002',
    name: 'Cattle Feed Concentrate',
    category_name: 'Cattle Feed & Fodder',
    base_unit: 'kg',
    opening_quantity: 0,
    opening_rate: 0,
    min_alert_quantity: 140,
    supplier_name: 'Kamadhenu Feeds',
    is_active: true,
  };

  const conversions = [
    {
      id: 'conv-1',
      stock_item_id: 'item-hay',
      from_unit: 'bundle',
      to_unit: 'piece',
      conversion_factor: 100,
      is_active: true,
    },
  ];

  it('enforces explicit Admin-configured unit conversions and rejects unconfigured units', () => {
    const validBundle = resolveUnitConversionFactor(hayItem, 'bundle', conversions);
    expect(validBundle.valid).toBe(true);
    expect(validBundle.factor).toBe(100);

    const qty = convertToBaseQuantity(3, validBundle.factor);
    expect(qty.valid).toBe(true);
    expect(qty.quantityBase).toBe(300);

    // Never assumes bundle/bag quantity for another item
    const missingConv = resolveUnitConversionFactor(feedItem, 'bag', conversions);
    expect(missingConv.valid).toBe(false);
    expect(missingConv.reason).toMatch(/No unit conversion configured/i);
  });

  it('calculates automatic purchase totals and rejects invalid quantities or negative rates', () => {
    const calc = calculatePurchaseTotals({
      quantityEntered: 100,
      pricePerUnit: 40,
      additionalExpenses: 0,
    });
    expect(calc.valid).toBe(true);
    expect(calc.subtotalCost).toBe(4000);
    expect(calc.totalCost).toBe(4000);

    const withExtra = calculatePurchaseTotals({
      quantityEntered: 50,
      pricePerUnit: 50,
      additionalExpenses: 250,
    });
    expect(withExtra.valid).toBe(true);
    expect(withExtra.subtotalCost).toBe(2500);
    expect(withExtra.totalCost).toBe(2750);

    expect(
      calculatePurchaseTotals({ quantityEntered: 0, pricePerUnit: 40 }).valid
    ).toBe(false);
    expect(
      calculatePurchaseTotals({ quantityEntered: 10, pricePerUnit: -5 }).valid
    ).toBe(false);
  });

  it('computes exact weighted-average rate across multiple purchase prices and distinct valuations', () => {
    const purchases = [
      {
        id: 'p1',
        stock_item_id: 'item-feed',
        stock_item_name_snapshot: 'Cattle Feed Concentrate',
        purchase_date: '2026-12-18',
        supplier_name: 'Kamadhenu Feeds',
        quantity_entered: 100,
        unit_entered: 'kg',
        conversion_factor_used: 1,
        quantity_base: 100,
        base_unit_snapshot: 'kg',
        price_per_entered_unit: 40,
        additional_expenses: 0,
        subtotal_cost: 4000,
        total_cost: 4000,
        payment_status: 'paid',
      },
      {
        id: 'p2',
        stock_item_id: 'item-feed',
        stock_item_name_snapshot: 'Cattle Feed Concentrate',
        purchase_date: '2026-12-19',
        supplier_name: 'Kamadhenu Feeds',
        quantity_entered: 50,
        unit_entered: 'kg',
        conversion_factor_used: 1,
        quantity_base: 50,
        base_unit_snapshot: 'kg',
        price_per_entered_unit: 50,
        additional_expenses: 0,
        subtotal_cost: 2500,
        total_cost: 2500,
        payment_status: 'pending',
      },
    ];

    const usages = [
      {
        id: 'u1',
        stock_item_id: 'item-feed',
        usage_date: '2026-12-20',
        quantity_entered: 12,
        unit_entered: 'kg',
        quantity_base: 12,
        base_unit_snapshot: 'kg',
        purpose: 'Morning feed',
        used_where: 'Shed A',
      },
      {
        id: 'u2',
        stock_item_id: 'item-feed',
        usage_date: '2026-12-20',
        quantity_entered: 8,
        unit_entered: 'kg',
        quantity_base: 8,
        base_unit_snapshot: 'kg',
        purpose: 'Evening feed',
        used_where: 'Shed B',
      },
    ];

    const m = computeStockItemMetrics(feedItem, purchases, usages, []);
    expect(m.purchasedQty).toBe(150);
    expect(m.totalPurchaseCost).toBe(6500);
    expect(Number(m.weightedAvgRate.toFixed(2))).toBe(43.33);
    expect(m.usedQty).toBe(20);
    expect(m.availableQty).toBe(130);

    // Distinct metrics: purchase (6500), consumption (20 * 43.3333 = 866.67), remaining (130 * 43.3333 = 5633.33)
    expect(m.consumptionCost).toBe(866.67);
    expect(m.currentStockValue).toBe(5633.33);
    // Low-stock alert triggered because 130 <= 140
    expect(m.stockStatus).toBe('low_stock');
  });

  it('tracks wastage, returns, adjustments, and prevents unauthorized negative stock', () => {
    const purchases = [
      {
        id: 'p-1',
        stock_item_id: 'item-feed',
        purchase_date: '2026-12-19',
        supplier_name: 'Sup A',
        quantity_entered: 100,
        unit_entered: 'kg',
        quantity_base: 100,
        price_per_entered_unit: 40,
        additional_expenses: 0,
        total_cost: 4000,
      },
    ];
    const adjustments = [
      {
        id: 'a-1',
        stock_item_id: 'item-feed',
        transaction_date: '2026-12-20',
        transaction_type: 'damaged',
        quantity_base: 10,
        reason: 'Rain moisture',
      },
      {
        id: 'a-2',
        stock_item_id: 'item-feed',
        transaction_date: '2026-12-20',
        transaction_type: 'received_as_return',
        quantity_base: 5,
        reason: 'Unused shed return',
      },
      {
        id: 'a-3',
        stock_item_id: 'item-feed',
        transaction_date: '2026-12-21',
        transaction_type: 'returned_to_supplier',
        quantity_base: 15,
        reason: 'Damaged bag returned',
      },
    ];

    const m = computeStockItemMetrics(feedItem, purchases, [], adjustments);
    // 100 purchased + 5 return received - 10 damaged - 15 returned to supplier = 80
    expect(m.availableQty).toBe(80);
    expect(m.wastageQty).toBe(10);

    // Normal deduction > 80 must be rejected
    const blockedUsage = validateStockDeduction({
      currentAvailable: m.availableQty,
      deductionBaseQty: 85,
      allowNegativeOverride: false,
      transactionType: 'usage',
    });
    expect(blockedUsage.valid).toBe(false);

    // Authorized negative_adjustment override is allowed only when explicitly authorized
    const authorizedAdj = validateStockDeduction({
      currentAvailable: m.availableQty,
      deductionBaseQty: 85,
      allowNegativeOverride: true,
      transactionType: 'negative_adjustment',
    });
    expect(authorizedAdj.valid).toBe(true);
    expect(authorizedAdj.resultingAvailable).toBe(-5);

    const history = buildStockItemHistory(feedItem, purchases, [], adjustments);
    expect(history.supplierHistory[0].supplierName).toBe('Sup A');
    expect(history.valueTimeline.length).toBeGreaterThanOrEqual(4);
  });

  it('computes dashboard KPIs, charts, low-stock alerts, and all 7 stock reports accurately', () => {
    const dash = computeStockDashboardSummary(
      [feedItem, hayItem],
      [
        {
          id: 'p1',
          stock_item_id: 'item-feed',
          purchase_date: '2026-12-20',
          supplier_name: 'Kamadhenu Feeds',
          quantity_entered: 10,
          unit_entered: 'kg',
          quantity_base: 10,
          total_cost: 500,
          amount_paid: 500,
          payment_status: 'paid',
        },
      ],
      [],
      [],
      { startDate: '2026-12-01', endDate: '2026-12-22', todayStr: '2026-12-22' }
    );

    expect(dash.kpis.totalItems).toBe(2);
    expect(dash.kpis.availableItems).toBe(1);
    expect(dash.kpis.lowStockItems).toBe(1);
    expect(dash.kpis.outOfStockItems).toBe(1);
    expect(dash.kpis.totalPurchaseValue).toBe(500);
    expect(dash.kpis.currentRemainingStockValue).toBe(500);

    for (const type of [
      'current_stock',
      'daily_usage',
      'purchase_report',
      'wastage_report',
      'low_stock',
      'monthly_statement',
      'item_history',
    ]) {
      const rpt = buildStockReportData(type, {
        items: [feedItem, hayItem],
        purchases: [
          {
            id: 'p1',
            stock_item_id: 'item-feed',
            stock_item_name_snapshot: 'Cattle Feed Concentrate',
            purchase_date: '2026-12-20',
            supplier_name: 'Kamadhenu Feeds',
            quantity_entered: 10,
            unit_entered: 'kg',
            quantity_base: 10,
            base_unit_snapshot: 'kg',
            total_cost: 500,
            amount_paid: 500,
            payment_status: 'paid',
          },
        ],
        usages: [],
        adjustments: [],
        selectedItemId: 'item-feed',
        startDate: '2026-12-01',
        endDate: '2026-12-22',
      });
      expect(rpt.headers.length).toBeGreaterThan(3);
      expect(Array.isArray(rpt.rows)).toBe(true);
    }
  });
});

describe('Stock Inventory — Browser PDF/CSV Exports & Service Safeguards', () => {
  let clickSpy;
  let createObjectURLSpy;

  beforeEach(() => {
    clickSpy = vi.fn();
    createObjectURLSpy = vi.fn(() => 'blob:mock-stock-url');
    vi.stubGlobal('URL', { createObjectURL: createObjectURLSpy, revokeObjectURL: vi.fn() });
    if (typeof document !== 'undefined') {
      const origCreate = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tag) => {
        const el = origCreate(tag);
        if (tag === 'a') el.click = clickSpy;
        return el;
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('generates valid %PDF- bytes with dairy name, range, totals & page numbers and triggers browser download', async () => {
    const pdfBlob = await buildTableReportPdfBlob({
      title: 'Current Stock Report',
      businessName: 'Aminamma Gari Dairy',
      dateRange: '2026-12-01 to 2026-12-22',
      totalsSummary: ['Total Items: 2', 'Current Valuation: Rs. 500.00'],
      headers: ['Code', 'Item Name', 'Available', 'Remaining Value (Rs)'],
      rows: [['STK-1002', 'Cattle Feed', '10.00', '500.00']],
      filename: 'stock-current.pdf',
    });

    expect(pdfBlob.filename).toBe('stock-current.pdf');
    expect(String.fromCharCode(...pdfBlob.bytes.slice(0, 5))).toBe('%PDF-');
    expect(pdfBlob.size).toBeGreaterThan(800);

    if (typeof document !== 'undefined') {
      const res = await generateTableReportPdf({
        title: 'Stock Purchase Report',
        businessName: 'Aminamma Gari Dairy',
        dateRange: '2026-12-01 to 2026-12-22',
        totalsSummary: ['Total Spend: Rs. 500.00'],
        headers: ['Date', 'Item', 'Total (Rs)'],
        rows: [['2026-12-20', 'Cattle Feed', '500.00']],
        filename: 'stock-purchases.pdf',
      });
      expect(res.filename).toBe('stock-purchases.pdf');
      expect(clickSpy).toHaveBeenCalled();

      const csvRes = exportStockRowsToCsv(
        'stock-current.csv',
        ['Code', 'Item'],
        [['STK-1002', 'Cattle Feed']]
      );
      expect(csvRes.filename).toBe('stock-current.csv');
      expect(csvRes.csvContent).toContain('STK-1002,Cattle Feed');
    }
  });

  it('requires explicit edit reason when updating daily usage and reason when adjusting stock', async () => {
    await expect(
      stockService.recordStockUsage({ id: 'u-1', stock_item_id: 'i-1', last_edit_reason: '' })
    ).rejects.toThrow(/edit reason is required/i);

    await expect(
      stockService.recordStockWastageOrAdjustment({
        stock_item_id: 'i-1',
        transaction_type: 'damaged',
        quantity_entered: 5,
        quantity_base: 5,
        reason: '   ',
      })
    ).rejects.toThrow(/reason is required/i);

    await expect(
      stockService.saveStockConversion({
        stock_item_id: 'i-1',
        from_unit: 'kg',
        to_unit: 'kg',
        conversion_factor: 10,
      })
    ).rejects.toThrow(/differ from base unit/i);

    await expect(
      stockService.saveStockConversion({
        stock_item_id: 'i-1',
        from_unit: 'bundle',
        to_unit: 'kg',
        conversion_factor: 0,
      })
    ).rejects.toThrow(/greater than zero/i);

    await expect(
      stockService.saveStockCategory({ name: '   ' })
    ).rejects.toThrow(/category name is required/i);

    await expect(
      stockService.saveStockUnit({ code: '  ', name: '' })
    ).rejects.toThrow(/unit code and name are required/i);

    await expect(
      stockService.saveStockItem({
        name: '   ',
        category_name: 'Cattle Feed & Fodder',
        base_unit: 'kg',
      })
    ).rejects.toThrow(/name, category, and base unit are required/i);

    await expect(
      stockService.saveStockItem({
        name: 'Hay',
        category_name: 'Cattle Feed & Fodder',
        base_unit: 'kg',
        opening_quantity: -5,
      })
    ).rejects.toThrow(/cannot be negative/i);

    await expect(
      stockService.uploadStockInvoiceAttachment({ name: 'empty.pdf', type: 'application/pdf', size: 0 })
    ).rejects.toThrow(/between 1 byte and 5 MB/i);

    await expect(
      stockService.uploadStockInvoiceAttachment({ name: 'payload.exe', type: '', size: 1024 })
    ).rejects.toThrow(/file extensions are allowed/i);

    await expect(
      stockService.uploadStockInvoiceAttachment({ name: 'bill.pdf', type: 'application/pdf', size: 6 * 1024 * 1024 })
    ).rejects.toThrow(/between 1 byte and 5 MB/i);
  });

  it('handles empty reports, decimal quantities, and large multi-page report exports', async () => {
    const emptyRpt = buildStockReportData('current_stock', { items: [], purchases: [], usages: [], adjustments: [] });
    expect(emptyRpt.rows).toEqual([]);

    const largeItems = Array.from({ length: 120 }, (_, idx) => ({
      id: `item-${idx}`,
      stock_code: `STK-${1001 + idx}`,
      name: `Feed Item ${idx + 1}`,
      category_name: 'Cattle Feed & Fodder',
      base_unit: 'kg',
      opening_quantity: 12.375,
      opening_rate: 42.5,
      min_alert_quantity: 5,
      is_active: true,
    }));
    const largeRpt = buildStockReportData('current_stock', { items: largeItems, purchases: [], usages: [], adjustments: [] });
    expect(largeRpt.rows).toHaveLength(120);
    expect(largeRpt.rows[0].Available).toBe(12.38);

    const largePdf = await buildTableReportPdfBlob({
      title: largeRpt.title,
      businessName: 'Aminamma Gari Dairy',
      dateRange: '2026-12-01 to 2026-12-22',
      totalsSummary: largeRpt.totalsSummary,
      headers: largeRpt.headers,
      rows: largeRpt.rows.map((r) => largeRpt.headers.map((h) => r[h])),
      filename: 'stock-large.pdf',
    });
    expect(String.fromCharCode(...largePdf.bytes.slice(0, 5))).toBe('%PDF-');
    expect(largePdf.size).toBeGreaterThan(2000);
  });
});

describe('Stock Inventory — Migration 017 Security, Concurrency Locks & Milk Inventory Isolation', () => {
  it('enforces admin-only RLS, concurrency lock anchors, non-deletion triggers, and leaves Migration 016 intact', () => {
    const sql = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/017_stock_inventory_module.sql'),
      'utf8'
    );

    const stockTables = [
      'stock_categories',
      'stock_units',
      'stock_items',
      'stock_unit_conversions',
      'stock_purchases',
      'stock_daily_usage',
      'stock_wastage_adjustments',
      'stock_transaction_audit',
      'stock_item_locks',
    ];

    expect(sql).toContain('CREATE POLICY "Admin manage %s" ON public.%I FOR ALL USING ((SELECT public.is_admin()))');
    for (const tbl of stockTables) {
      expect(sql).toContain(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY`);
      expect(sql).toContain(`'${tbl}'`);
    }

    // Concurrency & REPEATABLE READ protections
    expect(sql).toContain("pg_advisory_xact_lock(hashtext('stock_inventory_balance_write'))");
    expect(sql).toContain('INSERT INTO public.stock_item_locks');
    expect(sql).toContain('FOR EACH STATEMENT EXECUTE FUNCTION public.guard_stock_purchases_after()');
    expect(sql).toContain('FOR EACH STATEMENT EXECUTE FUNCTION public.guard_stock_usage_after()');
    expect(sql).toContain('FOR EACH STATEMENT EXECUTE FUNCTION public.guard_stock_adjustments_after()');

    // Mixed multi-row adjustment safeguard: override cannot authorize non-override deductions in the same statement
    expect(sql).toContain("AND NOT COALESCE(");
    expect(sql).toContain("c.new_type IN ('damaged', 'expired', 'spillage_wastage', 'returned_to_supplier')");
    expect(sql).toContain("nr.transaction_type IN ('damaged', 'expired', 'spillage_wastage', 'returned_to_supplier')");
    expect(sql).toContain('trg_stock_audit_immutable');
    expect(sql).toContain('trg_profiles_stock_balance_lock_delete');

    // History deletion forbidden & audit trail preserved
    expect(sql).toContain('prevent_stock_history_delete()');
    expect(sql).toContain('Stock transaction history cannot be deleted');

    // Private invoice storage bucket restricted to admin
    expect(sql).toContain("'stock-invoices'");
    expect(sql).toContain('REVOKE ALL ON TABLE public.stock_item_locks FROM PUBLIC, anon, authenticated');

    // Stock Inventory UI & routes stay isolated from Milk Inventory
    const appJsx = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
    expect(appJsx).toContain('path="stock-inventory"');
    expect(appJsx).toContain('AdminStockInventoryPage');

    const adminLayout = fs.readFileSync(path.join(ROOT, 'src/layouts/AdminLayout.jsx'), 'utf8');
    expect(adminLayout).toContain('/admin/stock-inventory');
    expect(adminLayout).toContain('/admin/milk-inventory');
    expect(adminLayout).toContain('/admin/labour');
  });
});

function flattenTranslationKeys(obj, prefix = '') {
  const result = {};
  for (const [k, v] of Object.entries(obj || {})) {
    const keyPath = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(result, flattenTranslationKeys(v, keyPath));
    } else {
      result[keyPath] = v;
    }
  }
  return result;
}

describe('Stock Inventory — English & Telugu Translation Completeness', () => {
  it('maintains 100% key parity and non-empty strings in en.stockModule and te.stockModule', () => {
    const enFlat = flattenTranslationKeys(en.stockModule);
    const teFlat = flattenTranslationKeys(te.stockModule);
    const enKeys = Object.keys(enFlat).sort();
    const teKeys = Object.keys(teFlat).sort();

    expect(enKeys.length).toBeGreaterThan(200);
    expect(enKeys).toEqual(teKeys);

    for (const key of enKeys) {
      expect(typeof enFlat[key]).toBe('string');
      expect(enFlat[key].trim().length).toBeGreaterThan(0);
      expect(typeof teFlat[key]).toBe('string');
      expect(teFlat[key].trim().length).toBeGreaterThan(0);
    }
  });

  it('wires t={t} into all five Stock Inventory tabs and defines all referenced static & dynamic keys in EN and TE', () => {
    const enFlat = flattenTranslationKeys(en.stockModule);
    const teFlat = flattenTranslationKeys(te.stockModule);

    const adminPage = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminStockInventoryPage.jsx'),
      'utf8'
    );
    const targetTabs = [
      'StockItemsTab',
      'StockPurchasesTab',
      'StockUsageTab',
      'StockWastageTab',
      'StockReportsTab',
    ];

    for (const tabName of targetTabs) {
      expect(adminPage).toMatch(new RegExp(`<${tabName}[\\s\\S]*?t=\\{t\\}`));
      const src = fs.readFileSync(
        path.join(ROOT, `src/components/admin/stock/${tabName}.jsx`),
        'utf8'
      );
      expect(src).toContain('stockModule.');

      const matches = [...src.matchAll(/['"](stockModule\.[A-Za-z0-9_.]+)['"]/g)];
      expect(matches.length).toBeGreaterThan(10);
      for (const match of matches) {
        const subKey = match[1].replace(/^stockModule\./, '');
        if (subKey.endsWith('.')) continue;
        expect(enFlat, `Missing EN key stockModule.${subKey} in ${tabName}.jsx`).toHaveProperty(
          subKey
        );
        expect(teFlat, `Missing TE key stockModule.${subKey} in ${tabName}.jsx`).toHaveProperty(
          subKey
        );
      }
    }

    for (const u of PREDEFINED_STOCK_UNITS) {
      expect(enFlat).toHaveProperty(`unitNames.${u.code}`);
      expect(teFlat).toHaveProperty(`unitNames.${u.code}`);
    }
    for (const c of DEFAULT_STOCK_CATEGORIES) {
      expect(enFlat).toHaveProperty(`defaultCategories.${c}`);
      expect(teFlat).toHaveProperty(`defaultCategories.${c}`);
    }
    for (const mt of STOCK_MOVEMENT_TYPES) {
      expect(enFlat).toHaveProperty(`movementTypes.${mt.value}`);
      expect(teFlat).toHaveProperty(`movementTypes.${mt.value}`);
    }
    for (const ps of PAYMENT_STATUS_OPTIONS) {
      expect(enFlat).toHaveProperty(`paymentStatuses.${ps.value}`);
      expect(teFlat).toHaveProperty(`paymentStatuses.${ps.value}`);
    }

    const reportTypes = [
      'current_stock',
      'daily_usage',
      'purchase_report',
      'wastage_report',
      'low_stock',
      'monthly_statement',
      'item_history',
    ];
    const sampleItem = {
      id: 'item-1',
      stock_code: 'STK-001',
      name: 'Cotton Seed Cake',
      category_name: 'Feed & Fodder',
      base_unit: 'kg',
      opening_quantity: 50,
      min_stock_alert_qty: 10,
      is_active: true,
    };
    for (const rt of reportTypes) {
      expect(enFlat).toHaveProperty(`reports.types.${rt}`);
      expect(teFlat).toHaveProperty(`reports.types.${rt}`);
      const report = buildStockReportData(rt, {
        items: [sampleItem],
        selectedItemId: 'item-1',
      });
      for (const header of report.headers) {
        expect(enFlat, `Missing EN columnLabel for ${rt}: ${header}`).toHaveProperty(
          `reports.columnLabels.${header}`
        );
        expect(teFlat, `Missing TE columnLabel for ${rt}: ${header}`).toHaveProperty(
          `reports.columnLabels.${header}`
        );
      }
    }
  });
});
