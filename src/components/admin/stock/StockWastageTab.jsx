import { useMemo, useState } from 'react';
import {
  AlertOctagon,
  ChevronLeft,
  ChevronRight,
  History,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { formatDate, formatDateTime, formatDbError } from '../../../utils/formatters';
import { addDaysIST, getTodayIST } from '../../../utils/istDate';
import {
  DISPLAY_STOCK_QTY,
  STOCK_MOVEMENT_TYPES,
  computeStockItemMetrics,
  convertToBaseQuantity,
  resolveUnitConversionFactor,
  validateStockDeduction,
} from '../../../utils/stockInventoryHelpers';
import { recordStockWastageOrAdjustment } from '../../../services/stockInventoryService';

const PAGE_SIZE = 10;

export function StockWastageTab({
  items,
  conversions,
  purchases,
  usages,
  adjustments,
  audits,
  profileId,
  profileName,
  onRefresh,
  toast,
  t,
}) {
  const todayStr = getTodayIST();
  const activeItems = useMemo(() => (items || []).filter((i) => i.is_active !== false), [items]);
  const itemMap = useMemo(() => new Map((items || []).map((i) => [i.id, i])), [items]);

  const [form, setForm] = useState({
    stock_item_id: activeItems[0]?.id || '',
    transaction_date: todayStr,
    transaction_type: 'damaged',
    quantity_entered: '',
    unit_entered: activeItems[0]?.base_unit || 'kg',
    reason: '',
    allow_negative_override: false,
    recorded_by_name: profileName || 'Admin',
    notes: '',
  });
  const [submitting, setSubmitting] = useState(false);

  const [startDate, setStartDate] = useState(addDaysIST(todayStr, -29));
  const [endDate, setEndDate] = useState(todayStr);
  const [typeFilter, setTypeFilter] = useState('all');
  const [page, setPage] = useState(1);

  const selectedItem = itemMap.get(form.stock_item_id) || activeItems[0] || null;
  const selectedMetrics = useMemo(
    () =>
      selectedItem
        ? computeStockItemMetrics(selectedItem, purchases, usages, adjustments)
        : null,
    [selectedItem, purchases, usages, adjustments]
  );

  const unitChoices = useMemo(() => {
    if (!selectedItem) return ['kg'];
    const set = new Set([selectedItem.base_unit]);
    for (const c of conversions || []) {
      if (c.stock_item_id === selectedItem.id && c.is_active !== false) set.add(c.from_unit);
    }
    return Array.from(set);
  }, [selectedItem, conversions]);

  const effectiveUnit = useMemo(() => {
    if (!selectedItem) return form.unit_entered || 'kg';
    const match = unitChoices.find(
      (u) => u.toLowerCase() === String(form.unit_entered || '').toLowerCase()
    );
    return match || selectedItem.base_unit;
  }, [selectedItem, unitChoices, form.unit_entered]);

  const convCheck = useMemo(() => {
    if (!selectedItem) return { valid: false, factor: 1, reason: '' };
    return resolveUnitConversionFactor(selectedItem, effectiveUnit, conversions);
  }, [selectedItem, effectiveUnit, conversions]);

  const qtyConv = useMemo(
    () => (convCheck.valid ? convertToBaseQuantity(form.quantity_entered, convCheck.factor) : { valid: false }),
    [form.quantity_entered, convCheck]
  );

  const selectedMovementMeta = STOCK_MOVEMENT_TYPES.find((t) => t.value === form.transaction_type);

  const handleSelectItem = (id) => {
    const it = itemMap.get(id);
    setForm((f) => ({
      ...f,
      stock_item_id: id,
      unit_entered: it?.base_unit || f.unit_entered,
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !selectedItem) return;
    if (!convCheck.valid) {
      toast.error(convCheck.reason);
      return;
    }
    if (!qtyConv.valid) {
      toast.error(qtyConv.reason);
      return;
    }
    if (!form.reason.trim()) {
      toast.error(
        t?.('stockModule.wastage.errors.reasonRequired') ||
          'Reason is mandatory for wastage, returns, and stock adjustments.'
      );
      return;
    }

    if ((selectedMovementMeta?.sign || -1) < 0) {
      const guard = validateStockDeduction({
        currentAvailable: selectedMetrics?.availableQty ?? 0,
        deductionBaseQty: qtyConv.quantityBase,
        allowNegativeOverride: form.allow_negative_override,
        transactionType: form.transaction_type,
      });
      if (!guard.valid) {
        toast.error(guard.reason);
        return;
      }
    }

    setSubmitting(true);
    try {
      await recordStockWastageOrAdjustment(
        {
          ...form,
          stock_item_id: selectedItem.id,
          stock_item_name_snapshot: selectedItem.name,
          unit_entered: convCheck.enteredUnit,
          conversion_factor_used: convCheck.factor,
          quantity_entered: qtyConv.quantityEntered,
          quantity_base: qtyConv.quantityBase,
          base_unit_snapshot: selectedItem.base_unit,
        },
        profileId
      );
      toast.success(
        t?.('stockModule.wastage.errors.recordedToast') || 'Stock adjustment / wastage entry recorded.'
      );
      setForm((f) => ({
        ...f,
        quantity_entered: '',
        reason: '',
        allow_negative_override: false,
        notes: '',
      }));
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.wastage.errors.saveFailed') || 'Could not record transaction.'));
    } finally {
      setSubmitting(false);
    }
  };

  // Never delete history to correct an error — post opposite reversal adjustment instead
  const handleReverseEntry = async (entry) => {
    const meta = STOCK_MOVEMENT_TYPES.find((mv) => mv.value === entry.transaction_type);
    const reverseType = (meta?.sign || -1) < 0 ? 'positive_adjustment' : 'negative_adjustment';
    const item = itemMap.get(entry.stock_item_id);
    if (!item) return;

    if (reverseType === 'negative_adjustment') {
      const m = computeStockItemMetrics(item, purchases, usages, adjustments);
      if (m.availableQty - Number(entry.quantity_base) < 0) {
        toast.error(
          `${t?.('stockModule.wastage.errors.cannotReversePrefix') || 'Cannot reverse positive entry cleanly: only'} ${DISPLAY_STOCK_QTY(m.availableQty)} ${item.base_unit} ${t?.('stockModule.wastage.errors.cannotReverseSuffix') || 'available.'}`
        );
        return;
      }
    }

    const revTypeLabel = t?.(`stockModule.movementTypes.${reverseType}`) || reverseType.replace(/_/g, ' ');
    const reason = window.prompt(
      `${t?.('stockModule.wastage.errors.reversePromptPrefix') || 'Record a non-destructive REVERSAL'} (${revTypeLabel}) ${t?.('stockModule.wastage.errors.reversePromptFor') || 'for'} ${entry.stock_item_name_snapshot} (${DISPLAY_STOCK_QTY(entry.quantity_base)} ${entry.base_unit_snapshot})? ${t?.('stockModule.wastage.errors.reversePromptSuffix') || 'Enter reason:'}`,
      t?.('stockModule.wastage.errors.reverseDefaultReason') || 'Reversal of previous adjustment'
    );
    if (!reason || !reason.trim()) return;

    try {
      await recordStockWastageOrAdjustment(
        {
          stock_item_id: entry.stock_item_id,
          stock_item_name_snapshot: entry.stock_item_name_snapshot,
          transaction_date: todayStr,
          transaction_type: reverseType,
          quantity_entered: entry.quantity_entered,
          unit_entered: entry.unit_entered,
          conversion_factor_used: entry.conversion_factor_used,
          quantity_base: entry.quantity_base,
          base_unit_snapshot: entry.base_unit_snapshot,
          reason: `${t?.('stockModule.wastage.errors.reversalPrefix') || 'Reversal'} (${t?.(`stockModule.movementTypes.${entry.transaction_type}`) || entry.transaction_type}): ${reason.trim()}`,
          related_transaction_id: entry.id,
          recorded_by_name: profileName || 'Admin',
        },
        profileId
      );
      toast.success(
        t?.('stockModule.wastage.errors.reversalRecorded') ||
          'Reversal entry recorded; original transaction history preserved.'
      );
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.wastage.errors.reversalFailed') || 'Could not record reversal entry.'));
    }
  };

  const filteredAdjustments = useMemo(() => {
    return (adjustments || []).filter((a) => {
      if (startDate && a.transaction_date < startDate) return false;
      if (endDate && a.transaction_date > endDate) return false;
      if (typeFilter !== 'all' && a.transaction_type !== typeFilter) return false;
      return true;
    });
  }, [adjustments, startDate, endDate, typeFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredAdjustments.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedAdjustments = filteredAdjustments.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="space-y-6">
      {/* Workflow Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
              <AlertOctagon className="h-5 w-5 text-[#B8754B]" />
              {t?.('stockModule.wastage.title') || 'Record Wastage, Spoilage, Returns & Corrections'}
            </h2>
            <p className="text-xs text-[#4A554E]">
              {t?.('stockModule.wastage.subtitle') ||
                'Every movement requires date, quantity, reason, and performer. Historical entries are immutable and corrected via reversals.'}
            </p>
          </div>
          {selectedItem && selectedMetrics && (
            <span className="rounded-full bg-[#F8F5EC] px-3 py-1.5 text-xs font-bold text-[#173D32]">
              {t?.('stockModule.wastage.currentStockPrefix') || 'Current Stock:'} {DISPLAY_STOCK_QTY(selectedMetrics.availableQty)} {selectedItem.base_unit}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.wastage.fields.workflowType') || 'Workflow Type *'}
            </label>
            <select
              value={form.transaction_type}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  transaction_type: e.target.value,
                  allow_negative_override: false,
                }))
              }
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
            >
              {STOCK_MOVEMENT_TYPES.map((mt) => (
                <option key={mt.value} value={mt.value}>
                  {t?.(`stockModule.movementTypes.${mt.value}`) || mt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.wastage.fields.stockItem') || 'Stock Item *'}
            </label>
            <select
              required
              value={form.stock_item_id}
              onChange={(e) => handleSelectItem(e.target.value)}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
            >
              <option value="">{t?.('stockModule.wastage.selectItem') || 'Select item...'}</option>
              {activeItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} ({it.stock_code}) [{it.base_unit}]
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.wastage.fields.transactionDate') || 'Transaction Date *'}
            </label>
            <input
              type="date"
              required
              value={form.transaction_date}
              onChange={(e) => setForm((f) => ({ ...f, transaction_date: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.wastage.fields.quantityUnit') || 'Quantity & Unit *'}
            </label>
            <div className="flex gap-1.5">
              <input
                type="number"
                step="0.0001"
                min="0.0001"
                required
                value={form.quantity_entered}
                onChange={(e) => setForm((f) => ({ ...f, quantity_entered: e.target.value }))}
                className="flex-1 rounded-xl border border-gray-200 px-3 py-2"
              />
              <select
                value={effectiveUnit}
                onChange={(e) => setForm((f) => ({ ...f, unit_entered: e.target.value }))}
                className="w-24 rounded-xl border border-gray-200 bg-white px-2 py-2"
              >
                {unitChoices.map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.wastage.fields.reason') || 'Reason *'}
            </label>
            <input
              required
              value={form.reason}
              onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
              placeholder={
                t?.('stockModule.wastage.fields.reasonPlaceholder') ||
                'Explain damaged, expired, physical count variance, or supplier return...'
              }
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.wastage.fields.performedBy') || 'Performed By'}
            </label>
            <input
              value={form.recorded_by_name}
              onChange={(e) => setForm((f) => ({ ...f, recorded_by_name: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.wastage.fields.notes') || 'Notes'}
            </label>
            <input
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>
        </div>

        {form.transaction_type === 'negative_adjustment' && (
          <label className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 cursor-pointer">
            <input
              type="checkbox"
              checked={form.allow_negative_override}
              onChange={(e) => setForm((f) => ({ ...f, allow_negative_override: e.target.checked }))}
              className="mt-0.5"
            />
            <span>
              <strong className="flex items-center gap-1">
                <ShieldAlert className="h-3.5 w-3.5" />{' '}
                {t?.('stockModule.wastage.overrideTitle') || 'Authorize Negative Stock Correction (Explicit Override)'}
              </strong>
              {t?.('stockModule.wastage.overrideDesc') ||
                'Only enable during physical audit reconciliation if remaining balance intentionally drops below 0.'}
            </span>
          </label>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting || !selectedItem}
            className="rounded-xl bg-[#173D32] px-5 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
          >
            {submitting ? t?.('stockModule.common.saving') || 'Saving...' : t?.('stockModule.wastage.recordBtn') || 'Record Entry'}
          </button>
        </div>
      </form>

      {/* Immutable Adjustment History */}
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-lg font-bold text-[#102B24]">
            {t?.('stockModule.wastage.historyTitle') || 'Wastage & Adjustments Ledger'}
          </h3>
          <div className="flex flex-wrap gap-2 text-xs">
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-gray-200 px-2.5 py-1.5"
            />
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-gray-200 px-2.5 py-1.5"
            />
            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-gray-200 bg-white px-2.5 py-1.5"
            >
              <option value="all">{t?.('stockModule.wastage.allWorkflows') || 'All Workflows'}</option>
              {STOCK_MOVEMENT_TYPES.map((mt) => (
                <option key={mt.value} value={mt.value}>
                  {t?.(`stockModule.movementTypes.${mt.value}`) || mt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-2 pr-3">{t?.('stockModule.wastage.cols.date') || 'Date'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.wastage.cols.item') || 'Item'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.wastage.cols.workflow') || 'Workflow'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.wastage.cols.quantity') || 'Quantity'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.wastage.cols.reason') || 'Reason'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.wastage.cols.by') || 'By'}</th>
                <th className="py-2 text-right">{t?.('stockModule.wastage.cols.reversal') || 'Reversal'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {pagedAdjustments.map((a) => {
                const meta = STOCK_MOVEMENT_TYPES.find((mv) => mv.value === a.transaction_type);
                const isPos = (meta?.sign || -1) > 0;
                return (
                  <tr key={a.id} className="hover:bg-[#F8F5EC]/60">
                    <td className="py-2.5 pr-3">{formatDate(a.transaction_date)}</td>
                    <td className="py-2.5 pr-3 font-bold text-[#102B24]">{a.stock_item_name_snapshot}</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          isPos ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {t?.(`stockModule.movementTypes.${a.transaction_type}`) || a.transaction_type.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className={`py-2.5 pr-3 font-bold ${isPos ? 'text-emerald-700' : 'text-red-700'}`}>
                      {isPos ? '+' : '-'}
                      {DISPLAY_STOCK_QTY(a.quantity_base)} {a.base_unit_snapshot}
                    </td>
                    <td className="py-2.5 pr-3">{a.reason}</td>
                    <td className="py-2.5 pr-3">{a.recorded_by_name || t?.('stockModule.common.admin') || 'Admin'}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleReverseEntry(a)}
                        className="inline-flex items-center gap-1 text-[#B8754B] font-bold hover:underline cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" /> {t?.('stockModule.wastage.reverse') || 'Reverse'}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {pagedAdjustments.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#4A554E]">
                    {t?.('stockModule.wastage.empty') || 'No wastage or adjustment records found.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between text-xs text-[#4A554E]">
            <span>{t?.('stockModule.common.page') || 'Page'} {safePage} {t?.('stockModule.common.of') || 'of'} {totalPages}</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-gray-200 px-2.5 py-1 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded-lg border border-gray-200 px-2.5 py-1 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Immutable Audit Trail Preview */}
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-3 shadow-xs">
        <h3 className="font-display text-base font-bold text-[#102B24] flex items-center gap-2">
          <History className="h-4 w-4 text-[#173D32]" />
          {t?.('stockModule.wastage.auditTitle') || 'Recent Stock Transaction Audit Trail'}
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-2 pr-3">{t?.('stockModule.wastage.auditCols.timestamp') || 'Timestamp'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.wastage.auditCols.action') || 'Action'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.wastage.auditCols.table') || 'Table'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.wastage.auditCols.reasonNote') || 'Reason / Note'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {(audits || []).slice(0, 15).map((aud) => (
                <tr key={aud.id}>
                  <td className="py-2 pr-3">{formatDateTime(aud.edited_at)}</td>
                  <td className="py-2 pr-3 font-bold uppercase text-[11px]">{aud.action_type}</td>
                  <td className="py-2 pr-3 font-mono text-[11px]">{aud.table_name}</td>
                  <td className="py-2 pr-3">{aud.reason || '—'}</td>
                </tr>
              ))}
              {(!audits || audits.length === 0) && (
                <tr>
                  <td colSpan={4} className="py-4 text-center text-[#4A554E]">
                    {t?.('stockModule.wastage.auditEmpty') || 'No audit log entries yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
