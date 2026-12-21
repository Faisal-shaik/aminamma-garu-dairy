import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit2,
  History,
  Plus,
  Truck,
} from 'lucide-react';
import { getISTClock, getTodayIST } from '../../../utils/istDate';
import { formatDate, formatDateTime, formatDbError } from '../../../utils/formatters';
import {
  DISPLAY_LITRES,
  calculateAvailableMilkForDistribution,
  validateDistributionEntry,
} from '../../../utils/milkInventoryHelpers';
import {
  getMilkDistributionAudits,
  saveMilkDistribution,
  saveMilkDistributionDestination,
} from '../../../services/milkInventoryService';

function nowHHMM() {
  const clk = getISTClock();
  return `${String(clk.hour).padStart(2, '0')}:${String(clk.minute).padStart(2, '0')}`;
}

export function MilkDistributionTab({
  collections,
  destinations,
  distributions,
  profileId,
  toast,
  onRefresh,
}) {
  const todayStr = getTodayIST();
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    id: null,
    distribution_date: todayStr,
    shift: 'morning',
    destination_id: '',
    quantity_litres: '',
    distribution_time: nowHHMM(),
    notes: '',
    last_edit_reason: '',
  });

  // Destination management state
  const [destForm, setDestForm] = useState({ id: null, name: '', is_active: true });
  const [showDestManager, setShowDestManager] = useState(false);
  const [audits, setAudits] = useState([]);
  const [showAudits, setShowAudits] = useState(false);

  const activeDestinations = useMemo(
    () => destinations.filter((d) => d.is_active !== false),
    [destinations]
  );

  const shiftAvailability = useMemo(
    () =>
      calculateAvailableMilkForDistribution(
        collections,
        distributions,
        form.distribution_date,
        form.shift,
        form.id
      ),
    [collections, distributions, form.distribution_date, form.shift, form.id]
  );

  const handleSaveDistribution = async (e) => {
    e.preventDefault();
    if (saving) return;
    const dest = destinations.find((d) => d.id === form.destination_id);
    if (!dest) {
      toast.error('Please select a distribution destination.');
      return;
    }
    const check = validateDistributionEntry(form.quantity_litres, shiftAvailability.remainingLitres);
    if (!check.valid) {
      toast.error(check.reason);
      return;
    }

    setSaving(true);
    try {
      await saveMilkDistribution(
        {
          id: form.id,
          distribution_date: form.distribution_date,
          shift: form.shift,
          destination_id: dest.id,
          destination_name_snapshot: dest.name,
          quantity_litres: check.value,
          distribution_time: form.distribution_time || null,
          notes: form.notes,
          last_edit_reason: form.last_edit_reason,
        },
        profileId
      );
      toast.success(form.id ? 'Distribution record corrected (audit logged).' : 'Distribution recorded.');
      setForm((f) => ({
        ...f,
        id: null,
        quantity_litres: '',
        notes: '',
        last_edit_reason: '',
      }));
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save distribution record.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDestination = async (e) => {
    e.preventDefault();
    if (saving || !destForm.name.trim()) return;
    setSaving(true);
    try {
      await saveMilkDistributionDestination(
        {
          id: destForm.id,
          name: destForm.name,
          category: 'custom',
          is_active: destForm.is_active,
        },
        profileId
      );
      toast.success(destForm.id ? 'Destination updated.' : 'Custom destination added.');
      setDestForm({ id: null, name: '', is_active: true });
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save destination.'));
    } finally {
      setSaving(false);
    }
  };

  const toggleDestActive = async (dest) => {
    try {
      await saveMilkDistributionDestination(
        { ...dest, is_active: dest.is_active === false },
        profileId
      );
      toast.success(`Destination ${dest.is_active === false ? 'activated' : 'deactivated'}.`);
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not update destination.'));
    }
  };

  const loadAudits = async () => {
    try {
      const list = await getMilkDistributionAudits();
      setAudits(list);
      setShowAudits(true);
    } catch (err) {
      toast.error(formatDbError(err, 'Could not load distribution audits.'));
    }
  };

  const morningDist = useMemo(
    () =>
      distributions.filter(
        (d) => d.distribution_date === form.distribution_date && d.shift === 'morning'
      ),
    [distributions, form.distribution_date]
  );

  const eveningDist = useMemo(
    () =>
      distributions.filter(
        (d) => d.distribution_date === form.distribution_date && d.shift === 'evening'
      ),
    [distributions, form.distribution_date]
  );

  const morningTotals = useMemo(
    () =>
      calculateAvailableMilkForDistribution(
        collections,
        distributions,
        form.distribution_date,
        'morning'
      ),
    [collections, distributions, form.distribution_date]
  );

  const eveningTotals = useMemo(
    () =>
      calculateAvailableMilkForDistribution(
        collections,
        distributions,
        form.distribution_date,
        'evening'
      ),
    [collections, distributions, form.distribution_date]
  );

  const fieldCls =
    'w-full min-w-0 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2.5 text-base sm:text-sm focus:border-[#173D32] focus:outline-none';

  return (
    <div className="space-y-6">
      {/* Shift Summary Balance Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-3xl bg-white border border-[#173D32]/12 p-4">
          <p className="text-xs font-semibold text-[#4A554E]">
            Total Collected ({formatDate(form.distribution_date)} — {form.shift})
          </p>
          <p className="font-display text-2xl font-bold text-[#102B24] mt-1">
            {DISPLAY_LITRES(shiftAvailability.collectedLitres)} L
          </p>
        </div>
        <div className="rounded-3xl bg-white border border-[#173D32]/12 p-4">
          <p className="text-xs font-semibold text-[#4A554E]">Total Distributed</p>
          <p className="font-display text-2xl font-bold text-[#B8754B] mt-1">
            {DISPLAY_LITRES(shiftAvailability.distributedLitres)} L
          </p>
        </div>
        <div className="rounded-3xl bg-[#102B24] text-white p-4">
          <p className="text-xs font-semibold text-[#DCE7D9]">Remaining Available Milk</p>
          <p className="font-display text-2xl font-bold text-[#E8B890] mt-1">
            {DISPLAY_LITRES(shiftAvailability.remainingLitres)} L
          </p>
        </div>
      </div>

      {shiftAvailability.hasUndistributedMilk && (
        <div className="rounded-2xl border border-[#B8754B]/45 bg-[#F5E7DC]/75 p-4 flex items-center gap-2.5 text-xs sm:text-sm text-[#102B24]">
          <AlertTriangle className="h-4 w-4 text-[#8F5430] shrink-0" />
          <span>
            <strong>{DISPLAY_LITRES(shiftAvailability.remainingLitres)} L</strong> of {form.shift} milk on{' '}
            {formatDate(form.distribution_date)} remains undistributed.
          </span>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap gap-2 justify-between">
        <button
          type="button"
          onClick={() => setShowDestManager((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-4 py-2 text-xs font-bold text-[#102B24] hover:bg-[#F8F5EC] cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" /> {showDestManager ? 'Hide Destinations' : 'Manage Custom Destinations'}
        </button>
        <button
          type="button"
          onClick={loadAudits}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-4 py-2 text-xs font-bold text-[#102B24] hover:bg-[#F8F5EC] cursor-pointer"
        >
          <History className="h-3.5 w-3.5 text-[#B8754B]" /> Distribution Edit Audit
        </button>
      </div>

      {/* Custom Destinations Panel */}
      {showDestManager && (
        <div className="rounded-3xl bg-white border border-[#173D32]/15 p-5 space-y-4 shadow-xs">
          <h3 className="font-display text-base font-bold text-[#102B24]">Distribution Destinations</h3>
          <form onSubmit={handleSaveDestination} className="flex flex-col sm:flex-row gap-2">
            <input
              placeholder="Custom destination name (e.g. Hotel Supply / Retail Booth)"
              value={destForm.name}
              onChange={(e) => setDestForm({ ...destForm, name: e.target.value })}
              className={`${fieldCls} flex-1`}
              required
            />
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#173D32] px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
            >
              {destForm.id ? 'Update Destination' : 'Add Destination'}
            </button>
          </form>
          <div className="flex flex-wrap gap-2">
            {destinations.map((d) => (
              <div
                key={d.id}
                className="flex items-center gap-2 rounded-xl border border-[#173D32]/15 bg-[#F8F5EC] px-3 py-1.5 text-xs"
              >
                <span className={`font-bold ${d.is_active === false ? 'line-through text-gray-400' : 'text-[#102B24]'}`}>
                  {d.name}
                </span>
                {!d.is_system && (
                  <>
                    <button
                      type="button"
                      onClick={() => setDestForm({ id: d.id, name: d.name, is_active: d.is_active })}
                      className="text-[#173D32] font-bold hover:underline cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleDestActive(d)}
                      className="text-[#8F5430] font-bold hover:underline cursor-pointer"
                    >
                      {d.is_active === false ? 'Activate' : 'Deactivate'}
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Record / Correct Distribution Form */}
      <form
        onSubmit={handleSaveDistribution}
        className="rounded-3xl bg-white border border-[#173D32]/12 p-4 sm:p-6 space-y-4 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
            <Truck className="h-4 w-4 text-[#B8754B]" />
            {form.id ? 'Correct Milk Distribution Record' : 'Record Morning / Evening Distribution'}
          </h2>
          {form.id && (
            <button
              type="button"
              onClick={() =>
                setForm((f) => ({ ...f, id: null, quantity_litres: '', notes: '', last_edit_reason: '' }))
              }
              className="text-xs font-bold text-[#B8754B] hover:underline cursor-pointer"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Date *</label>
            <input
              type="date"
              value={form.distribution_date}
              onChange={(e) => setForm({ ...form, distribution_date: e.target.value })}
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
                  onClick={() => setForm({ ...form, shift: sh })}
                  className={`rounded-xl py-2.5 text-xs font-bold capitalize border cursor-pointer ${
                    form.shift === sh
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
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Destination *</label>
            <select
              value={form.destination_id}
              onChange={(e) => setForm({ ...form, destination_id: e.target.value })}
              className={fieldCls}
              required
            >
              <option value="">Select destination...</option>
              {activeDestinations.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">
              Quantity (Litres — Max {DISPLAY_LITRES(shiftAvailability.remainingLitres)} L) *
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              max={Math.max(0.01, shiftAvailability.remainingLitres)}
              inputMode="decimal"
              value={form.quantity_litres}
              onChange={(e) => setForm({ ...form, quantity_litres: e.target.value })}
              className={fieldCls}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Distribution Time</label>
            <input
              type="time"
              value={form.distribution_time}
              onChange={(e) => setForm({ ...form, distribution_time: e.target.value })}
              className={fieldCls}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Notes</label>
            <input
              placeholder="Optional delivery/sales remarks"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className={fieldCls}
            />
          </div>
          {form.id && (
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-semibold text-[#8F5430] mb-1">
                Correction Reason (Audit Trail)
              </label>
              <input
                value={form.last_edit_reason}
                onChange={(e) => setForm({ ...form, last_edit_reason: e.target.value })}
                placeholder="Reason for adjusting quantity or destination"
                className={fieldCls}
              />
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={saving || shiftAvailability.remainingLitres <= 0}
          className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#173D32] px-6 py-3 text-sm font-bold text-white hover:bg-[#102B24] disabled:opacity-55 cursor-pointer"
        >
          <CheckCircle2 className="h-4 w-4" />
          {saving ? 'Saving...' : form.id ? 'Save Distribution Correction' : 'Save Distribution'}
        </button>
      </form>

      {/* Separate Morning & Evening Shift Distribution Reports */}
      <div className="grid lg:grid-cols-2 gap-6">
        <ShiftDistCard
          title={`Morning Shift Distribution (${formatDate(form.distribution_date)})`}
          totals={morningTotals}
          rows={morningDist}
          onEdit={(rec) =>
            setForm({
              id: rec.id,
              distribution_date: rec.distribution_date,
              shift: rec.shift,
              destination_id: rec.destination_id,
              quantity_litres: String(rec.quantity_litres),
              distribution_time: rec.distribution_time ? String(rec.distribution_time).slice(0, 5) : '',
              notes: rec.notes || '',
              last_edit_reason: '',
            })
          }
        />
        <ShiftDistCard
          title={`Evening Shift Distribution (${formatDate(form.distribution_date)})`}
          totals={eveningTotals}
          rows={eveningDist}
          onEdit={(rec) =>
            setForm({
              id: rec.id,
              distribution_date: rec.distribution_date,
              shift: rec.shift,
              destination_id: rec.destination_id,
              quantity_litres: String(rec.quantity_litres),
              distribution_time: rec.distribution_time ? String(rec.distribution_time).slice(0, 5) : '',
              notes: rec.notes || '',
              last_edit_reason: '',
            })
          }
        />
      </div>

      {showAudits && (
        <div className="rounded-3xl bg-white border border-[#B8754B]/30 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-[#102B24]">Distribution Edit Audit Trail</h3>
            <button
              type="button"
              onClick={() => setShowAudits(false)}
              className="text-xs font-bold text-[#4A554E] hover:underline cursor-pointer"
            >
              Close
            </button>
          </div>
          {audits.length === 0 ? (
            <p className="text-xs text-[#4A554E]">No distribution edits logged yet.</p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {audits.map((a) => (
                <div key={a.id} className="rounded-xl bg-[#F8F5EC] p-3 text-xs flex flex-wrap justify-between gap-2">
                  <div>
                    <span className="font-bold text-[#102B24]">
                      {a.previous_destination_name}: {DISPLAY_LITRES(a.previous_quantity)} L → {DISPLAY_LITRES(a.new_quantity)} L
                    </span>
                    {a.reason && <p className="text-[#4A554E]">Reason: {a.reason}</p>}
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

function ShiftDistCard({ title, totals, rows, onEdit }) {
  return (
    <div className="rounded-3xl bg-white border border-[#173D32]/12 p-5 space-y-3 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-base font-bold text-[#102B24]">{title}</h3>
        <span className="text-xs font-bold text-[#173D32]">
          {DISPLAY_LITRES(totals.distributedLitres)} / {DISPLAY_LITRES(totals.collectedLitres)} L used
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-[#4A554E]">No distribution records for this shift.</p>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r.id} className="rounded-xl bg-[#F8F5EC] p-3 flex items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-bold text-[#102B24]">{r.destination_name_snapshot}</p>
                {r.notes && <p className="text-[#4A554E]">{r.notes}</p>}
              </div>
              <div className="flex items-center gap-3">
                <span className="font-bold text-[#173D32]">{DISPLAY_LITRES(r.quantity_litres)} L</span>
                <button
                  type="button"
                  onClick={() => onEdit(r)}
                  className="text-[#173D32] hover:underline cursor-pointer inline-flex items-center gap-1 font-bold"
                >
                  <Edit2 className="h-3 w-3" /> Edit
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
