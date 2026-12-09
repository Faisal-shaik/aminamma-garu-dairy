import { useEffect, useState } from 'react';
import { Megaphone, Upload, Edit2, Trash2 } from 'lucide-react';
import { getTodayIST } from '../../utils/istDate';
import {
  getPromotions,
  savePromotion,
  deletePromotion,
  uploadDairyImage,
} from '../../services/catalogService';
import { useToast } from '../../context/ToastContext';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { formatDate, formatDbError } from '../../utils/formatters';

function createEmptyPromo() {
  return {
    id: null,
    title: '',
    title_te: '',
    description: '',
    description_te: '',
    promo_code: '',
    discount_type: 'info',
    discount_value: '0',
    banner_image_url: '',
    start_date: getTodayIST(),
    end_date: '',
    is_active: true,
  };
}

export function AdminPromotionsPage() {
  const { toast } = useToast();
  const [promos, setPromos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(createEmptyPromo);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setPromos(await getPromotions(false));
    } catch (err) {
      toast.error(formatDbError(err, 'Could not load promotions.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadDairyImage(file, 'promotions');
      setForm((f) => ({ ...f, banner_image_url: url }));
      toast.success('Banner uploaded!');
    } catch (err) {
      toast.error(formatDbError(err, 'Could not upload promotion banner.'));
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving || uploading) return;
    if (form.end_date && form.end_date < form.start_date) {
      toast.error('End date cannot be earlier than start date.');
      return;
    }
    setSaving(true);
    try {
      await savePromotion(form);
      toast.success(form.id ? 'Promotion updated' : 'Promotion created');
      setForm(createEmptyPromo());
      load();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save promotion.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deletePromotion(deleteTarget.id);
      toast.success('Promotion removed');
      setDeleteTarget(null);
      load();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not remove promotion'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">Promotions & Offers</h1>

      <form onSubmit={handleSave} className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-4 sm:p-6 space-y-4">
        <h2 className="font-display text-lg font-bold text-[#143D18]">
          {form.id ? 'Edit Offer' : 'Add Promotional Offer'}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <input
            required
            aria-label="Offer Title in English"
            placeholder="Offer Title (EN) *"
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
            className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
          <input
            aria-label="Offer Title in Telugu"
            placeholder="Offer Title (TE)"
            value={form.title_te}
            onChange={(e) => setForm((f) => ({ ...f, title_te: e.target.value }))}
            className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
          <input
            aria-label="Promo Code"
            placeholder="Promo Code (optional)"
            value={form.promo_code}
            onChange={(e) => setForm((f) => ({ ...f, promo_code: e.target.value }))}
            className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
          <input
            type="date"
            required
            aria-label="Offer Start Date"
            value={form.start_date}
            onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value }))}
            className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
          <input
            type="date"
            aria-label="Offer End Date"
            min={form.start_date || undefined}
            value={form.end_date || ''}
            onChange={(e) => setForm((f) => ({ ...f, end_date: e.target.value }))}
            className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
          <label className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#1B5E20]/20 bg-white px-3 py-2 text-xs font-bold cursor-pointer">
            <Upload className="h-3.5 w-3.5" />
            {uploading ? 'Uploading...' : 'Upload Banner Image'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleUpload}
              className="hidden"
            />
          </label>
        </div>

        <textarea
          rows={2}
          placeholder="Offer description (EN)"
          value={form.description}
          onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
        />

        <label className="flex items-center gap-2 text-xs font-semibold">
          <input
            type="checkbox"
            checked={form.is_active}
            onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))}
          />
          Active on Customer Homepage
        </label>

        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={saving || uploading}
            className="rounded-xl bg-[#1B5E20] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-55 cursor-pointer"
          >
            {saving ? 'Saving...' : form.id ? 'Update Offer' : 'Publish Offer'}
          </button>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm(EMPTY_PROMO)}
              className="rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-semibold text-gray-700 cursor-pointer"
            >
              Cancel Edit
            </button>
          )}
        </div>
      </form>

      <div className="space-y-3">
        {loading ? (
          <LoadingSpinner />
        ) : promos.length === 0 ? (
          <EmptyState icon={Megaphone} title="No promotions yet" description="Create an offer above to highlight on the homepage." />
        ) : (
          promos.map((p) => (
            <div key={p.id} className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <h3 className="font-display font-bold text-[#143D18]">{p.title}</h3>
                <p className="text-xs text-[#5A645A]">{p.description}</p>
                <p className="text-[11px] text-[#5A645A] mt-1">
                  {formatDate(p.start_date)} – {p.end_date ? formatDate(p.end_date) : 'Ongoing'} ·{' '}
                  {p.is_active ? 'Active' : 'Inactive'}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...EMPTY_PROMO,
                      ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v === null ? '' : v])),
                      is_active: p.is_active !== false,
                    })
                  }
                  aria-label={`Edit promotion ${p.title}`}
                  className="p-2 rounded-lg text-[#1B5E20] hover:bg-[#E6F3E6] cursor-pointer"
                >
                  <Edit2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(p)}
                  aria-label={`Delete promotion ${p.title}`}
                  className="p-2 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                  title="Delete Promotion"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Promotional Offer?"
        message={`Remove "${deleteTarget?.title || 'this promotion'}" from homepage offers?`}
        confirmLabel="Delete Offer"
        variant="danger"
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
