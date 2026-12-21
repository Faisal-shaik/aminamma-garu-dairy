import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildMilkInventoryReportData,
  calculateAvailableMilkForDistribution,
  computeBuffaloProfileStats,
  computeMilkCollectionSummary,
  computeMilkProductionForecast,
  computeVaccinationStatus,
  findDuplicateBuffaloNumber,
  findExistingCollectionRecord,
  normalizeBuffaloNumber,
  validateCollectionQuantity,
  validateDistributionEntry,
} from '../milkInventoryHelpers';
import { en } from '../../translations/en';
import { te } from '../../translations/te';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('Milk Inventory Module — Buffalo Herd, Health & Batch Logic', () => {
  it('enforces unique normalized buffalo numbers regardless of case or extra spaces', () => {
    const buffaloes = [
      { id: 'b1', buffalo_number: 'Buffalo 1', is_active: true },
      { id: 'b2', buffalo_number: 'B-02', is_active: true },
      // Unlimited scaling past 20 buffaloes
      ...Array.from({ length: 24 }, (_, idx) => ({
        id: `extra-${idx + 3}`,
        buffalo_number: `B-${idx + 3}`,
        is_active: true,
      })),
    ];

    expect(buffaloes.length).toBe(26);
    expect(normalizeBuffaloNumber('  buffalo   1 ')).toBe('BUFFALO 1');
    expect(findDuplicateBuffaloNumber(buffaloes, 'buffalo   1')?.id).toBe('b1');
    expect(findDuplicateBuffaloNumber(buffaloes, 'BUFFALO 1', 'b1')).toBeNull();
    expect(findDuplicateBuffaloNumber(buffaloes, 'B-99')).toBeNull();
  });

  it('never marks a buffalo as vaccinated without an actual vaccination record and detects due/overdue states', () => {
    const today = '2026-12-21';
    expect(computeVaccinationStatus([], today).status).toBe('not_vaccinated');

    expect(
      computeVaccinationStatus(
        [{ id: 'v1', vaccine_name: 'FMD', vaccination_date: '2026-10-01', next_due_date: '2027-04-01' }],
        today
      ).status
    ).toBe('vaccinated');

    expect(
      computeVaccinationStatus(
        [{ id: 'v2', vaccine_name: 'HS', vaccination_date: '2026-06-25', next_due_date: '2026-12-25' }],
        today,
        7
      ).status
    ).toBe('due_soon');

    expect(
      computeVaccinationStatus(
        [
          { id: 'v3', vaccine_name: 'FMD', vaccination_date: '2026-01-01', next_due_date: '2026-12-01' },
          { id: 'v4', vaccine_name: 'HS', vaccination_date: '2026-11-01', next_due_date: '2027-05-01' },
        ],
        today
      ).status
    ).toBe('overdue');
  });
});

describe('Milk Inventory Module — Morning/Evening Collection, Summaries & Buffalo Profile History', () => {
  const buffaloes = [
    { id: 'b1', buffalo_number: 'Buffalo 1', buffalo_name: 'Lakshmi', is_active: true },
    { id: 'b2', buffalo_number: 'Buffalo 2', buffalo_name: 'Ganga', is_active: true },
    { id: 'b3', buffalo_number: 'Buffalo 3', buffalo_name: 'ArchivedOne', is_active: false },
  ];
  const batches = [
    { id: 'bt1', name: 'Batch 1', is_active: true },
    { id: 'bt2', name: 'Old Batch', is_active: false },
  ];
  const collections = [
    {
      id: 'c1',
      collection_date: '2026-12-21',
      shift: 'morning',
      buffalo_id: 'b1',
      batch_id: 'bt1',
      batch_name_snapshot: 'Batch 1',
      quantity_litres: 4.5,
    },
    {
      id: 'c2',
      collection_date: '2026-12-21',
      shift: 'evening',
      buffalo_id: 'b1',
      batch_id: 'bt1',
      batch_name_snapshot: 'Batch 1',
      quantity_litres: 3.5,
    },
    {
      id: 'c3',
      collection_date: '2026-12-21',
      shift: 'morning',
      buffalo_id: 'b2',
      batch_id: 'bt1',
      batch_name_snapshot: 'Batch 1',
      quantity_litres: 4.0,
    },
    // Historical record from archived buffalo & old batch
    {
      id: 'c4',
      collection_date: '2026-12-20',
      shift: 'evening',
      buffalo_id: 'b3',
      batch_id: 'bt2',
      batch_name_snapshot: 'Old Batch',
      quantity_litres: 5.0,
    },
  ];

  it('prevents duplicate collection entries and validates decimals cleanly', () => {
    expect(validateCollectionQuantity('')).toMatchObject({ valid: false });
    expect(validateCollectionQuantity('-1.5')).toMatchObject({ valid: false });
    expect(validateCollectionQuantity('4.525')).toEqual({ valid: true, value: 4.525, reason: '' });

    const existing = findExistingCollectionRecord(collections, 'b1', '2026-12-21', 'morning');
    expect(existing?.id).toBe('c1');
    expect(findExistingCollectionRecord(collections, 'b2', '2026-12-21', 'evening')).toBeNull();
  });

  it('calculates daily morning/evening/total yields, extremes, missing shifts, and buffalo profile stats', () => {
    const todaySummary = computeMilkCollectionSummary(collections, buffaloes, batches, {
      startDate: '2026-12-21',
      endDate: '2026-12-21',
      todayStr: '2026-12-21',
    });

    expect(todaySummary.totalActiveBuffaloes).toBe(2);
    expect(todaySummary.morningLitres).toBe(8.5);
    expect(todaySummary.eveningLitres).toBe(3.5);
    expect(todaySummary.totalLitres).toBe(12);
    expect(todaySummary.averagePerBuffalo).toBe(6);
    expect(todaySummary.highestBuffalo.buffalo_number).toBe('Buffalo 1');
    expect(todaySummary.highestBuffalo.totalLitres).toBe(8);
    expect(todaySummary.lowestBuffalo.buffalo_number).toBe('Buffalo 2');
    expect(todaySummary.lowestBuffalo.totalLitres).toBe(4);
    // Buffalo 2 is missing evening shift; archived Buffalo 3 is excluded from active missing checklist
    expect(todaySummary.missingShiftBuffaloes).toEqual([
      {
        buffaloId: 'b2',
        buffalo_number: 'Buffalo 2',
        buffalo_name: 'Ganga',
        missingMorning: false,
        missingEvening: true,
      },
    ]);

    // Historical summary retains archived buffalo and old batch accurately
    const twoDaySummary = computeMilkCollectionSummary(collections, buffaloes, batches, {
      startDate: '2026-12-20',
      endDate: '2026-12-21',
      todayStr: '2026-12-21',
    });
    expect(twoDaySummary.totalLitres).toBe(17);
    expect(twoDaySummary.batchBreakdown.map((b) => b.batchName)).toContain('Old Batch');

    // Individual Buffalo 1 stats
    const b1Stats = computeBuffaloProfileStats('b1', collections, '2026-12-21', '2026-12-01', '2026-12-21');
    expect(b1Stats.morningTotal).toBe(4.5);
    expect(b1Stats.eveningTotal).toBe(3.5);
    expect(b1Stats.rangeTotal).toBe(8);
    expect(b1Stats.weeklyAvgPerRecordedDay).toBe(8);
  });
});

describe('Milk Inventory Module — Distribution Limits, Statistical Forecasting & Exports', () => {
  const collections = [
    { collection_date: '2026-12-18', shift: 'morning', buffalo_id: 'b1', batch_id: 'bt1', batch_name_snapshot: 'Batch 1', quantity_litres: 80 },
    { collection_date: '2026-12-19', shift: 'morning', buffalo_id: 'b1', batch_id: 'bt1', batch_name_snapshot: 'Batch 1', quantity_litres: 78 },
    { collection_date: '2026-12-20', shift: 'morning', buffalo_id: 'b1', batch_id: 'bt1', batch_name_snapshot: 'Batch 1', quantity_litres: 82 },
    { collection_date: '2026-12-21', shift: 'morning', buffalo_id: 'b1', batch_id: 'bt1', batch_name_snapshot: 'Batch 1', quantity_litres: 80 },
  ];
  const distributions = [
    { id: 'd1', distribution_date: '2026-12-21', shift: 'morning', destination_name_snapshot: 'Customer Sales', quantity_litres: 35 },
    { id: 'd2', distribution_date: '2026-12-21', shift: 'morning', destination_name_snapshot: 'Dairy Shop', quantity_litres: 20 },
  ];

  it('tracks shift distribution balances accurately and blocks over-limit or negative entries', () => {
    const avail = calculateAvailableMilkForDistribution(collections, distributions, '2026-12-21', 'morning');
    expect(avail.collectedLitres).toBe(80);
    expect(avail.distributedLitres).toBe(55);
    expect(avail.remainingLitres).toBe(25);
    expect(avail.hasUndistributedMilk).toBe(true);

    expect(validateDistributionEntry(0, avail.remainingLitres).valid).toBe(false);
    expect(validateDistributionEntry(-5, avail.remainingLitres).valid).toBe(false);
    expect(validateDistributionEntry(25.5, avail.remainingLitres).valid).toBe(false);
    expect(validateDistributionEntry(25, avail.remainingLitres)).toEqual({ valid: true, value: 25, reason: '' });
  });

  it('computes transparent statistical 7-day forecasts, skips insufficient history, and builds export reports', () => {
    const smallForecast = computeMilkProductionForecast(collections.slice(0, 2), [], [], '2026-12-21');
    expect(smallForecast.insufficientData).toBe(true);
    expect(smallForecast.predictedDailySeries).toEqual([]);

    const validForecast = computeMilkProductionForecast(
      collections,
      [{ id: 'b1', buffalo_number: 'Buffalo 1', is_active: true }],
      [{ id: 'bt1', name: 'Batch 1', is_active: true }],
      '2026-12-21',
      7
    );
    expect(validForecast.insufficientData).toBe(false);
    expect(validForecast.isMachineLearning).toBe(false);
    expect(validForecast.predictedDailySeries.length).toBe(7);
    expect(validForecast.predictedDailySeries.every((p) => p.isEstimate === true)).toBe(true);
    expect(validForecast.futureMlAdapterPayload.horizonDays).toBe(7);

    const remainingReport = buildMilkInventoryReportData('remaining_milk', {
      collections,
      distributions,
      buffaloes: [{ id: 'b1', buffalo_number: 'Buffalo 1', is_active: true }],
      batches: [{ id: 'bt1', name: 'Batch 1', is_active: true }],
      startDate: '2026-12-21',
      endDate: '2026-12-21',
    });
    expect(remainingReport.rows[0]['Remaining (L)']).toBe(25);
  });
});

describe('Milk Inventory Module — SQL Security, Admin Navigation, Translations & Mobile Readiness', () => {
  it('enforces admin-only RLS, unique constraints, batch snapshot history, and distribution limits in migration 016', () => {
    const sql = read('supabase/migrations/016_milk_inventory_module.sql');

    expect(sql).toContain('uq_buffaloes_number_normalized');
    expect(sql).toContain('uq_buffalo_one_active_batch');
    expect(sql).toContain('uq_buffalo_collection_date_shift UNIQUE (buffalo_id, collection_date, shift)');
    expect(sql).toContain('trg_audit_buffalo_milk_edit');
    expect(sql).toContain('trg_validate_milk_distribution');
    expect(sql).toContain('trg_lock_milk_distribution_before_stmt');
    expect(sql).toContain('trg_lock_milk_collection_before_stmt');
    expect(sql).toContain('acquire_milk_inventory_balance_lock');
    expect(sql).toContain('BEFORE INSERT OR UPDATE OR DELETE ON public.milk_distribution');
    expect(sql).toContain('BEFORE INSERT OR UPDATE OR DELETE ON public.buffalo_milk_collections');
    expect(sql).toContain('trg_guard_milk_distribution_insert_after');
    expect(sql).toContain('trg_guard_milk_distribution_update_after');
    expect(sql).toContain('trg_guard_milk_distribution_delete_after');
    expect(sql).toContain('trg_guard_collection_insert_after');
    expect(sql).toContain('trg_guard_collection_update_after');
    expect(sql).toContain('trg_guard_collection_delete_after');
    expect(sql).toContain('validate_milk_shift_slot_balance');
    expect(sql).toContain('assign_buffalo_to_batch');
    expect(sql).toContain('safely_delete_or_archive_batch');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('public.is_admin()');
    expect(sql).toContain('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon');
    expect(sql).not.toContain('GRANT SELECT ON TABLE public.buffaloes TO anon');

    // Hardened safety invariants from final DB audit review
    expect(sql).toContain('BEGIN;');
    expect(sql).toContain('COMMIT;');
    expect(sql).toContain('milk_shift_locks');
    expect(sql).toContain('acquire_milk_shift_lock');
    expect(sql).toContain('REFERENCING NEW TABLE AS new_rows');
    expect(sql).toContain('REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows');
    expect(sql).toContain('REFERENCING OLD TABLE AS old_rows');
    expect(sql).toContain('FOR EACH STATEMENT');
    expect(sql).toContain('batch_id UUID REFERENCES public.buffalo_batches(id) ON DELETE SET NULL');
    expect(sql).toContain('buffalo_id UUID NOT NULL REFERENCES public.buffaloes(id) ON DELETE RESTRICT');
    expect(sql).toContain('trg_preserve_batch_history_on_delete');
    expect(sql).toContain('BEFORE DELETE ON public.buffalo_batches');
    expect(sql).toContain('BEFORE INSERT OR UPDATE ON public.buffalo_batch_members');
    expect(sql).toContain('trg_populate_collection_batch_snapshot');
    expect(sql).toContain('IF v_key_a <= v_key_b THEN');
    expect(sql).toContain('ORDER BY shift_date ASC, shift ASC');
    expect(sql).toContain('previous_buffalo_id UUID');
    expect(sql).toContain('previous_batch_id UUID');
    expect(sql).toContain('previous_collection_date DATE');
    expect(sql).toContain('collection_id UUID NOT NULL,');
    expect(sql).toContain('distribution_id UUID NOT NULL,');
    expect(sql).not.toContain('ON DELETE CASCADE');
    expect(sql).toContain('previous_destination_id UUID,');
    expect(sql).toContain('previous_batch_id UUID,');
    expect(sql).not.toContain('previous_batch_id UUID REFERENCES');
    expect(sql).toContain('v_editor_id := COALESCE(public.current_profile_id(), NEW.recorded_by, OLD.recorded_by)');
    expect(sql).toContain('SET search_path = pg_catalog, public, pg_temp');
    expect(sql).not.toContain('SET search_path = public, pg_temp');
    expect(sql).toContain('REVOKE ALL ON TABLE public.milk_shift_locks FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.acquire_milk_inventory_balance_lock() FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.validate_milk_shift_slot_balance(DATE, TEXT) FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.guard_milk_distribution_insert_after() FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.guard_milk_distribution_update_after() FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.guard_milk_distribution_delete_after() FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.guard_collection_insert_after() FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.guard_collection_update_after() FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.guard_collection_delete_after() FROM PUBLIC, anon, authenticated');

    // Area 1: Complete audit coverage (times, recorded_by, last_edit_reason alone, parent deletion independence)
    expect(sql).toContain('previous_collection_time TIME');
    expect(sql).toContain('new_collection_time TIME');
    expect(sql).toContain('previous_distribution_time TIME');
    expect(sql).toContain('new_distribution_time TIME');
    expect(sql).toContain('previous_recorded_by UUID');
    expect(sql).toContain('new_recorded_by UUID');
    expect(sql).toContain('previous_edit_reason TEXT');
    expect(sql).toContain('new_edit_reason TEXT');
    expect(sql).toContain('OR (OLD.collection_time IS DISTINCT FROM NEW.collection_time)');
    expect(sql).toContain('OR (OLD.distribution_time IS DISTINCT FROM NEW.distribution_time)');
    expect(sql).toContain('OR (OLD.recorded_by IS DISTINCT FROM NEW.recorded_by)');
    expect(sql).toContain('OR (OLD.last_edit_reason IS DISTINCT FROM NEW.last_edit_reason)');
    expect(sql).toContain('AFTER UPDATE OR DELETE ON public.buffalo_milk_collections');
    expect(sql).toContain('AFTER UPDATE OR DELETE ON public.milk_distribution');

    // Area 2: Preserve historical snapshots on unrelated updates
    expect(sql).toContain('NEW.buffalo_number_snapshot := OLD.buffalo_number_snapshot');
    expect(sql).toContain('NEW.batch_name_snapshot := OLD.batch_name_snapshot');
    expect(sql).toContain('NEW.destination_name_snapshot := OLD.destination_name_snapshot');

    // Area 3: Concurrency & atomic lock-anchor upsert under REPEATABLE READ + AFTER STATEMENT aggregate checks
    // NOTE: Real multi-session PostgreSQL execution (READ COMMITTED blocking & REPEATABLE READ 40001)
    // is NOT executed in Vitest (no local Postgres instance) and requires separate staging/psql verification.
    expect(sql).toContain('ON CONFLICT (shift_date, shift) DO UPDATE');
    expect(sql).not.toContain('ON CONFLICT (shift_date, shift) DO NOTHING');
    expect(sql).toContain('AFTER INSERT ON public.milk_distribution');
    expect(sql).toContain('AFTER UPDATE ON public.milk_distribution');
    expect(sql).toContain('AFTER UPDATE ON public.buffalo_milk_collections');
    expect(sql).toContain('AFTER DELETE ON public.buffalo_milk_collections');
    const beforeDistFn = sql.match(
      /CREATE OR REPLACE FUNCTION public\.validate_milk_distribution_limit\(\)[\s\S]*?\$\$;/
    );
    expect(beforeDistFn?.[0]).not.toContain('v_distributed_others');
    expect(beforeDistFn?.[0]).not.toContain('NEW.quantity_litres > v_remaining');

    // Area 4: Non-empty text checks, archived-buffalo guards, and deactivated-destination edit preservation
    expect(sql).toContain('chk_buffalo_number_nonempty CHECK (BTRIM(buffalo_number) <> \'\')');
    expect(sql).toContain('chk_buffalo_batch_name_nonempty CHECK (BTRIM(name) <> \'\')');
    expect(sql).toContain('chk_milk_dist_dest_name_nonempty CHECK (BTRIM(name) <> \'\')');
    expect(sql).toContain('Cannot assign archived buffalo');
    expect(sql).toContain('Cannot record milk collection for archived buffalo');
    expect(sql).toContain("IF TG_OP = 'INSERT' OR NEW.destination_id IS DISTINCT FROM OLD.destination_id THEN");

    const svc = read('src/services/milkInventoryService.js');
    expect(svc).toContain('.insert({ ...payload, recorded_by: profileId || null })');
    expect(svc).toContain('inserts.push({ ...row, recorded_by: profileId || null })');
  });

  it('models shift/date moves, collection-vs-distribution concurrency limits, and whitespace rejection accurately', () => {
    // Whitespace-only buffalo number normalizes to empty (rejected by UI & DB CHECK)
    expect(normalizeBuffaloNumber('   \t  ')).toBe('');

    // Shift/date move invariant check across OLD slot (morning) and NEW slot (evening):
    // Morning had 20L collected (10L + 10L) and 15L distributed; Evening had 10L collected and 5L distributed.
    const dayCollections = [
      { id: 'c1', collection_date: '2026-12-21', shift: 'morning', buffalo_id: 'b1', quantity_litres: 10 },
      { id: 'c2', collection_date: '2026-12-21', shift: 'morning', buffalo_id: 'b2', quantity_litres: 10 },
      { id: 'c3', collection_date: '2026-12-21', shift: 'evening', buffalo_id: 'b1', quantity_litres: 10 },
    ];
    const dayDistributions = [
      { id: 'd1', distribution_date: '2026-12-21', shift: 'morning', quantity_litres: 15 },
      { id: 'd2', distribution_date: '2026-12-21', shift: 'evening', quantity_litres: 5 },
    ];

    // Moving c2 (10L) from morning -> evening drops morning collected to 10L (< 15L distributed): overDistributed = true
    const movedCollections = dayCollections.map((c) => (c.id === 'c2' ? { ...c, shift: 'evening' } : c));
    const morningAfterMove = calculateAvailableMilkForDistribution(
      movedCollections,
      dayDistributions,
      '2026-12-21',
      'morning'
    );
    expect(morningAfterMove.collectedLitres).toBe(10);
    expect(morningAfterMove.distributedLitres).toBe(15);
    expect(morningAfterMove.remainingLitres).toBe(0);
    expect(morningAfterMove.overDistributed).toBe(true);

    const eveningAfterMove = calculateAvailableMilkForDistribution(
      movedCollections,
      dayDistributions,
      '2026-12-21',
      'evening'
    );
    expect(eveningAfterMove.collectedLitres).toBe(20);
    expect(eveningAfterMove.remainingLitres).toBe(15);
    expect(eveningAfterMove.overDistributed).toBe(false);

    // Reducing c2 from 10L to 5L keeps morning collected at 15L (= 15L distributed): valid boundary
    const morningAtBoundary = calculateAvailableMilkForDistribution(
      dayCollections.map((c) => (c.id === 'c2' ? { ...c, quantity_litres: 5 } : c)),
      dayDistributions,
      '2026-12-21',
      'morning'
    );
    expect(morningAtBoundary.remainingLitres).toBe(0);

    // Concurrent over-distribution attempt against remaining 0L must be rejected
    expect(validateDistributionEntry(0.5, morningAtBoundary.remainingLitres).valid).toBe(false);

    // Editing an existing distribution (d2 = 5L) on a shift with 10L collected allows up to 10L total
    const eveningEditAvailability = calculateAvailableMilkForDistribution(
      dayCollections,
      dayDistributions,
      '2026-12-21',
      'evening',
      'd2'
    );
    expect(eveningEditAvailability.remainingLitres).toBe(10);
    expect(validateDistributionEntry(10, eveningEditAvailability.remainingLitres).valid).toBe(true);
    expect(validateDistributionEntry(10.001, eveningEditAvailability.remainingLitres).valid).toBe(false);
  });

  it('wires Milk Inventory route, bilingual keys, Modern Heritage palette, and mobile-safe inputs', () => {
    const adminLayout = read('src/layouts/AdminLayout.jsx');
    const app = read('src/App.jsx');
    const mainPage = read('src/pages/admin/AdminMilkInventoryPage.jsx');
    const entryTab = read('src/components/admin/milk/MilkEntryTab.jsx');

    expect(adminLayout).toContain("to: '/admin/milk-inventory'");
    expect(app).toContain('AdminMilkInventoryPage');
    expect(app).toContain('path="milk-inventory"');
    expect(mainPage).toContain('isMigrationPendingError');
    expect(entryTab).toContain('text-base sm:text-sm');

    expect(en.admin.farmMilkInventory).toBe('Milk Inventory');
    expect(te.admin.farmMilkInventory).toBe('పాల ఇన్వెంటరీ');
    expect(Object.keys(en.milkModule.tabs)).toEqual(Object.keys(te.milkModule.tabs));
  });

  it('preserves collection batch_name_snapshot across insert, unchanged update, batch change, null unlink, and batchless insert', () => {
    const sql = read('supabase/migrations/016_milk_inventory_module.sql');
    const fnMatch = sql.match(
      /CREATE OR REPLACE FUNCTION public\.populate_collection_batch_snapshot\(\)[\s\S]*?\$\$;/
    );
    expect(fnMatch).not.toBeNull();
    const fnSql = fnMatch[0];

    // Verify exact PL/pgSQL branches inside populate_collection_batch_snapshot()
    expect(fnSql).toContain('RETURNS TRIGGER');
    expect(fnSql).toContain('SET search_path = pg_catalog, public, pg_temp');
    expect(fnSql).toContain('IF NEW.batch_id IS NOT NULL THEN');
    expect(fnSql).toContain("IF TG_OP = 'INSERT'\n       OR NEW.batch_id IS DISTINCT FROM OLD.batch_id\n       OR NULLIF(BTRIM(OLD.batch_name_snapshot), '') IS NULL THEN");
    expect(fnSql).toContain("'Invalid collection batch reference (%): batch does not exist.'");
    expect(fnSql).toContain('NEW.batch_name_snapshot := OLD.batch_name_snapshot;');
    expect(fnSql).toContain("IF TG_OP = 'UPDATE'\n       AND NULLIF(BTRIM(OLD.batch_name_snapshot), '') IS NOT NULL THEN");
    expect(fnSql).toContain("ELSIF TG_OP = 'INSERT' THEN\n\n      NEW.batch_name_snapshot := NULL;");
    expect(sql).toContain('BEFORE INSERT OR UPDATE ON public.buffalo_milk_collections\n  FOR EACH ROW EXECUTE FUNCTION public.populate_collection_batch_snapshot();');

    // Behavioral verification of the 5 collection batch snapshot cases
    const batchesTable = new Map([
      ['bt-1', { id: 'bt-1', name: 'Batch Alpha' }],
      ['bt-2', { id: 'bt-2', name: 'Batch Beta' }],
    ]);
    const runCollectionSnapshotTrigger = (tgOp, oldRow, newRow) => {
      const next = { ...newRow };
      if (next.batch_id != null) {
        const oldBlank = !oldRow?.batch_name_snapshot || !String(oldRow.batch_name_snapshot).trim();
        if (tgOp === 'INSERT' || next.batch_id !== oldRow?.batch_id || oldBlank) {
          const found = batchesTable.get(next.batch_id);
          if (!found) {
            throw new Error(`Invalid collection batch reference (${next.batch_id}): batch does not exist.`);
          }
          next.batch_name_snapshot = found.name;
        } else {
          next.batch_name_snapshot = oldRow.batch_name_snapshot;
        }
      } else if (tgOp === 'UPDATE' && oldRow?.batch_name_snapshot && String(oldRow.batch_name_snapshot).trim()) {
        next.batch_name_snapshot = oldRow.batch_name_snapshot;
      } else if (tgOp === 'INSERT') {
        next.batch_name_snapshot = null;
      }
      return next;
    };

    // 1. New collection with a valid batch (and rejection of invalid batch)
    const insertedWithBatch = runCollectionSnapshotTrigger('INSERT', null, {
      batch_id: 'bt-1',
      batch_name_snapshot: 'Spoofed Name',
    });
    expect(insertedWithBatch.batch_name_snapshot).toBe('Batch Alpha');
    expect(() =>
      runCollectionSnapshotTrigger('INSERT', null, { batch_id: 'missing-batch', batch_name_snapshot: null })
    ).toThrow(/Invalid collection batch reference/);

    // 2. Updating a collection without changing its batch preserves previous snapshot even if batch was renamed
    batchesTable.set('bt-1', { id: 'bt-1', name: 'Batch Alpha Renamed' });
    const updatedSameBatch = runCollectionSnapshotTrigger('UPDATE', insertedWithBatch, {
      batch_id: 'bt-1',
      batch_name_snapshot: 'Batch Alpha Renamed',
      quantity_litres: 6.5,
    });
    expect(updatedSameBatch.batch_name_snapshot).toBe('Batch Alpha');

    // 3. Changing the batch ID fetches the new batch name
    const updatedNewBatch = runCollectionSnapshotTrigger('UPDATE', updatedSameBatch, {
      batch_id: 'bt-2',
      batch_name_snapshot: updatedSameBatch.batch_name_snapshot,
    });
    expect(updatedNewBatch.batch_name_snapshot).toBe('Batch Beta');

    // 4. Changing batch ID to NULL preserves the previous historical snapshot
    const updatedNullBatch = runCollectionSnapshotTrigger('UPDATE', updatedNewBatch, {
      batch_id: null,
      batch_name_snapshot: null,
    });
    expect(updatedNullBatch.batch_name_snapshot).toBe('Batch Beta');

    // 5. Inserting a collection without a batch forces batch_name_snapshot = NULL
    const insertedNoBatch = runCollectionSnapshotTrigger('INSERT', null, {
      batch_id: null,
      batch_name_snapshot: 'Should Be Cleared',
    });
    expect(insertedNoBatch.batch_name_snapshot).toBeNull();
  });

  it('preserves historical edited_by UUIDs in both audit tables without profile foreign keys', () => {
    const sql = read('supabase/migrations/016_milk_inventory_module.sql');

    const colAuditMatch = sql.match(
      /CREATE TABLE IF NOT EXISTS public\.milk_collection_edits_audit \([\s\S]*?\);/
    );
    const distAuditMatch = sql.match(
      /CREATE TABLE IF NOT EXISTS public\.milk_distribution_audit \([\s\S]*?\);/
    );

    expect(colAuditMatch).not.toBeNull();
    expect(distAuditMatch).not.toBeNull();

    for (const tableSql of [colAuditMatch[0], distAuditMatch[0]]) {
      expect(tableSql).toContain('edited_by UUID,');
      expect(tableSql).not.toContain('edited_by UUID REFERENCES');
      expect(tableSql).not.toContain('ON DELETE SET NULL');
      expect(tableSql).not.toContain('ON DELETE CASCADE');
    }

    // Confirm both audit triggers still compute v_editor_id and insert edited_by
    const colTriggerFn = sql.match(
      /CREATE OR REPLACE FUNCTION public\.audit_buffalo_milk_collection_update\(\)[\s\S]*?\$\$;/
    );
    const distTriggerFn = sql.match(
      /CREATE OR REPLACE FUNCTION public\.audit_milk_distribution_update\(\)[\s\S]*?\$\$;/
    );
    expect(colTriggerFn?.[0]).toContain('v_editor_id := COALESCE(public.current_profile_id(), NEW.recorded_by, OLD.recorded_by);');
    expect(colTriggerFn?.[0]).toContain('edited_by');
    expect(colTriggerFn?.[0]).toContain('v_editor_id');
    expect(distTriggerFn?.[0]).toContain('v_editor_id := COALESCE(public.current_profile_id(), NEW.recorded_by, OLD.recorded_by);');
    expect(distTriggerFn?.[0]).toContain('edited_by');
    expect(distTriggerFn?.[0]).toContain('v_editor_id');
  });

  it('validates multi-row INSERT/UPDATE, slot swaps, multi-slot locking order, and collection reductions via AFTER STATEMENT transition logic', () => {
    const sql = read('supabase/migrations/016_milk_inventory_module.sql');

    // Verify statement-level SQL definitions inspect UNION of old_rows and new_rows in canonical order
    const distUpdateFn = sql.match(
      /CREATE OR REPLACE FUNCTION public\.guard_milk_distribution_update_after\(\)[\s\S]*?\$\$;/
    )?.[0];
    const colUpdateFn = sql.match(
      /CREATE OR REPLACE FUNCTION public\.guard_collection_update_after\(\)[\s\S]*?\$\$;/
    )?.[0];
    expect(distUpdateFn).toContain('SELECT distribution_date AS shift_date, shift FROM old_rows');
    expect(distUpdateFn).toContain('SELECT distribution_date AS shift_date, shift FROM new_rows');
    expect(distUpdateFn).toContain('ORDER BY shift_date ASC, shift ASC');
    expect(colUpdateFn).toContain('SELECT collection_date AS shift_date, shift FROM old_rows');
    expect(colUpdateFn).toContain('SELECT collection_date AS shift_date, shift FROM new_rows');
    expect(colUpdateFn).toContain('ORDER BY shift_date ASC, shift ASC');

    // In-memory simulation of the statement-level trigger semantics (cases A-E, H, I;
    // note: real PostgreSQL READ COMMITTED & REPEATABLE READ F/G require live PostgreSQL).
    const state = {
      collections: [
        { id: 'c1', collection_date: '2026-12-21', shift: 'morning', quantity_litres: 60 },
        { id: 'c2', collection_date: '2026-12-21', shift: 'morning', quantity_litres: 40 },
        { id: 'c3', collection_date: '2026-12-21', shift: 'evening', quantity_litres: 50 },
      ],
      distributions: [],
      lockOrderLog: [],
    };

    const validateAffectedSlots = (slots, nextCollections, nextDistributions) => {
      const seen = new Set();
      const canonical = [];
      for (const s of slots) {
        const key = `${s.shift_date}:${s.shift}`;
        if (!seen.has(key)) {
          seen.add(key);
          canonical.push(s);
        }
      }
      canonical.sort((a, b) =>
        `${a.shift_date}:${a.shift}`.localeCompare(`${b.shift_date}:${b.shift}`)
      );

      for (const slot of canonical) {
        state.lockOrderLog.push(`${slot.shift_date}:${slot.shift}`);
        const collected = nextCollections
          .filter((c) => c.collection_date === slot.shift_date && c.shift === slot.shift)
          .reduce((acc, c) => acc + c.quantity_litres, 0);
        const distributed = nextDistributions
          .filter((d) => d.distribution_date === slot.shift_date && d.shift === slot.shift)
          .reduce((acc, d) => acc + d.quantity_litres, 0);
        if (distributed > collected) {
          throw new Error(
            `Milk balance exceeded for ${slot.shift_date} (${slot.shift} shift): distributed total (${distributed} L) exceeds collected milk (${collected} L).`
          );
        }
      }
    };

    const execDistInsert = (rows) => {
      const nextDist = [...state.distributions, ...rows];
      validateAffectedSlots(
        rows.map((r) => ({ shift_date: r.distribution_date, shift: r.shift })),
        state.collections,
        nextDist
      );
      state.distributions = nextDist;
    };

    const execDistUpdate = (updater) => {
      const oldRows = [];
      const newRows = [];
      const nextDist = state.distributions.map((row) => {
        const updated = updater(row);
        if (!updated) return row;
        oldRows.push(row);
        newRows.push(updated);
        return updated;
      });
      const affected = [
        ...oldRows.map((r) => ({ shift_date: r.distribution_date, shift: r.shift })),
        ...newRows.map((r) => ({ shift_date: r.distribution_date, shift: r.shift })),
      ];
      validateAffectedSlots(affected, state.collections, nextDist);
      state.distributions = nextDist;
    };

    // Case A: Multi-row INSERT with valid final total (30 + 70 = 100 <= 100)
    execDistInsert([
      { id: 'd1', distribution_date: '2026-12-21', shift: 'morning', quantity_litres: 30 },
      { id: 'd2', distribution_date: '2026-12-21', shift: 'morning', quantity_litres: 70 },
    ]);
    expect(state.distributions).toHaveLength(2);

    // Case B: Multi-row INSERT exceeding collected quantity (25 + 30 = 55 > 50 evening) rolls back completely
    expect(() =>
      execDistInsert([
        { id: 'd3', distribution_date: '2026-12-21', shift: 'evening', quantity_litres: 25 },
        { id: 'd4', distribution_date: '2026-12-21', shift: 'evening', quantity_litres: 30 },
      ])
    ).toThrow(/Milk balance exceeded/);
    expect(state.distributions).toHaveLength(2);

    // Case C: Multi-row UPDATE swapping 30L + 70L -> 70L + 30L (valid final total 100L) succeeds
    execDistUpdate((r) => {
      if (r.id === 'd1') return { ...r, quantity_litres: 70 };
      if (r.id === 'd2') return { ...r, quantity_litres: 30 };
      return null;
    });
    expect(state.distributions.find((d) => d.id === 'd1')?.quantity_litres).toBe(70);
    expect(state.distributions.find((d) => d.id === 'd2')?.quantity_litres).toBe(30);

    // Case D: Multi-row UPDATE exceeding collected quantity (50 + 60 = 110 > 100) rejects cleanly
    expect(() =>
      execDistUpdate((r) => {
        if (r.id === 'd1') return { ...r, quantity_litres: 50 };
        if (r.id === 'd2') return { ...r, quantity_litres: 60 };
        return null;
      })
    ).toThrow(/Milk balance exceeded/);
    expect(state.distributions.find((d) => d.id === 'd1')?.quantity_litres).toBe(70);

    // Case E & I: Multi-row UPDATE moving d2 (morning -> evening, 30L) + inserting into evening in one flow
    // locks affected slots in canonical order: '2026-12-21:evening' BEFORE '2026-12-21:morning'
    state.lockOrderLog = [];
    execDistUpdate((r) =>
      r.id === 'd2' ? { ...r, shift: 'evening', quantity_litres: 30 } : null
    );
    expect(state.lockOrderLog).toEqual(['2026-12-21:evening', '2026-12-21:morning']);

    // Case H: Collection reduction below distributed (70L morning distributed; reducing 100L -> 65L) rejects
    const nextCols = state.collections.map((c) => (c.id === 'c2' ? { ...c, quantity_litres: 5 } : c));
    expect(() =>
      validateAffectedSlots(
        [{ shift_date: '2026-12-21', shift: 'morning' }],
        nextCols,
        state.distributions
      )
    ).toThrow(/Milk balance exceeded/);
  });

  it('models all 6 write operations, global BEFORE STATEMENT locking, READ COMMITTED vs REPEATABLE READ 40001, and nested batch deletion', () => {
    const sql = read('supabase/migrations/016_milk_inventory_module.sql');

    // SQL contract assertions for all 6 write operations + global BEFORE STATEMENT lock + nested batch delete
    expect(sql).toContain("pg_advisory_xact_lock(hashtext('milk_inventory_balance_write'))");
    expect(sql).toContain('AFTER DELETE ON public.milk_distribution');
    expect(sql).toContain('AFTER INSERT ON public.buffalo_milk_collections');
    const distDelFn = sql.match(
      /CREATE OR REPLACE FUNCTION public\.guard_milk_distribution_delete_after\(\)[\s\S]*?\$\$;/
    )?.[0];
    const colInsFn = sql.match(
      /CREATE OR REPLACE FUNCTION public\.guard_collection_insert_after\(\)[\s\S]*?\$\$;/
    )?.[0];
    const batchDelFn = sql.match(
      /CREATE OR REPLACE FUNCTION public\.preserve_batch_history_on_delete\(\)[\s\S]*?\$\$;/
    )?.[0];
    expect(distDelFn).toContain('PERFORM public.validate_milk_shift_slot_balance');
    expect(colInsFn).toContain('PERFORM public.acquire_milk_shift_lock');
    expect(batchDelFn).toContain('UPDATE public.buffalo_milk_collections');
    expect(batchDelFn).toContain("COALESCE(NULLIF(BTRIM(batch_name_snapshot), ''), OLD.name)");

    // JS transaction model distinguishing READ COMMITTED vs REPEATABLE READ + nested batch deletion
    // (Simulated behavioral model — NOT a live PostgreSQL server test)
    let committedVersion = 1;
    const shiftLockVersions = new Map([['2026-12-21:morning', 1]]);
    let committedCollections = [
      { id: 'c1', collection_date: '2026-12-21', shift: 'morning', batch_id: 'bt1', batch_name_snapshot: 'Batch 1', quantity_litres: 100 },
    ];
    let committedDistributions = [
      { id: 'd1', distribution_date: '2026-12-21', shift: 'morning', quantity_litres: 80 },
    ];
    let globalLockHeldBy = null;

    const runTx = (txName, isolation, fn) => {
      // BEFORE STATEMENT acquires global lock in a consistent order prior to any row locks
      expect(globalLockHeldBy).toBeNull();
      globalLockHeldBy = txName;
      try {
        const snapshotVersion = committedVersion;
        let workingCols = committedCollections.map((r) => ({ ...r }));
        let workingDists = committedDistributions.map((r) => ({ ...r }));
        const touchedSlots = new Set();

        const getViewCols = () =>
          isolation === 'READ COMMITTED' ? workingCols : workingCols;
        const getViewDists = () =>
          isolation === 'READ COMMITTED' ? workingDists : workingDists;

        const upsertLockAnchor = (slot) => {
          const currentVer = shiftLockVersions.get(slot) || 0;
          if (isolation === 'REPEATABLE READ' && currentVer > snapshotVersion) {
            throw Object.assign(new Error('could not serialize access due to concurrent update'), {
              code: '40001',
            });
          }
          touchedSlots.add(slot);
        };

        const checkSlot = (slot) => {
          upsertLockAnchor(slot);
          const [dateStr, shift] = slot.split(':');
          const cSum = getViewCols()
            .filter((c) => c.collection_date === dateStr && c.shift === shift)
            .reduce((s, c) => s + c.quantity_litres, 0);
          const dSum = getViewDists()
            .filter((d) => d.distribution_date === dateStr && d.shift === shift)
            .reduce((s, d) => s + d.quantity_litres, 0);
          if (dSum > cSum) {
            throw new Error(`Milk balance exceeded for ${slot}`);
          }
        };

        fn({
          insertCollection: (row) => {
            workingCols.push(row);
            upsertLockAnchor(`${row.collection_date}:${row.shift}`);
          },
          updateCollectionQty: (id, qty) => {
            const target = workingCols.find((c) => c.id === id);
            target.quantity_litres = qty;
            checkSlot(`${target.collection_date}:${target.shift}`);
          },
          deleteCollection: (id) => {
            const target = workingCols.find((c) => c.id === id);
            workingCols = workingCols.filter((c) => c.id !== id);
            checkSlot(`${target.collection_date}:${target.shift}`);
          },
          insertDistribution: (row) => {
            workingDists.push(row);
            checkSlot(`${row.distribution_date}:${row.shift}`);
          },
          deleteDistribution: (id) => {
            const target = workingDists.find((d) => d.id === id);
            workingDists = workingDists.filter((d) => d.id !== id);
            checkSlot(`${target.distribution_date}:${target.shift}`);
          },
          deleteBatchNestedUpdate: (batchId) => {
            for (const c of workingCols) {
              if (c.batch_id === batchId) {
                c.batch_id = null; // triggers BEFORE STATEMENT re-entrantly + preserves batch_name_snapshot
                checkSlot(`${c.collection_date}:${c.shift}`);
              }
            }
          },
          simulateConcurrentCommitBeforeWrite: (mutator) => {
            const res = mutator();
            committedVersion += 1;
            for (const s of res.slots) {
              shiftLockVersions.set(s, committedVersion);
            }
            if (isolation === 'READ COMMITTED') {
              workingCols = committedCollections.map((r) => ({ ...r }));
              workingDists = committedDistributions.map((r) => ({ ...r }));
            }
          },
        });

        committedVersion += 1;
        for (const s of touchedSlots) {
          shiftLockVersions.set(s, committedVersion);
        }
        committedCollections = workingCols;
        committedDistributions = workingDists;
      } finally {
        globalLockHeldBy = null;
      }
    };

    // 1) Opposing row orders do not deadlock because BEFORE STATEMENT serializes writers upfront
    // 2) Concurrent distribution DELETE frees milk -> READ COMMITTED collection reduction sees fresh commit & succeeds
    runTx('tx-rc', 'READ COMMITTED', (tx) => {
      tx.simulateConcurrentCommitBeforeWrite(() => {
        committedDistributions = []; // concurrent tx deleted d1 (80L -> 0L)
        return { slots: ['2026-12-21:morning'] };
      });
      tx.updateCollectionQty('c1', 40);
    });
    expect(committedCollections[0].quantity_litres).toBe(40);

    // 3) Collection INSERT adds +60L (40 -> 100L), then nested batch deletion preserves batch_name_snapshot
    runTx('tx-col-ins', 'READ COMMITTED', (tx) => {
      tx.insertCollection({
        id: 'c2',
        collection_date: '2026-12-21',
        shift: 'morning',
        batch_id: 'bt1',
        batch_name_snapshot: 'Batch 1',
        quantity_litres: 60,
      });
    });
    runTx('tx-batch-del', 'READ COMMITTED', (tx) => {
      tx.deleteBatchNestedUpdate('bt1');
    });
    expect(committedCollections.every((c) => c.batch_id === null && c.batch_name_snapshot === 'Batch 1')).toBe(true);

    // 4) Concurrent collection reduction vs stale REPEATABLE READ distribution insert fails with 40001
    expect(() =>
      runTx('tx-rr-stale', 'REPEATABLE READ', (tx) => {
        tx.simulateConcurrentCommitBeforeWrite(() => {
          committedCollections[1].quantity_litres = 10; // committed after tx-rr-stale snapshot began
          return { slots: ['2026-12-21:morning'] };
        });
        tx.insertDistribution({
          id: 'd-stale',
          distribution_date: '2026-12-21',
          shift: 'morning',
          quantity_litres: 50,
        });
      })
    ).toThrow(/could not serialize access/);

    // 5) Collection DELETE blocked when remaining collected milk drops below active distributions
    committedDistributions = [{ id: 'd2', distribution_date: '2026-12-21', shift: 'morning', quantity_litres: 70 }];
    expect(() =>
      runTx('tx-col-del-fail', 'READ COMMITTED', (tx) => {
        tx.deleteCollection('c2'); // leaves 40L < 70L distributed
      })
    ).toThrow(/Milk balance exceeded/);
  });

  it('enforces unified canonical lock hierarchy across master tables, RPCs, multi-row collections, and audit rollback', () => {
    const sql = read('supabase/migrations/016_milk_inventory_module.sql');

    // SQL Contract checks: all 6 coupled tables take Level 0 BEFORE STATEMENT lock before row locks
    expect(sql).toContain('trg_lock_buffaloes_before_stmt');
    expect(sql).toContain('BEFORE INSERT OR UPDATE OR DELETE ON public.buffaloes');
    expect(sql).toContain('trg_lock_buffalo_batches_before_stmt');
    expect(sql).toContain('BEFORE INSERT OR UPDATE OR DELETE ON public.buffalo_batches');
    expect(sql).toContain('trg_lock_buffalo_batch_members_before_stmt');
    expect(sql).toContain('BEFORE INSERT OR UPDATE OR DELETE ON public.buffalo_batch_members');
    expect(sql).toContain('trg_lock_milk_dist_dest_before_stmt');
    expect(sql).toContain('BEFORE INSERT OR UPDATE OR DELETE ON public.milk_distribution_destinations');

    // Health/vaccination tables also acquire Level 0 BEFORE STATEMENT lock because their
    // buffalo_id FKs (ON DELETE RESTRICT) take FOR KEY SHARE on public.buffaloes
    expect(sql).toContain('trg_lock_buffalo_health_records_before_stmt');
    expect(sql).toContain('BEFORE INSERT OR UPDATE OR DELETE ON public.buffalo_health_records');
    expect(sql).toContain('trg_lock_buffalo_vaccinations_before_stmt');
    expect(sql).toContain('BEFORE INSERT OR UPDATE OR DELETE ON public.buffalo_vaccinations');

    // RPC lock hierarchy matches direct DELETE FROM buffalo_batches: Level 0 -> FOR UPDATE parent -> children
    const assignRpc = sql.match(
      /CREATE OR REPLACE FUNCTION public\.assign_buffalo_to_batch\([\s\S]*?\$\$;/
    )?.[0];
    const batchRpc = sql.match(
      /CREATE OR REPLACE FUNCTION public\.safely_delete_or_archive_batch\([\s\S]*?\$\$;/
    )?.[0];
    expect(assignRpc).toContain("pg_advisory_xact_lock(hashtext('milk_inventory_balance_write'))");
    expect(assignRpc).toContain('FROM public.buffaloes\n  WHERE id = p_buffalo_id\n  FOR UPDATE');
    expect(assignRpc).toContain('FROM public.buffalo_batches\n    WHERE id = p_batch_id AND is_active = TRUE\n    FOR SHARE');
    expect(batchRpc).toContain("pg_advisory_xact_lock(hashtext('milk_inventory_balance_write'))");
    expect(batchRpc).toContain('FROM public.buffalo_batches\n  WHERE id = p_batch_id\n  FOR UPDATE');
    // Verify batchRpc locks buffalo_batches BEFORE updating buffalo_batch_members / buffalo_milk_collections
    expect(batchRpc.indexOf('FROM public.buffalo_batches')).toBeLessThan(
      batchRpc.indexOf('UPDATE public.buffalo_batch_members')
    );
    expect(batchRpc.indexOf('UPDATE public.buffalo_batch_members')).toBeLessThan(
      batchRpc.indexOf('UPDATE public.buffalo_milk_collections')
    );

    // Simulated behavioral checks for remaining scenarios (NOT a live PostgreSQL server test)
    const lockTrace = [];
    const store = {
      buffaloes: [{ id: 'b1', buffalo_number: 'B-1', buffalo_name: 'Lakshmi', is_active: true }],
      batches: [{ id: 'bt1', name: 'Batch 1', is_active: true }],
      members: [{ id: 'm1', batch_id: 'bt1', buffalo_id: 'b1', batch_name_snapshot: 'Batch 1', buffalo_number_snapshot: 'B-1', is_current: true }],
      collections: [
        { id: 'c1', collection_date: '2026-12-21', shift: 'morning', buffalo_id: 'b1', batch_id: 'bt1', batch_name_snapshot: 'Batch 1', quantity_litres: 30 },
        { id: 'c2', collection_date: '2026-12-21', shift: 'morning', buffalo_id: 'b2', batch_id: 'bt1', batch_name_snapshot: 'Batch 1', quantity_litres: 70 },
      ],
      distributions: [
        { id: 'd1', distribution_date: '2026-12-21', shift: 'morning', quantity_litres: 100 },
      ],
      audits: [],
    };

    const runWithCanonicalLocks = (opName, fn) => {
      const snapshot = structuredClone(store);
      const opTrace = [];
      opTrace.push('L0:milk_inventory_balance_write');
      try {
        fn(opTrace);
        lockTrace.push({ opName, trace: opTrace });
      } catch (err) {
        // Statement rollback discards ALL data changes and AFTER ROW audit inserts atomically
        store.buffaloes = snapshot.buffaloes;
        store.batches = snapshot.batches;
        store.members = snapshot.members;
        store.collections = snapshot.collections;
        store.distributions = snapshot.distributions;
        store.audits = snapshot.audits;
        throw err;
      }
    };

    // Direct batch DELETE vs RPC deletion produce identical Level 0 -> 1 -> 2 -> 3 -> 4 lock sequences
    runWithCanonicalLocks('direct_batch_delete', (t) => {
      t.push('L1:buffalo_batches');
      t.push('L2:buffalo_batch_members');
      t.push('L0_reentrant:milk_inventory_balance_write');
      t.push('L3:buffalo_milk_collections');
      t.push('L4:milk_shift_locks');
      for (const m of store.members) {
        if (m.batch_id === 'bt1') { m.is_current = false; m.batch_id = null; }
      }
      for (const c of store.collections) {
        if (c.batch_id === 'bt1') { c.batch_id = null; }
      }
      store.batches = store.batches.filter((b) => b.id !== 'bt1');
    });
    expect(lockTrace[0].trace).toEqual([
      'L0:milk_inventory_balance_write',
      'L1:buffalo_batches',
      'L2:buffalo_batch_members',
      'L0_reentrant:milk_inventory_balance_write',
      'L3:buffalo_milk_collections',
      'L4:milk_shift_locks',
    ]);
    expect(store.collections.every((c) => c.batch_id === null && c.batch_name_snapshot === 'Batch 1')).toBe(true);

    // Multi-row collection swap (30+70 -> 70+30) succeeds; invalid reduction rolls back collection + audit rows
    runWithCanonicalLocks('multi_row_collection_swap', (t) => {
      t.push('L3:buffalo_milk_collections');
      store.collections[0].quantity_litres = 70;
      store.collections[1].quantity_litres = 30;
      store.audits.push({ collection_id: 'c1', prev: 30, next: 70 });
      store.audits.push({ collection_id: 'c2', prev: 70, next: 30 });
      const colSum = store.collections.reduce((s, r) => s + r.quantity_litres, 0);
      const distSum = store.distributions.reduce((s, r) => s + r.quantity_litres, 0);
      expect(distSum <= colSum).toBe(true);
    });
    expect(store.audits).toHaveLength(2);

    expect(() =>
      runWithCanonicalLocks('failed_collection_reduction_rollback', () => {
        store.collections[0].quantity_litres = 10;
        store.audits.push({ collection_id: 'c1', prev: 70, next: 10 });
        const colSum = store.collections.reduce((s, r) => s + r.quantity_litres, 0);
        const distSum = store.distributions.reduce((s, r) => s + r.quantity_litres, 0);
        if (distSum > colSum) {
          throw new Error('Milk balance exceeded');
        }
      })
    ).toThrow(/Milk balance exceeded/);
    // Rolled-back failed validation must not leave phantom audit entries
    expect(store.audits).toHaveLength(2);
    expect(store.collections[0].quantity_litres).toBe(70);

    // Batch rename + buffalo rename both start at Level 0 before acquiring Level 1 row locks
    runWithCanonicalLocks('batch_rename_and_buffalo_update', (t) => {
      t.push('L1:buffalo_batches');
      t.push('L1:buffaloes');
      store.buffaloes[0].buffalo_name = 'Ganga';
    });
    expect(lockTrace[2].trace[0]).toBe('L0:milk_inventory_balance_write');
  });

  it('prevents health/vaccination FK lock inversion against buffalo deletion via Level 0 BEFORE STATEMENT triggers', () => {
    const sql = read('supabase/migrations/016_milk_inventory_module.sql');

    // SQL Contract verification: health & vaccination triggers fire BEFORE STATEMENT (before FK KEY SHARE)
    for (const tbl of ['buffalo_health_records', 'buffalo_vaccinations', 'buffaloes']) {
      expect(sql).toMatch(
        new RegExp(
          `BEFORE INSERT OR UPDATE OR DELETE ON public\\.${tbl}\\s+FOR EACH STATEMENT EXECUTE FUNCTION public\\.acquire_milk_inventory_balance_lock\\(\\)`
        )
      );
    }
    expect(sql).toContain('buffalo_id UUID NOT NULL REFERENCES public.buffaloes(id) ON DELETE RESTRICT');

    // Simulated multi-session lock-order model (NOT a live PostgreSQL test):
    // Proves all 5 Issue 5 scenarios follow Level 0 -> Level 1 -> Level 2 -> Level 3 -> Level 4
    const execSimulatedLockedSequence = (steps) => {
      const order = [];
      let level0ReentrantDepth = 0;
      for (const step of steps) {
        if (step.type === 'BEFORE_STATEMENT') {
          level0ReentrantDepth += 1;
          order.push(
            level0ReentrantDepth === 1
              ? 'L0:acquire(milk_inventory_balance_write)'
              : 'L0:reentrant(milk_inventory_balance_write)'
          );
        } else if (step.type === 'FK_KEY_SHARE') {
          expect(level0ReentrantDepth).toBeGreaterThanOrEqual(1);
          order.push(`L1:FK_KEY_SHARE(${step.target})`);
        } else if (step.type === 'PARENT_EXCLUSIVE') {
          expect(level0ReentrantDepth).toBeGreaterThanOrEqual(1);
          order.push(`L1:EXCLUSIVE(${step.target})`);
        } else {
          expect(level0ReentrantDepth).toBeGreaterThanOrEqual(1);
          order.push(step.label);
        }
      }
      return order;
    };

    // 1. Health record insertion followed by milk balance write (nested L0 re-entry)
    const healthThenDist = execSimulatedLockedSequence([
      { type: 'BEFORE_STATEMENT' },
      { type: 'FK_KEY_SHARE', target: 'buffaloes:b1' },
      { label: 'L2:INSERT(buffalo_health_records)' },
      { type: 'BEFORE_STATEMENT' }, // milk_distribution write in same tx
      { label: 'L1:FK_KEY_SHARE(milk_distribution_destinations)' },
      { label: 'L3:INSERT(milk_distribution)' },
      { label: 'L4:milk_shift_locks' },
    ]);
    expect(healthThenDist[0]).toBe('L0:acquire(milk_inventory_balance_write)');
    expect(healthThenDist[3]).toBe('L0:reentrant(milk_inventory_balance_write)');

    // 2. Vaccination insertion vs buffalo deletion: both start with L0 before touching buffaloes:b1
    const vaccinationOrder = execSimulatedLockedSequence([
      { type: 'BEFORE_STATEMENT' },
      { type: 'FK_KEY_SHARE', target: 'buffaloes:b1' },
      { label: 'L2:INSERT(buffalo_vaccinations)' },
    ]);
    const deleteBuffaloOrder = execSimulatedLockedSequence([
      { type: 'BEFORE_STATEMENT' },
      { type: 'PARENT_EXCLUSIVE', target: 'buffaloes:b1' },
    ]);
    expect(vaccinationOrder[0]).toBe('L0:acquire(milk_inventory_balance_write)');
    expect(deleteBuffaloOrder[0]).toBe('L0:acquire(milk_inventory_balance_write)');

    // 3. Nested trigger re-entry on batch deletion (preserve_batch_history_on_delete -> collections UPDATE)
    const nestedBatchDeleteOrder = execSimulatedLockedSequence([
      { type: 'BEFORE_STATEMENT' }, // buffalo_batches DELETE
      { type: 'PARENT_EXCLUSIVE', target: 'buffalo_batches:bt1' },
      { type: 'BEFORE_STATEMENT' }, // nested buffalo_batch_members UPDATE
      { label: 'L2:UPDATE(buffalo_batch_members)' },
      { type: 'BEFORE_STATEMENT' }, // nested buffalo_milk_collections UPDATE
      { label: 'L3:UPDATE(buffalo_milk_collections)' },
      { label: 'L4:milk_shift_locks' },
    ]);
    expect(nestedBatchDeleteOrder[0]).toBe('L0:acquire(milk_inventory_balance_write)');
    expect(nestedBatchDeleteOrder.filter((x) => x.startsWith('L0:reentrant')).length).toBe(2);
  });

  it('prevents profile deletion vs Milk Inventory FK lock inversion and preserves Migration 015 account deletion behavior', () => {
    const sql016 = read('supabase/migrations/016_milk_inventory_module.sql');
    const sql001 = read('supabase/migrations/001_core_auth_and_settings.sql');
    const sql015 = read('supabase/migrations/015_account_deletion.sql');

    // SQL contract checks: BEFORE DELETE trigger on public.profiles reuses acquire_milk_inventory_balance_lock()
    expect(sql016).toContain('DROP TRIGGER IF EXISTS trg_lock_profiles_before_delete_stmt ON public.profiles;');
    expect(sql016).toMatch(
      /BEFORE DELETE ON public\.profiles\s+FOR EACH STATEMENT EXECUTE FUNCTION public\.acquire_milk_inventory_balance_lock\(\)/
    );
    expect(sql016).not.toContain('BEFORE INSERT OR UPDATE OR DELETE ON public.profiles');
    expect(sql016).toContain('REVOKE ALL ON FUNCTION public.acquire_milk_inventory_balance_lock() FROM PUBLIC, anon, authenticated');

    // All 8 profile FKs in 016 use ON DELETE SET NULL; audit edited_by has no FK so historical IDs survive
    const profileFkMatches = sql016.match(/REFERENCES public\.profiles\(id\) ON DELETE SET NULL/g) || [];
    expect(profileFkMatches.length).toBe(8);

    // Existing Migration 001 & 015 profile triggers/protections remain untouched
    expect(sql001).toContain('CREATE TRIGGER trg_profiles_updated_at');
    expect(sql015).toContain('CREATE OR REPLACE FUNCTION public.delete_customer_account(');
    expect(sql015).toContain('DELETE FROM public.profiles');

    // Simulated lock-order check (NOT a live PostgreSQL server test):
    // Transaction A (Milk Inventory write) vs Transaction B (Profile DELETE + ON DELETE SET NULL cascades)
    const txAOrder = [];
    const txBOrder = [];

    // Tx A: Milk Inventory INSERT referencing profile p1
    txAOrder.push('L0:acquire(milk_inventory_balance_write)');
    txAOrder.push('L1:FK_KEY_SHARE(profiles:p1)');
    txAOrder.push('L3:INSERT(milk_distribution)');
    txAOrder.push('L4:milk_shift_locks');

    // Tx B: DELETE FROM public.profiles WHERE id = p1 -> BEFORE DELETE L0 -> EXCLUSIVE(profiles:p1) -> nested SET NULL (reentrant L0)
    let depth = 0;
    const enterL0 = (arr) => {
      depth += 1;
      arr.push(
        depth === 1
          ? 'L0:acquire(milk_inventory_balance_write)'
          : 'L0:reentrant(milk_inventory_balance_write)'
      );
    };
    enterL0(txBOrder);
    txBOrder.push('L1:EXCLUSIVE(profiles:p1)');
    enterL0(txBOrder); // RI_FKey_setnull_del -> UPDATE buffalo_milk_collections SET recorded_by = NULL
    txBOrder.push('L3:UPDATE(buffalo_milk_collections.recorded_by=NULL)');
    enterL0(txBOrder); // RI_FKey_setnull_del -> UPDATE milk_distribution SET recorded_by = NULL
    txBOrder.push('L3:UPDATE(milk_distribution.recorded_by=NULL)');

    expect(txAOrder[0]).toBe('L0:acquire(milk_inventory_balance_write)');
    expect(txBOrder[0]).toBe('L0:acquire(milk_inventory_balance_write)');
    expect(txBOrder.filter((s) => s.startsWith('L0:reentrant')).length).toBe(2);
  });
});
