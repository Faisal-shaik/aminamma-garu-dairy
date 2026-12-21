import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Edit2, History, Layers, PlusCircle } from 'lucide-react';
import { getISTClock, getTodayIST } from '../../../utils/istDate';
import { formatDate, formatDateTime, formatDbError } from '../../../utils/formatters';
import {
  DISPLAY_LITRES,
  findExistingCollectionRecord,
  validateCollectionQuantity,
} from '../../../utils/milkInventoryHelpers';
import {
  getMilkCollectionEditAudits,
  saveBuffaloMilkCollection,
  saveBulkBuffaloMilkCollections,
} from '../../../services/milkInventoryService';

function getCurrentTimeHHMM() {
  const clk = getISTClock();
  return `${String(clk.hour).padStart(2, '0')}:${String(clk.minute).padStart(2, '0')}`;
}

export function MilkEntryTab({
  buffaloes,
  batches,
  batchMembers,
  collections,
  profileId,
  toast,
  prefill,
  onClearPrefill,
  onRefresh,
}) {
  const todayStr = getTodayIST();
  const [entryMode, setEntryMode] = useState('individual');
  const [saving, setSaving] = useState(false);

  // Individual form state
  const [indForm, setIndForm] = useState({
    id: null,
    collection_date: todayStr,
    shift: 'morning',
    buffalo_id: '',
    batch_id: '',
    quantity_litres: '',
    collection_time: getCurrentTimeHHMM(),
    notes: '',
    last_edit_reason: '',
  });

  // Bulk batch form state
  const [bulkDate, setBulkDate] = useState(todayStr);
  const [bulkShift, setBulkShift] = useState('morning');
  const [bulkBatchId, setBulkBatchId] = useState('');
  const [bulkTime, setBulkTime] = useState(getCurrentTimeHHMM());
  const [bulkEntries, setBulkEntries] = useState({});
  const [bulkEditReason, setBulkEditReason] = useState('');

  // Audit viewer state
  const [audits, setAudits] = useState([]);
  const [showAudits, setShowAudits] = useState(false);

  const activeBuffaloes = useMemo(
    () => buffaloes.filter((b) => b.is_active !== false),
    [buffaloes]
  );

  // Map buffaloId -> current batch
  const currentBatchByBuffalo = useMemo(() => {
    const map = new Map();
    for (const m of batchMembers || []) {
      if (m.is_current && m.buffalo_id) {
        const batchObj = batches.find((b) => b.id === m.batch_id);
        map.set(m.buffalo_id, batchObj || m.buffalo_batches || null);
      }
    }
    return map;
  }, [batchMembers, batches]);

  useEffect(() => {
    if (prefill?.buffaloId) {
      const assignedBatch = currentBatchByBuffalo.get(prefill.buffaloId);
      setEntryMode('individual');
      setIndForm((f) => ({
        ...f,
        id: null,
        buffalo_id: prefill.buffaloId,
        collection_date: prefill.date || todayStr,
        shift: prefill.shift || 'morning',
        batch_id: assignedBatch?.id || '',
      }));
      onClearPrefill?.();
    }
  }, [prefill, currentBatchByBuffalo, todayStr, onClearPrefill]);

  const existingMatch = useMemo(
    () =>
      indForm.buffalo_id
        ? findExistingCollectionRecord(
            collections,
            indForm.buffalo_id,
            indForm.collection_date,
            indForm.shift
          )
        : null,
    [collections, indForm.buffalo_id, indForm.collection_date, indForm.shift]
  );

  const handleLoadExistingIntoForm = (rec) => {
    setEntryMode('individual');
    setIndForm({
      id: rec.id,
      collection_date: rec.collection_date,
      shift: rec.shift,
      buffalo_id: rec.buffalo_id,
      batch_id: rec.batch_id || '',
      quantity_litres: String(rec.quantity_litres),
      collection_time: rec.collection_time ? String(rec.collection_time).slice(0, 5) : getCurrentTimeHHMM(),
      notes: rec.notes || '',
      last_edit_reason: '',
    });
  };

  const handleBuffaloSelect = (buffaloId) => {
    const assigned = currentBatchByBuffalo.get(buffaloId);
    setIndForm((f) => ({
      ...f,
      id: null,
      buffalo_id: buffaloId,
      batch_id: assigned?.id || '',
    }));
  };

  const handleSaveIndividual = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!indForm.buffalo_id) {
      toast.error('Please select a buffalo.');
      return;
    }
    if (!indForm.id && existingMatch) {
      toast.error(
        'A record already exists for this buffalo, date and shift. Click "Load Existing to Correct" to edit it safely.'
      );
      return;
    }
    const qtyCheck = validateCollectionQuantity(indForm.quantity_litres);
    if (!qtyCheck.valid) {
      toast.error(qtyCheck.reason);
      return;
    }

    const batchObj = batches.find((b) => b.id === indForm.batch_id) || currentBatchByBuffalo.get(indForm.buffalo_id);
    setSaving(true);
    try {
      await saveBuffaloMilkCollection(
        {
          id: indForm.id,
          collection_date: indForm.collection_date,
          shift: indForm.shift,
          buffalo_id: indForm.buffalo_id,
          batch_id: batchObj?.id || null,
          batch_name_snapshot: batchObj?.name || null,
          quantity_litres: qtyCheck.value,
          collection_time: indForm.collection_time || null,
          notes: indForm.notes,
          last_edit_reason: indForm.last_edit_reason,
        },
        profileId
      );
      toast.success(indForm.id ? 'Milk entry corrected (audit saved).' : 'Milk entry recorded.');
      setIndForm((f) => ({
        ...f,
        id: null,
        quantity_litres: '',
        notes: '',
        last_edit_reason: '',
      }));
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save milk entry.'));
    } finally {
      setSaving(false);
    }
  };

  // Buffaloes displayed in Bulk Batch grid
  const bulkBuffaloes = useMemo(() => {
    if (!bulkBatchId) return activeBuffaloes;
    if (bulkBatchId === 'unassigned') {
      return activeBuffaloes.filter((b) => !currentBatchByBuffalo.has(b.id));
    }
    return activeBuffaloes.filter((b) => currentBatchByBuffalo.get(b.id)?.id === bulkBatchId);
  }, [activeBuffaloes, bulkBatchId, currentBatchByBuffalo]);

  const handleSaveBulk = async (e) => {
    e.preventDefault();
    if (saving) return;

    const prepared = [];
    for (const buf of bulkBuffaloes) {
      const draft = bulkEntries[buf.id];
      if (!draft || draft.qty === '' || draft.qty === undefined) {
        continue; // Missing entry skipped cleanly (never invented as 0!)
      }
      const check = validateCollectionQuantity(draft.qty);
      if (!check.valid) {
        toast.error(`${buf.buffalo_number}: ${check.reason}`);
        return;
      }
      const existing = findExistingCollectionRecord(collections, buf.id, bulkDate, bulkShift);
      const batchObj = currentBatchByBuffalo.get(buf.id);
      prepared.push({
        existingId: existing?.id || null,
        collection_date: bulkDate,
        shift: bulkShift,
        buffalo_id: buf.id,
        batch_id: batchObj?.id || null,
        batch_name_snapshot: batchObj?.name || null,
        quantity_litres: check.value,
        collection_time: bulkTime || null,
        notes: draft.notes || '',
        last_edit_reason: existing ? bulkEditReason || 'Bulk shift correction' : null,
      });
    }

    if (prepared.length === 0) {
      toast.error('Enter milk quantity for at least one buffalo before saving.');
      return;
    }

    setSaving(true);
    try {
      await saveBulkBuffaloMilkCollections(prepared, profileId);
      toast.success(`Saved ${prepared.length} shift milk records cleanly.`);
      setBulkEntries({});
      setBulkEditReason('');
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Bulk save failed.'));
    } finally {
      setSaving(false);
    }
  };

  // Shift totals for chosen date
  const selectedDayTotals = useMemo(() => {
    const dayStr = entryMode === 'bulk' ? bulkDate : indForm.collection_date;
    const recs = collections.filter((c) => c.collection_date === dayStr);
    const morning = recs.filter((r) => r.shift === 'morning').reduce((s, r) => s + Number(r.quantity_litres || 0), 0);
    const evening = recs.filter((r) => r.shift === 'evening').reduce((s, r) => s + Number(r.quantity_litres || 0), 0);
    return {
      date: dayStr,
      morning: DISPLAY_LITRES(morning),
      evening: DISPLAY_LITRES(evening),
      total: DISPLAY_LITRES(morning + evening),
    };
  }, [collections, entryMode, bulkDate, indForm.collection_date]);

  const loadAudits = async () => {
    try {
      const list = await getMilkCollectionEditAudits();
      setAudits(list);
      setShowAudits(true);
    } catch (err) {
      toast.error(formatDbError(err, 'Could not load audit trail.'));
    }
  };

  const buffaloMap = useMemo(() => new Map(buffaloes.map((b) => [b.id, b])), [buffaloes]);
  const fieldCls =
    'w-full min-w-0 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2.5 text-base sm:text-sm focus:border-[#173D32] focus:outline-none';

  return (
    <div className="space-y-6">
      {/* Live Day Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl bg-white border border-[#173D32]/12 p-4 flex items-center justify-between">
          <span className="text-xs font-semibold text-[#4A554E]">Morning ({formatDate(selectedDayTotals.date)})</span>
          <span className="font-display text-xl font-bold text-[#B8754B]">{selectedDayTotals.morning} L</span>
        </div>
        <div className="rounded-2xl bg-white border border-[#173D32]/12 p-4 flex items-center justify-between">
          <span className="text-xs font-semibold text-[#4A554E]">Evening ({formatDate(selectedDayTotals.date)})</span>
          <span className="font-display text-xl font-bold text-[#102B24]">{selectedDayTotals.evening} L</span>
        </div>
        <div className="rounded-2xl bg-[#102B24] text-white p-4 flex items-center justify-between">
          <span className="text-xs font-semibold text-[#DCE7D9]">Day Total</span>
          <span className="font-display text-xl font-bold text-[#E8B890]">{selectedDayTotals.total} L</span>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-2xl bg-white border border-[#173D32]/15 p-1">
          <button
            type="button"
            onClick={() => setEntryMode('individual')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition cursor-pointer ${
              entryMode === 'individual' ? 'bg-[#173D32] text-white' : 'text-[#102B24] hover:bg-[#F8F5EC]'
            }`}
          >
            <PlusCircle className="h-3.5 w-3.5" /> Individual Buffalo Entry
          </button>
          <button
            type="button"
            onClick={() => setEntryMode('bulk')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition cursor-pointer ${
              entryMode === 'bulk' ? 'bg-[#173D32] text-white' : 'text-[#102B24] hover:bg-[#F8F5EC]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" /> Batch Bulk Entry
          </button>
        </div>

        <button
          type="button"
          onClick={loadAudits}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#102B24] hover:bg-[#F8F5EC] cursor-pointer"
        >
          <History className="h-3.5 w-3.5 text-[#B8754B]" /> Correction Audit Trail
        </button>
      </div>

      {/* Individual Form */}
      {entryMode === 'individual' && (
        <form
          onSubmit={handleSaveIndividual}
          className="rounded-3xl bg-white border border-[#173D32]/12 p-4 sm:p-6 space-y-4 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-[#102B24]">
              {indForm.id ? 'Correct Existing Shift Entry' : 'Record Morning / Evening Buffalo Yield'}
            </h2>
            {indForm.id && (
              <button
                type="button"
                onClick={() =>
                  setIndForm((f) => ({ ...f, id: null, quantity_litres: '', notes: '', last_edit_reason: '' }))
                }
                className="text-xs font-bold text-[#B8754B] hover:underline cursor-pointer"
              >
                Cancel Correction
              </button>
            )}
          </div>

          {!indForm.id && existingMatch && (
            <div className="rounded-2xl border border-[#B8754B]/50 bg-[#F5E7DC] p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#102B24]">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-[#8F5430] shrink-0 mt-0.5" />
                <span>
                  Entry already exists ({DISPLAY_LITRES(existingMatch.quantity_litres)} L recorded for{' '}
                  {existingMatch.collection_date} {existingMatch.shift}). Duplicate rows are blocked.
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleLoadExistingIntoForm(existingMatch)}
                className="rounded-xl bg-[#173D32] px-3 py-1.5 font-bold text-white cursor-pointer"
              >
                Load Existing to Correct
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Collection Date *</label>
              <input
                type="date"
                value={indForm.collection_date}
                onChange={(e) => setIndForm({ ...indForm, collection_date: e.target.value })}
                className={fieldCls}
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Shift *</label>
              <div className="grid grid-cols-2 gap-2">
                {['morning', 'evening'].map((sh) => (
                  <button
                    key={sh}
                    type="button"
                    onClick={() => setIndForm({ ...indForm, shift: sh })}
                    className={`rounded-xl py-2.5 text-xs font-bold capitalize border cursor-pointer ${
                      indForm.shift === sh
                        ? 'bg-[#173D32] text-white border-[#173D32]'
                        : 'bg-[#F8F5EC] text-[#102B24] border-[#173D32]/20'
                    }`}
                  >
                    {sh}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Buffalo *</label>
              <select
                value={indForm.buffalo_id}
                onChange={(e) => handleBuffaloSelect(e.target.value)}
                className={fieldCls}
                required
              >
                <option value="">Select active buffalo...</option>
                {activeBuffaloes.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.buffalo_number} {b.buffalo_name ? `- ${b.buffalo_name}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Batch (Auto / Optional)</label>
              <select
                value={indForm.batch_id}
                onChange={(e) => setIndForm({ ...indForm, batch_id: e.target.value })}
                className={fieldCls}
              >
                <option value="">Unassigned / None</option>
                {batches
                  .filter((bt) => bt.is_active !== false || bt.id === indForm.batch_id)
                  .map((bt) => (
                    <option key={bt.id} value={bt.id}>
                      {bt.name}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Milk Quantity (Litres) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                placeholder="e.g. 4.5"
                value={indForm.quantity_litres}
                onChange={(e) => setIndForm({ ...indForm, quantity_litres: e.target.value })}
                className={fieldCls}
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Collection Time</label>
              <input
                type="time"
                value={indForm.collection_time}
                onChange={(e) => setIndForm({ ...indForm, collection_time: e.target.value })}
                className={fieldCls}
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Notes (Optional)</label>
              <input
                value={indForm.notes}
                onChange={(e) => setIndForm({ ...indForm, notes: e.target.value })}
                placeholder="Optional milking observations..."
                className={fieldCls}
              />
            </div>

            {indForm.id && (
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block text-xs font-semibold text-[#8F5430] mb-1">
                  Reason for Correction (Saved in Audit Trail)
                </label>
                <input
                  value={indForm.last_edit_reason}
                  onChange={(e) => setIndForm({ ...indForm, last_edit_reason: e.target.value })}
                  placeholder="e.g. Weighing scale misread 4.5 instead of 5.5"
                  className={fieldCls}
                />
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={saving || (!indForm.id && Boolean(existingMatch))}
            className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#173D32] px-6 py-3 text-sm font-bold text-white hover:bg-[#102B24] disabled:opacity-55 cursor-pointer w-full sm:w-auto"
          >
            <CheckCircle2 className="h-4 w-4" />
            {saving ? 'Saving...' : indForm.id ? 'Save Correction' : 'Save Milk Entry'}
          </button>
        </form>
      )}

      {/* Bulk Batch Form */}
      {entryMode === 'bulk' && (
        <form
          onSubmit={handleSaveBulk}
          className="rounded-3xl bg-white border border-[#173D32]/12 p-4 sm:p-6 space-y-4 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-[#102B24]">
                Batch Bulk Shift Entry
              </h2>
              <p className="text-xs text-[#4A554E]">
                Leave blank for any buffalo not milked yet—blank rows remain unrecorded and are never treated as zero.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Date</label>
              <input
                type="date"
                value={bulkDate}
                onChange={(e) => setBulkDate(e.target.value)}
                className={fieldCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Shift</label>
              <select
                value={bulkShift}
                onChange={(e) => setBulkShift(e.target.value)}
                className={fieldCls}
              >
                <option value="morning">Morning Shift</option>
                <option value="evening">Evening Shift</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Batch Filter</label>
              <select
                value={bulkBatchId}
                onChange={(e) => setBulkBatchId(e.target.value)}
                className={fieldCls}
              >
                <option value="">All Active Buffaloes</option>
                {batches
                  .filter((bt) => bt.is_active !== false)
                  .map((bt) => (
                    <option key={bt.id} value={bt.id}>
                      {bt.name}
                    </option>
                  ))}
                <option value="unassigned">Unassigned Only</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Default Time</label>
              <input
                type="time"
                value={bulkTime}
                onChange={(e) => setBulkTime(e.target.value)}
                className={fieldCls}
              />
            </div>
          </div>

          {bulkBuffaloes.length === 0 ? (
            <p className="text-sm text-[#4A554E] py-6 text-center bg-[#F8F5EC] rounded-2xl">
              No active buffaloes in this batch selection.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {bulkBuffaloes.map((buf) => {
                const existing = findExistingCollectionRecord(collections, buf.id, bulkDate, bulkShift);
                const draft = bulkEntries[buf.id] || { qty: '', notes: '' };
                const batchObj = currentBatchByBuffalo.get(buf.id);
                return (
                  <div
                    key={buf.id}
                    className="rounded-2xl border border-[#173D32]/15 bg-[#F8F5EC]/60 p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-sm text-[#102B24]">
                          {buf.buffalo_number} {buf.buffalo_name ? `(${buf.buffalo_name})` : ''}
                        </p>
                        <p className="text-[11px] text-[#4A554E]">
                          {batchObj ? `Batch: ${batchObj.name}` : 'Unassigned'}
                        </p>
                      </div>
                      {existing && (
                        <span className="rounded-full bg-[#DCE7D9] px-2.5 py-0.5 text-[11px] font-bold text-[#173D32]">
                          Saved: {DISPLAY_LITRES(existing.quantity_litres)} L
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        inputMode="decimal"
                        placeholder={existing ? `New L (was ${existing.quantity_litres})` : 'Litres'}
                        value={draft.qty}
                        onChange={(e) =>
                          setBulkEntries((prev) => ({
                            ...prev,
                            [buf.id]: { ...draft, qty: e.target.value },
                          }))
                        }
                        className={fieldCls}
                      />
                      <input
                        placeholder="Notes (optional)"
                        value={draft.notes}
                        onChange={(e) =>
                          setBulkEntries((prev) => ({
                            ...prev,
                            [buf.id]: { ...draft, notes: e.target.value },
                          }))
                        }
                        className={fieldCls}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end justify-between">
            <div className="flex-1 min-w-0">
              <label className="block text-xs font-semibold text-[#4A554E] mb-1">
                Correction Note (Used if overwriting any saved entry above)
              </label>
              <input
                value={bulkEditReason}
                onChange={(e) => setBulkEditReason(e.target.value)}
                placeholder="Optional audit note for edited entries"
                className={fieldCls}
              />
            </div>
            <button
              type="submit"
              disabled={saving || bulkBuffaloes.length === 0}
              className="rounded-2xl bg-[#173D32] px-6 py-3 text-sm font-bold text-white hover:bg-[#102B24] disabled:opacity-55 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Batch Shift Entries'}
            </button>
          </div>
        </form>
      )}

      {/* Recent Collection Log */}
      <div className="rounded-3xl bg-white border border-[#173D32]/12 overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
          <h3 className="font-display text-base sm:text-lg font-bold text-[#102B24]">
            Recent Buffalo Collection Entries
          </h3>
          <span className="text-xs text-[#4A554E]">{collections.length} total records</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-[#F8F5EC] text-[#102B24] text-xs">
              <tr>
                <th className="px-4 py-3 font-bold">Date</th>
                <th className="px-4 py-3 font-bold">Shift</th>
                <th className="px-4 py-3 font-bold">Buffalo</th>
                <th className="px-4 py-3 font-bold">Batch</th>
                <th className="px-4 py-3 font-bold">Quantity</th>
                <th className="px-4 py-3 font-bold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {collections.slice(0, 40).map((rec) => {
                const buf = buffaloMap.get(rec.buffalo_id);
                return (
                  <tr key={rec.id} className="hover:bg-[#F8F5EC]/50">
                    <td className="px-4 py-3 font-medium">{formatDate(rec.collection_date)}</td>
                    <td className="px-4 py-3 capitalize">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          rec.shift === 'morning'
                            ? 'bg-[#B8754B]/15 text-[#8F5430]'
                            : 'bg-[#DCE7D9] text-[#102B24]'
                        }`}
                      >
                        {rec.shift}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-bold text-[#102B24]">
                      {buf?.buffalo_number || 'Archived'}
                      {buf?.buffalo_name ? ` (${buf.buffalo_name})` : ''}
                    </td>
                    <td className="px-4 py-3 text-[#4A554E]">{rec.batch_name_snapshot || 'Unassigned'}</td>
                    <td className="px-4 py-3 font-bold text-[#173D32]">
                      {DISPLAY_LITRES(rec.quantity_litres)} L
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => handleLoadExistingIntoForm(rec)}
                        className="inline-flex items-center gap-1 text-xs font-bold text-[#173D32] hover:underline cursor-pointer"
                      >
                        <Edit2 className="h-3.5 w-3.5" /> Correct
                      </button>
                    </td>
                  </tr>
                );
              })}
              {collections.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-[#4A554E]">
                    No collection records saved yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit History Drawer */}
      {showAudits && (
        <div className="rounded-3xl bg-white border border-[#B8754B]/30 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-[#102B24]">
              Collection Edit Audit Trail
            </h3>
            <button
              type="button"
              onClick={() => setShowAudits(false)}
              className="text-xs font-bold text-[#4A554E] hover:underline cursor-pointer"
            >
              Close
            </button>
          </div>
          {audits.length === 0 ? (
            <p className="text-xs text-[#4A554E]">No edits have been logged yet.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {audits.map((a) => (
                <div key={a.id} className="rounded-xl bg-[#F8F5EC] p-3 text-xs flex flex-wrap justify-between gap-2">
                  <div>
                    <span className="font-bold text-[#102B24]">
                      {DISPLAY_LITRES(a.previous_quantity)} L → {DISPLAY_LITRES(a.new_quantity)} L
                    </span>
                    {a.reason && <p className="text-[#4A554E] mt-0.5">Reason: {a.reason}</p>}
                  </div>
                  <span className="text-[#4A554E]">{formatDateTime(a.edited_at)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
