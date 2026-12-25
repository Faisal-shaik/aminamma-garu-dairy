import { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, ClipboardCheck, Edit3 } from 'lucide-react';
import { formatCurrency, formatDate, formatDbError } from '../../../utils/formatters';
import { addDaysIST, getMonthStartIST, getTodayIST, getWeekStartIST } from '../../../utils/istDate';
import {
  DISPLAY_STOCK_QTY,
  ROUND_MONEY,
  computeStockItemMetrics,
  convertToBaseQuantity,
  resolveUnitConversionFactor,
  validateStockDeduction,
} from '../../../utils/stockInventoryHelpers';
import { recordStockUsage } from '../../../services/stockInventoryService';

const PAGE_SIZE = 10;

export function StockUsageTab({
  items,
  conversions,
  purchases,
  usages,
  adjustments,
  profileId,
  profileName,
  onRefresh,
  toast,
  t,
}) {
  const todayStr = getTodayIST();
  const weekStart = getWeekStartIST();
  const monthStart = getMonthStartIST();

  const activeItems = useMemo(() => (items || []).filter((i) => i.is_active !== false), [items]);
  const itemMap = useMemo(() => new Map((items || []).map((i) => [i.id, i])), [items]);

  const [form, setForm] = useState({
    stock_item_id: activeItems[0]?.id || '',
    usage_date: todayStr,
    quantity_entered: '',
    unit_entered: activeItems[0]?.base_unit || 'kg',
    purpose: '',
    used_where: '',
    recorded_by_name: profileName || 'Admin',
    notes: '',
  });
  const [submitting, setSubmitting] = useState(false);

  // Audited edit state
  const [editingRow, setEditingRow] = useState(null);
  const [editForm, setEditForm] = useState({
    quantity_entered: '',
    unit_entered: '',
    usage_date: todayStr,
    purpose: '',
    used_where: '',
    notes: '',
    last_edit_reason: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // Filters & pagination
  const [startDate, setStartDate] = useState(addDaysIST(todayStr, -29));
  const [endDate, setEndDate] = useState(todayStr);
  const [itemFilter, setItemFilter] = useState('all');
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

  // Daily, Weekly & Monthly consumption summary
  const consumptionPeriods = useMemo(() => {
    let dailyCost = 0;
    let weeklyCost = 0;
    let monthlyCost = 0;
    let dailyEntries = 0;
    let weeklyEntries = 0;
    let monthlyEntries = 0;

    for (const u of usages || []) {
      const it = itemMap.get(u.stock_item_id);
      const m = it ? computeStockItemMetrics(it, purchases, usages, adjustments) : null;
      const cost = ROUND_MONEY(Number(u.quantity_base || 0) * (m?.weightedAvgRate || 0));
      if (u.usage_date === todayStr) {
        dailyCost += cost;
        dailyEntries += 1;
      }
      if (u.usage_date >= weekStart && u.usage_date <= todayStr) {
        weeklyCost += cost;
        weeklyEntries += 1;
      }
      if (u.usage_date >= monthStart && u.usage_date <= todayStr) {
        monthlyCost += cost;
        monthlyEntries += 1;
      }
    }
    return {
      dailyCost: ROUND_MONEY(dailyCost),
      weeklyCost: ROUND_MONEY(weeklyCost),
      monthlyCost: ROUND_MONEY(monthlyCost),
      dailyEntries,
      weeklyEntries,
      monthlyEntries,
    };
  }, [usages, itemMap, purchases, adjustments, todayStr, weekStart, monthStart]);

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
    if (!form.purpose.trim() || !form.used_where.trim()) {
      toast.error(t?.('stockModule.usage.errors.purposeRequired') || 'Purpose and Where Used are required.');
      return;
    }

    const negGuard = validateStockDeduction({
      currentAvailable: selectedMetrics?.availableQty ?? 0,
      deductionBaseQty: qtyConv.quantityBase,
      allowNegativeOverride: false,
      transactionType: 'usage',
    });
    if (!negGuard.valid) {
      toast.error(negGuard.reason);
      return;
    }

    setSubmitting(true);
    try {
      await recordStockUsage(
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
      toast.success(t?.('stockModule.usage.errors.recordedToast') || 'Daily stock usage recorded.');
      setForm((f) => ({ ...f, quantity_entered: '', purpose: '', notes: '' }));
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.usage.errors.saveFailed') || 'Could not record stock usage.'));
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (u) => {
    setEditingRow(u);
    setEditForm({
      quantity_entered: String(u.quantity_entered),
      unit_entered: u.unit_entered,
      usage_date: u.usage_date,
      purpose: u.purpose,
      used_where: u.used_where,
      notes: u.notes || '',
      last_edit_reason: '',
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editingRow || savingEdit) return;
    if (!editForm.last_edit_reason.trim()) {
      toast.error(
        t?.('stockModule.usage.errors.editReasonRequired') ||
          'Audit reason is required to modify an existing usage entry.'
      );
      return;
    }
    const item = itemMap.get(editingRow.stock_item_id);
    const conv = resolveUnitConversionFactor(item, editForm.unit_entered, conversions);
    if (!conv.valid) {
      toast.error(conv.reason);
      return;
    }
    const q = convertToBaseQuantity(editForm.quantity_entered, conv.factor);
    if (!q.valid) {
      toast.error(q.reason);
      return;
    }
    const metrics = computeStockItemMetrics(item, purchases, usages, adjustments);
    const effectiveAvail = Number(metrics.availableQty) + Number(editingRow.quantity_base || 0);
    const guard = validateStockDeduction({
      currentAvailable: effectiveAvail,
      deductionBaseQty: q.quantityBase,
      allowNegativeOverride: false,
      transactionType: 'usage',
    });
    if (!guard.valid) {
      toast.error(guard.reason);
      return;
    }

    setSavingEdit(true);
    try {
      await recordStockUsage(
        {
          id: editingRow.id,
          stock_item_id: editingRow.stock_item_id,
          stock_item_name_snapshot: editingRow.stock_item_name_snapshot,
          usage_date: editForm.usage_date,
          quantity_entered: q.quantityEntered,
          unit_entered: conv.enteredUnit,
          conversion_factor_used: conv.factor,
          quantity_base: q.quantityBase,
          base_unit_snapshot: item.base_unit,
          purpose: editForm.purpose,
          used_where: editForm.used_where,
          recorded_by_name: editingRow.recorded_by_name || profileName || 'Admin',
          notes: editForm.notes,
          last_edit_reason: editForm.last_edit_reason,
        },
        profileId
      );
      toast.success(
        t?.('stockModule.usage.errors.editUpdatedToast') || 'Usage updated and logged in audit trail.'
      );
      setEditingRow(null);
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.usage.errors.editSaveFailed') || 'Could not update usage entry.'));
    } finally {
      setSavingEdit(false);
    }
  };

  const filteredUsages = useMemo(() => {
    return (usages || []).filter((u) => {
      if (startDate && u.usage_date < startDate) return false;
      if (endDate && u.usage_date > endDate) return false;
      if (itemFilter !== 'all' && u.stock_item_id !== itemFilter) return false;
      return true;
    });
  }, [usages, startDate, endDate, itemFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredUsages.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedUsages = filteredUsages.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="space-y-6">
      {/* Daily, Weekly & Monthly Consumption Cards */}
      <div className="grid sm:grid-cols-3 gap-4">
        <div className="rounded-3xl bg-[#F8F5EC] border border-[#173D32]/12 p-4">
          <p className="text-xs font-bold text-[#4A554E] flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 text-[#173D32]" /> {t?.('stockModule.usage.todayConsumption') || "Today's Consumption"}
          </p>
          <p className="font-display text-xl font-bold text-[#102B24] mt-1">
            {formatCurrency(consumptionPeriods.dailyCost)}
          </p>
          <p className="text-[11px] text-[#4A554E]">
            {consumptionPeriods.dailyEntries} {t?.('stockModule.common.entriesSuffix') || 'entry(ies)'}
          </p>
        </div>

        <div className="rounded-3xl bg-[#DCE7D9]/60 border border-[#173D32]/12 p-4">
          <p className="text-xs font-bold text-[#173D32]">
            {t?.('stockModule.usage.weeklyConsumption') || "This Week's Consumption"}
          </p>
          <p className="font-display text-xl font-bold text-[#102B24] mt-1">
            {formatCurrency(consumptionPeriods.weeklyCost)}
          </p>
          <p className="text-[11px] text-[#4A554E]">
            {consumptionPeriods.weeklyEntries} {t?.('stockModule.common.entriesSuffix') || 'entry(ies)'}
          </p>
        </div>

        <div className="rounded-3xl bg-[#102B24] text-white p-4">
          <p className="text-xs font-bold text-[#DCE7D9]">
            {t?.('stockModule.usage.monthlyConsumption') || "This Month's Consumption"}
          </p>
          <p className="font-display text-xl font-bold text-[#E8B890] mt-1">
            {formatCurrency(consumptionPeriods.monthlyCost)}
          </p>
          <p className="text-[11px] text-[#DCE7D9]">
            {consumptionPeriods.monthlyEntries} {t?.('stockModule.common.entriesSuffix') || 'entry(ies)'}
          </p>
        </div>
      </div>

      {/* Record Daily Usage Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
              <ClipboardCheck className="h-5 w-5 text-[#173D32]" />
              {t?.('stockModule.usage.title') || 'Record Daily Stock Usage'}
            </h2>
            <p className="text-xs text-[#4A554E]">
              {t?.('stockModule.usage.subtitle') || 'Supports multiple consumption entries per day. Negative stock is blocked automatically.'}
            </p>
          </div>
          {selectedItem && selectedMetrics && (
            <span className="rounded-full bg-[#F8F5EC] px-3 py-1.5 text-xs font-bold text-[#173D32]">
              {t?.('stockModule.usage.availablePrefix') || 'Available:'} {DISPLAY_STOCK_QTY(selectedMetrics.availableQty)} {selectedItem.base_unit}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.usage.fields.stockItem') || 'Stock Item *'}
            </label>
            <select
              required
              value={form.stock_item_id}
              onChange={(e) => handleSelectItem(e.target.value)}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
            >
              <option value="">{t?.('stockModule.usage.selectItem') || 'Select item...'}</option>
              {activeItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} ({it.stock_code}) [{it.base_unit}]
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.usage.fields.usageDate') || 'Usage Date *'}
            </label>
            <input
              type="date"
              required
              value={form.usage_date}
              onChange={(e) => setForm((f) => ({ ...f, usage_date: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.usage.fields.quantityUsed') || 'Quantity Used *'}
            </label>
            <input
              type="number"
              step="0.0001"
              min="0.0001"
              required
              value={form.quantity_entered}
              onChange={(e) => setForm((f) => ({ ...f, quantity_entered: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.usage.fields.unit') || 'Unit *'}
            </label>
            <select
              value={effectiveUnit}
              onChange={(e) => setForm((f) => ({ ...f, unit_entered: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
            >
              {unitChoices.map((u) => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.usage.fields.purpose') || 'Purpose / Reason *'}
            </label>
            <input
              required
              value={form.purpose}
              onChange={(e) => setForm((f) => ({ ...f, purpose: e.target.value }))}
              placeholder={t?.('stockModule.usage.fields.purposePlaceholder') || 'e.g. Morning buffalo feeding / Cleaning cans'}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.usage.fields.usedWhere') || 'Where It Was Used *'}
            </label>
            <input
              required
              value={form.used_where}
              onChange={(e) => setForm((f) => ({ ...f, used_where: e.target.value }))}
              placeholder={t?.('stockModule.usage.fields.usedWherePlaceholder') || 'e.g. Batch A Shed / Parlour Room'}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.usage.fields.recordedBy') || 'Recorded By'}
            </label>
            <input
              value={form.recorded_by_name}
              onChange={(e) => setForm((f) => ({ ...f, recorded_by_name: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.usage.fields.notes') || 'Notes'}
            </label>
            <input
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting || !selectedItem}
            className="rounded-xl bg-[#173D32] px-5 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
          >
            {submitting
              ? t?.('stockModule.usage.recordingBtn') || 'Recording...'
              : t?.('stockModule.usage.saveBtn') || 'Record Usage Entry'}
          </button>
        </div>
      </form>

      {/* Audited Edit Panel */}
      {editingRow && (
        <form
          onSubmit={handleSaveEdit}
          className="rounded-3xl bg-[#F5E7DC] border border-[#B8754B]/50 p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-[#102B24]">
              {t?.('stockModule.usage.editTitlePrefix') || 'Audited Correction:'} {editingRow.stock_item_name_snapshot}
            </h3>
            <button
              type="button"
              onClick={() => setEditingRow(null)}
              className="text-xs font-bold text-[#4A554E] hover:underline cursor-pointer"
            >
              {t?.('stockModule.common.cancel') || 'Cancel'}
            </button>
          </div>
          <div className="grid sm:grid-cols-3 gap-3 text-xs">
            <input
              type="date"
              required
              value={editForm.usage_date}
              onChange={(e) => setEditForm((f) => ({ ...f, usage_date: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2"
            />
            <input
              type="number"
              step="0.0001"
              min="0.0001"
              required
              value={editForm.quantity_entered}
              onChange={(e) => setEditForm((f) => ({ ...f, quantity_entered: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2"
            />
            <input
              required
              value={editForm.purpose}
              onChange={(e) => setEditForm((f) => ({ ...f, purpose: e.target.value }))}
              placeholder={t?.('stockModule.usage.editPurposePlaceholder') || 'Purpose *'}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2"
            />
            <input
              required
              value={editForm.used_where}
              onChange={(e) => setEditForm((f) => ({ ...f, used_where: e.target.value }))}
              placeholder={t?.('stockModule.usage.editWherePlaceholder') || 'Where used *'}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2"
            />
            <input
              required
              value={editForm.last_edit_reason}
              onChange={(e) => setEditForm((f) => ({ ...f, last_edit_reason: e.target.value }))}
              placeholder={t?.('stockModule.usage.editReasonPlaceholder') || 'Audit reason for edit *'}
              className="sm:col-span-2 rounded-xl border border-[#B8754B] bg-white px-3 py-2"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingEdit}
              className="rounded-xl bg-[#102B24] px-4 py-2 text-xs font-bold text-white cursor-pointer"
            >
              {savingEdit
                ? t?.('stockModule.usage.savingEditBtn') || 'Saving Audit...'
                : t?.('stockModule.usage.saveEditBtn') || 'Save Correction with Audit Trail'}
            </button>
          </div>
        </form>
      )}

      {/* Daily Usage Log Table */}
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-lg font-bold text-[#102B24]">
            {t?.('stockModule.usage.historyTitle') || 'Daily Usage History'}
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
              value={itemFilter}
              onChange={(e) => {
                setItemFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-gray-200 bg-white px-2.5 py-1.5"
            >
              <option value="all">{t?.('stockModule.usage.allItems') || 'All Items'}</option>
              {(items || []).map((i) => (
                <option key={i.id} value={i.id}>{i.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-2 pr-3">{t?.('stockModule.usage.cols.date') || 'Date'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.usage.cols.item') || 'Item'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.usage.cols.quantity') || 'Quantity'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.usage.cols.purpose') || 'Purpose'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.usage.cols.whereUsed') || 'Where Used'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.usage.cols.recordedBy') || 'Recorded By'}</th>
                <th className="py-2 text-right">{t?.('stockModule.usage.cols.edit') || 'Edit'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {pagedUsages.map((u) => (
                <tr key={u.id} className="hover:bg-[#F8F5EC]/60">
                  <td className="py-2.5 pr-3">{formatDate(u.usage_date)}</td>
                  <td className="py-2.5 pr-3 font-bold text-[#102B24]">{u.stock_item_name_snapshot}</td>
                  <td className="py-2.5 pr-3 font-semibold">
                    {DISPLAY_STOCK_QTY(u.quantity_base)} {u.base_unit_snapshot}
                    {Number(u.conversion_factor_used) !== 1 && (
                      <span className="block text-[11px] text-[#4A554E]">
                        ({DISPLAY_STOCK_QTY(u.quantity_entered)} {u.unit_entered})
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    {u.purpose}
                    {u.last_edit_reason && (
                      <span className="block text-[10px] text-[#B8754B]">
                        {t?.('stockModule.usage.editedPrefix') || 'Edited:'} {u.last_edit_reason}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">{u.used_where}</td>
                  <td className="py-2.5 pr-3">{u.recorded_by_name || t?.('stockModule.common.admin') || 'Admin'}</td>
                  <td className="py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => openEditModal(u)}
                      className="inline-flex items-center gap-1 text-[#173D32] font-bold hover:underline cursor-pointer"
                    >
                      <Edit3 className="h-3 w-3" /> {t?.('stockModule.common.edit') || 'Edit'}
                    </button>
                  </td>
                </tr>
              ))}
              {pagedUsages.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#4A554E]">
                    {t?.('stockModule.usage.empty') || 'No usage records found in this date range.'}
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
    </div>
  );
}
