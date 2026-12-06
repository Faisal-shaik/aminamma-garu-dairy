import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { calculateDailyInventorySummary } from '../inventorySummary';

const ROOT = path.resolve(__dirname, '../../../');

describe('AdminInventoryPage Daily Milk Collection Summary', () => {
  const targetDate = '2026-12-03';
  const baseProducts = [
    { id: 'p-buf', milk_type: 'buffalo', available_stock: 42.5 },
    { id: 'p-cow', milk_type: 'cow', available_stock: 18 },
    { id: 'p-curd', milk_type: 'other', available_stock: 10 },
  ];

  it('counts normal milk collection movements for the selected date by milk type', () => {
    const movements = [
      { id: 'm1', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'collection', reference_type: 'milk_collections', reference_id: 'c1', quantity_change: 30.25 },
      { id: 'm2', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'collection', reference_type: 'milk_collections', reference_id: 'c2', quantity_change: 19.75 },
      { id: 'm3', movement_date: targetDate, milk_type: 'cow', movement_type: 'collection', reference_type: 'milk_collections', reference_id: 'c3', quantity_change: 25 },
      // Different date should be ignored
      { id: 'm4', movement_date: '2026-12-02', milk_type: 'buffalo', movement_type: 'collection', reference_type: 'milk_collections', reference_id: 'c4', quantity_change: 100 },
    ];

    const summary = calculateDailyInventorySummary(movements, baseProducts, targetDate);
    expect(summary.buffalo.collected).toBe(50);
    expect(summary.cow.collected).toBe(25);
    expect(summary.other.collected).toBe(0);
    expect(summary.buffalo.liveProductStock).toBe(42.5);
    expect(summary.cow.liveProductStock).toBe(18);
  });

  it('subtracts milk_collection_deleted reversal adjustments accurately on deletion', () => {
    const movements = [
      { id: 'm1', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'collection', reference_type: 'milk_collections', reference_id: 'c1', quantity_change: 40 },
      { id: 'm2', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'adjustment', reference_type: 'milk_collection_deleted', reference_id: 'c1', quantity_change: -40 },
      { id: 'm3', movement_date: targetDate, milk_type: 'cow', movement_type: 'collection', reference_type: 'milk_collections', reference_id: 'c2', quantity_change: 30 },
      { id: 'm4', movement_date: targetDate, milk_type: 'cow', movement_type: 'collection', reference_type: 'milk_collections', reference_id: 'c3', quantity_change: 15 },
      { id: 'm5', movement_date: targetDate, milk_type: 'cow', movement_type: 'adjustment', reference_type: 'milk_collection_deleted', reference_id: 'c2', quantity_change: -30 },
    ];

    const summary = calculateDailyInventorySummary(movements, baseProducts, targetDate);
    expect(summary.buffalo.collected).toBe(0);
    expect(summary.cow.collected).toBe(15);
  });

  it('handles mixed collections, deletions, allocations, releases, wastage, and manual adjustments without double-counting', () => {
    const movements = [
      // Buffalo: 60 collected, 15 deleted => net 45 collected
      { id: 'm1', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'collection', reference_type: 'milk_collections', reference_id: 'c1', quantity_change: 45 },
      { id: 'm2', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'collection', reference_type: 'milk_collections', reference_id: 'c2', quantity_change: 15 },
      { id: 'm3', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'adjustment', reference_type: 'milk_collection_deleted', reference_id: 'c2', quantity_change: -15 },
      // Manual adjustment must NOT alter collected milk total
      { id: 'm4', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'adjustment', reference_type: 'manual_adjustment', reference_id: null, quantity_change: 10 },
      // Duplicate movement ID & duplicate reversal reference_id must not double-count or double-subtract
      { id: 'm1', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'collection', reference_type: 'milk_collections', reference_id: 'c1', quantity_change: 45 },
      { id: 'm3-dup', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'adjustment', reference_type: 'milk_collection_deleted', reference_id: 'c2', quantity_change: -15 },
      // Other existing allocations & wastage must remain accurate
      { id: 'm5', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'subscription_allocation', reference_type: 'subscription_delivery', reference_id: 'sd1', quantity_change: -12 },
      { id: 'm6', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'order_allocation', reference_type: 'order_item', reference_id: 'oi1', quantity_change: -8 },
      { id: 'm7', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'order_release', reference_type: 'order_item_cancel', reference_id: 'oi1', quantity_change: 3 },
      { id: 'm8', movement_date: targetDate, milk_type: 'buffalo', movement_type: 'wastage', reference_type: 'manual_adjustment', reference_id: null, quantity_change: -2.5 },
    ];

    const summary = calculateDailyInventorySummary(movements, baseProducts, targetDate);
    expect(summary.buffalo).toEqual({
      collected: 45,
      subAlloc: 12,
      ordAlloc: 5,
      wastage: 2.5,
      liveProductStock: 42.5,
    });
  });

  it('handles null, undefined, or missing references and non-finite values safely', () => {
    const movements = [
      null,
      undefined,
      { movement_date: targetDate, milk_type: 'buffalo', movement_type: 'collection', quantity_change: 20 },
      { movement_date: targetDate, milk_type: 'buffalo', movement_type: 'adjustment', reference_type: 'milk_collection_deleted', reference_id: null, quantity_change: -5 },
      { movement_date: targetDate, milk_type: 'buffalo', movement_type: 'adjustment', reference_type: 'milk_collection_deleted', reference_id: undefined, quantity_change: -2.5 },
      { movement_date: targetDate, milk_type: 'buffalo', movement_type: 'adjustment', reference_type: null, reference_id: null, quantity_change: 99 },
      { movement_date: targetDate, milk_type: 'cow', movement_type: 'adjustment', reference_type: 'milk_collection_deleted', reference_id: 'orphan', quantity_change: -10 },
      { movement_date: targetDate, milk_type: 'cow', movement_type: 'collection', quantity_change: 'not-a-number' },
    ];

    const summary = calculateDailyInventorySummary(movements, null, targetDate);
    expect(summary.buffalo.collected).toBe(12.5);
    expect(summary.cow.collected).toBe(0);
    expect(summary.buffalo.liveProductStock).toBe(0);

    const empty = calculateDailyInventorySummary(undefined, undefined, targetDate);
    expect(empty.buffalo.collected).toBe(0);
  });

  it('verifies AdminInventoryPage uses calculateDailyInventorySummary', () => {
    const pageSrc = fs.readFileSync(
      path.join(ROOT, 'src/pages/admin/AdminInventoryPage.jsx'),
      'utf8'
    );
    expect(pageSrc).toContain("from '../../utils/inventorySummary'");
    expect(pageSrc).toContain('calculateDailyInventorySummary(movements, products, selectedDate)');
  });
});
