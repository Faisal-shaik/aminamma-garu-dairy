import { useMemo, useState } from 'react';
import { Archive, Edit2, Eye, Milk, Plus, RotateCcw, Search, Upload } from 'lucide-react';
import { getTodayIST } from '../../../utils/istDate';
import { formatDbError } from '../../../utils/formatters';
import {
  computeVaccinationStatus,
  findDuplicateBuffaloNumber,
} from '../../../utils/milkInventoryHelpers';
import { uploadDairyImage } from '../../../services/catalogService';
import { saveBuffalo, setBuffaloArchiveStatus } from '../../../services/milkInventoryService';
import { ConfirmDialog } from '../../common/ConfirmDialog';
import { BuffaloProfilePanel } from './BuffaloProfilePanel';

const EMPTY_BUFFALO = {
  id: null,
  buffalo_number: '',
  buffalo_name: '',
  breed: 'Murrah',
  date_of_birth: '',
  approx_age_months: '',
  date_acquired: '',
  purchase_price: '',
  health_status: 'healthy',
  general_notes: '',
  photo_url: '',
  is_active: true,
};

export function BuffaloManagerTab({
  buffaloes,
  batches,
  batchMembers,
  healthRecords,
  vaccinations,
  collections,
  selectedBuffaloId,
  onSelectBuffaloId,
  profileId,
  settings,
  toast,
  onRefresh,
}) {
  const todayStr = getTodayIST();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [vaccFilter, setVaccFilter] = useState('all');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_BUFFALO);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState(null);

  const currentBatchByBuffalo = useMemo(() => {
    const map = new Map();
    for (const m of batchMembers || []) {
      if (m.is_current && m.buffalo_id) {
        const bObj = batches.find((bt) => bt.id === m.batch_id);
        if (bObj) map.set(m.buffalo_id, bObj);
      }
    }
    return map;
  }, [batchMembers, batches]);

  const vaccByBuffalo = useMemo(() => {
    const map = new Map();
    for (const v of vaccinations || []) {
      if (!map.has(v.buffalo_id)) map.set(v.buffalo_id, []);
      map.get(v.buffalo_id).push(v);
    }
    return map;
  }, [vaccinations]);

  const enrichedBuffaloes = useMemo(
    () =>
      buffaloes.map((b) => ({
        ...b,
        currentBatch: currentBatchByBuffalo.get(b.id) || null,
        vaccEval: computeVaccinationStatus(vaccByBuffalo.get(b.id) || [], todayStr),
      })),
    [buffaloes, currentBatchByBuffalo, vaccByBuffalo, todayStr]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedBuffaloes.filter((b) => {
      if (statusFilter === 'active' && b.is_active === false) return false;
      if (statusFilter === 'archived' && b.is_active !== false) return false;
      if (vaccFilter !== 'all' && b.vaccEval.status !== vaccFilter) return false;
      if (q) {
        const numMatch = b.buffalo_number?.toLowerCase().includes(q);
        const nameMatch = b.buffalo_name?.toLowerCase().includes(q);
        const breedMatch = b.breed?.toLowerCase().includes(q);
        if (!numMatch && !nameMatch && !breedMatch) return false;
      }
      return true;
    });
  }, [enrichedBuffaloes, search, statusFilter, vaccFilter]);

  const selectedBuffalo = selectedBuffaloId
    ? enrichedBuffaloes.find((b) => b.id === selectedBuffaloId) || null
    : null;

  if (selectedBuffalo) {
    return (
      <BuffaloProfilePanel
        buffalo={selectedBuffalo}
        currentBatch={selectedBuffalo.currentBatch}
        healthRecords={healthRecords}
        vaccinations={vaccinations}
        collections={collections}
        profileId={profileId}
        settings={settings}
        toast={toast}
        onBack={() => onSelectBuffaloId(null)}
        onRefresh={onRefresh}
      />
    );
  }

  const openAddForm = () => {
    setForm(EMPTY_BUFFALO);
    setShowForm(true);
  };

  const openEditForm = (buf) => {
    setForm({
      id: buf.id,
      buffalo_number: buf.buffalo_number || '',
      buffalo_name: buf.buffalo_name || '',
      breed: buf.breed || 'Murrah',
      date_of_birth: buf.date_of_birth || '',
      approx_age_months: buf.approx_age_months ?? '',
      date_acquired: buf.date_acquired || '',
      purchase_price: buf.purchase_price ?? '',
      health_status: buf.health_status || 'healthy',
      general_notes: buf.general_notes || '',
      photo_url: buf.photo_url || '',
      is_active: buf.is_active !== false,
    });
    setShowForm(true);
  };

  const handlePhotoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const url = await uploadDairyImage(file, 'buffaloes');
      setForm((f) => ({ ...f, photo_url: url }));
      toast.success('Buffalo photo uploaded.');
    } catch (err) {
      toast.error(formatDbError(err, 'Photo upload failed.'));
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.buffalo_number.trim()) {
      toast.error('Buffalo number is required.');
      return;
    }
    const dup = findDuplicateBuffaloNumber(buffaloes, form.buffalo_number, form.id);
    if (dup) {
      toast.error(`Buffalo number "${dup.buffalo_number}" already exists. Numbers must be unique.`);
      return;
    }
    setSaving(true);
    try {
      await saveBuffalo(form, profileId);
      toast.success(form.id ? 'Buffalo updated.' : 'Buffalo added to herd.');
      setShowForm(false);
      setForm(EMPTY_BUFFALO);
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save buffalo profile.'));
    } finally {
      setSaving(false);
    }
  };

  const confirmArchiveToggle = async () => {
    if (!archiveTarget) return;
    try {
      await setBuffaloArchiveStatus(archiveTarget.id, archiveTarget.is_active === false);
      toast.success(
        archiveTarget.is_active === false
          ? 'Buffalo reactivated.'
          : 'Buffalo archived safely. All historical records preserved.'
      );
      setArchiveTarget(null);
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not change archive status.'));
    }
  };

  const fieldCls =
    'w-full min-w-0 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2.5 text-base sm:text-sm focus:border-[#173D32] focus:outline-none';

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="rounded-3xl bg-white border border-[#173D32]/12 p-4 flex flex-col lg:flex-row lg:items-center gap-3 justify-between shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-48">
            <Search className="h-4 w-4 text-[#4A554E] absolute left-3 top-3" />
            <input
              placeholder="Search by buffalo number, name, breed..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`${fieldCls} pl-9`}
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-[#173D32]/20 bg-white px-3 py-2.5 text-xs font-bold"
          >
            <option value="active">Active Buffaloes</option>
            <option value="archived">Archived</option>
            <option value="all">All</option>
          </select>
          <select
            value={vaccFilter}
            onChange={(e) => setVaccFilter(e.target.value)}
            className="rounded-xl border border-[#173D32]/20 bg-white px-3 py-2.5 text-xs font-bold"
          >
            <option value="all">All Vaccination Status</option>
            <option value="vaccinated">Vaccinated</option>
            <option value="due_soon">Due Soon</option>
            <option value="overdue">Overdue</option>
            <option value="not_vaccinated">Not Vaccinated</option>
          </select>
        </div>

        <button
          type="button"
          onClick={openAddForm}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#102B24] cursor-pointer shrink-0"
        >
          <Plus className="h-4 w-4" /> Add Buffalo
        </button>
      </div>

      {/* Add / Edit Modal / Inline Form */}
      {showForm && (
        <form
          onSubmit={handleSave}
          className="rounded-3xl bg-white border border-[#173D32]/20 p-5 sm:p-6 space-y-4 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-bold text-[#102B24]">
              {form.id ? `Edit Buffalo (${form.buffalo_number})` : 'Add New Buffalo'}
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs font-bold text-[#4A554E] hover:underline cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Buffalo Number *</label>
              <input
                placeholder="e.g. Buffalo 1 or B-01"
                value={form.buffalo_number}
                onChange={(e) => setForm({ ...form, buffalo_number: e.target.value })}
                className={fieldCls}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Buffalo Name (Optional)</label>
              <input
                placeholder="e.g. Lakshmi"
                value={form.buffalo_name}
                onChange={(e) => setForm({ ...form, buffalo_name: e.target.value })}
                className={fieldCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Breed</label>
              <input
                placeholder="e.g. Murrah / Graded Murrah"
                value={form.breed}
                onChange={(e) => setForm({ ...form, breed: e.target.value })}
                className={fieldCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Date of Birth (Optional)</label>
              <input
                type="date"
                value={form.date_of_birth}
                onChange={(e) => setForm({ ...form, date_of_birth: e.target.value })}
                className={fieldCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Approx Age (Months)</label>
              <input
                type="number"
                min="0"
                placeholder="e.g. 48"
                value={form.approx_age_months}
                onChange={(e) => setForm({ ...form, approx_age_months: e.target.value })}
                className={fieldCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Date Acquired</label>
              <input
                type="date"
                value={form.date_acquired}
                onChange={(e) => setForm({ ...form, date_acquired: e.target.value })}
                className={fieldCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Purchase Price (₹ Optional)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.purchase_price}
                onChange={(e) => setForm({ ...form, purchase_price: e.target.value })}
                className={fieldCls}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Health Status</label>
              <select
                value={form.health_status}
                onChange={(e) => setForm({ ...form, health_status: e.target.value })}
                className={fieldCls}
              >
                <option value="healthy">Healthy</option>
                <option value="under_observation">Under Observation</option>
                <option value="sick">Sick</option>
                <option value="recovering">Recovering</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Photo (Optional)</label>
              <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-[#F8F5EC] px-3 py-2.5 text-xs font-bold text-[#102B24] cursor-pointer w-full">
                <Upload className="h-3.5 w-3.5" />
                {uploadingPhoto ? 'Uploading...' : form.photo_url ? 'Change Photo' : 'Upload Photo'}
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoUpload} className="hidden" />
              </label>
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-semibold text-[#102B24] mb-1">General Notes</label>
              <textarea
                rows={2}
                value={form.general_notes}
                onChange={(e) => setForm({ ...form, general_notes: e.target.value })}
                className={fieldCls}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#173D32] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#102B24] disabled:opacity-55 cursor-pointer"
          >
            {saving ? 'Saving...' : form.id ? 'Update Buffalo' : 'Create Buffalo'}
          </button>
        </form>
      )}

      {/* Herd Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-3xl bg-white border border-[#173D32]/12 p-10 text-center space-y-2">
          <Milk className="h-8 w-8 mx-auto text-[#B8754B]" />
          <p className="font-display text-lg font-bold text-[#102B24]">No buffaloes found</p>
          <p className="text-xs text-[#4A554E]">
            Add buffaloes with customizable numbers to start tracking yields, batches &amp; vaccinations.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((b) => (
            <div
              key={b.id}
              className="rounded-3xl bg-white border border-[#173D32]/12 p-4 space-y-3 shadow-xs flex flex-col justify-between"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {b.photo_url ? (
                    <img
                      src={b.photo_url}
                      alt={b.buffalo_number}
                      className="h-12 w-12 rounded-xl object-cover shrink-0"
                    />
                  ) : (
                    <div className="h-12 w-12 rounded-xl bg-[#DCE7D9] text-[#102B24] flex items-center justify-center font-display font-bold text-xs shrink-0">
                      {b.buffalo_number.slice(0, 5)}
                    </div>
                  )}
                  <div className="min-w-0">
                    <h4 className="font-display font-bold text-base text-[#102B24] truncate">
                      {b.buffalo_number}
                      {b.buffalo_name ? ` — ${b.buffalo_name}` : ''}
                    </h4>
                    <p className="text-xs text-[#4A554E]">
                      {b.breed} • {b.currentBatch ? `Batch: ${b.currentBatch.name}` : 'No Batch'}
                    </p>
                  </div>
                </div>

                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold shrink-0 ${
                    b.vaccEval.status === 'vaccinated'
                      ? 'bg-emerald-100 text-emerald-800'
                      : b.vaccEval.status === 'due_soon'
                      ? 'bg-amber-100 text-amber-800'
                      : b.vaccEval.status === 'overdue'
                      ? 'bg-red-100 text-red-800'
                      : 'bg-gray-100 text-gray-700'
                  }`}
                >
                  {b.vaccEval.status.replace('_', ' ')}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => onSelectBuffaloId(b.id)}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#173D32] px-3 py-1.5 text-white hover:bg-[#102B24] cursor-pointer"
                >
                  <Eye className="h-3.5 w-3.5" /> Profile &amp; Health
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditForm(b)}
                    className="inline-flex items-center gap-1 text-[#173D32] hover:underline cursor-pointer"
                  >
                    <Edit2 className="h-3.5 w-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setArchiveTarget(b)}
                    className="inline-flex items-center gap-1 text-[#8F5430] hover:underline cursor-pointer"
                  >
                    {b.is_active === false ? (
                      <>
                        <RotateCcw className="h-3.5 w-3.5" /> Reactivate
                      </>
                    ) : (
                      <>
                        <Archive className="h-3.5 w-3.5" /> Archive
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title={archiveTarget?.is_active === false ? 'Reactivate Buffalo?' : 'Archive Buffalo?'}
        message={
          archiveTarget?.is_active === false
            ? `Restore ${archiveTarget?.buffalo_number} to the active milking herd?`
            : `Archive ${archiveTarget?.buffalo_number}? All past milk collections, vaccinations, and health logs will stay preserved cleanly.`
        }
        confirmLabel={archiveTarget?.is_active === false ? 'Reactivate' : 'Archive Safely'}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={confirmArchiveToggle}
      />
    </div>
  );
}
