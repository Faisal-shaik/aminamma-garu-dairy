import { useState, useEffect } from 'react';
import { Upload, Save } from 'lucide-react';
import { useDairySettings } from '../../context/DairySettingsContext';
import { useToast } from '../../context/ToastContext';
import { updateDairySettings } from '../../services/financeService';
import { uploadDairyImage } from '../../services/catalogService';
import { formatDbError, isSafeHttpUrl } from '../../utils/formatters';
import { DAIRY_CONTACT_NUMBERS, DAIRY_COORDINATES } from '../../utils/dairyContact';

export function AdminDairyInfoPage() {
  const { settings, refreshSettings } = useDairySettings();
  const { toast } = useToast();
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const handleImageUpload = async (e, field) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadDairyImage(file, 'dairy');
      setForm((f) => ({ ...f, [field]: url }));
      toast.success('Photo uploaded!');
    } catch (err) {
      toast.error(formatDbError(err, 'Could not upload photo.'));
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving || uploading) return;
    if (!settings.id) {
      toast.error('Database dairy_settings row not found.');
      return;
    }
    if (!String(form.business_name || '').trim()) {
      toast.error('Business name is required.');
      return;
    }
    if (String(form.google_maps_url || '').trim() && !isSafeHttpUrl(form.google_maps_url)) {
      toast.error('Google Maps URL must begin with https:// or http://.');
      return;
    }
    setSaving(true);
    try {
      await updateDairySettings(settings.id, {
        business_name: form.business_name,
        tagline: form.tagline,
        tagline_te: form.tagline_te,
        story_title: form.story_title,
        story_content: form.story_content,
        story_content_te: form.story_content_te,
        hygiene_info: form.hygiene_info,
        quality_info: form.quality_info,
        delivery_info: form.delivery_info,
        contact_phone: form.contact_phone,
        whatsapp_number: form.whatsapp_number,
        contact_email: form.contact_email,
        business_address: form.business_address,
        google_maps_url: form.google_maps_url,
        upi_id: form.upi_id,
        hero_image_url: form.hero_image_url,
        farm_image_url: form.farm_image_url,
      });
      await refreshSettings();
      toast.success('Dairy information updated on storefront!');
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save dairy information.'));
    } finally {
      setSaving(false);
    }
  };

  const inputCls = 'w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">Dairy Information</h1>
        <p className="text-xs sm:text-sm text-[#5A645A]">
          Update your farm story, hygiene practices, contact phone, WhatsApp number, and dairy photos.
        </p>
        <p className="mt-1 text-xs text-[#2E7D32] font-medium">
          Storefront verified contacts always include: {DAIRY_CONTACT_NUMBERS.join(', ')} · Farm coordinates:{' '}
          {DAIRY_COORDINATES.dms} ({DAIRY_COORDINATES.decimal})
        </p>
      </div>

      <form onSubmit={handleSubmit} className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-6 space-y-4">
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1">Business Name</label>
            <input value={form.business_name || ''} onChange={(e) => setForm((f) => ({ ...f, business_name: e.target.value }))} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Story Heading</label>
            <input value={form.story_title || ''} onChange={(e) => setForm((f) => ({ ...f, story_title: e.target.value }))} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Tagline (English)</label>
            <input value={form.tagline || ''} onChange={(e) => setForm((f) => ({ ...f, tagline: e.target.value }))} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Tagline (Telugu)</label>
            <input value={form.tagline_te || ''} onChange={(e) => setForm((f) => ({ ...f, tagline_te: e.target.value }))} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Contact Phone</label>
            <input value={form.contact_phone || ''} onChange={(e) => setForm((f) => ({ ...f, contact_phone: e.target.value }))} placeholder="+91 ..." className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">WhatsApp Number</label>
            <input value={form.whatsapp_number || ''} onChange={(e) => setForm((f) => ({ ...f, whatsapp_number: e.target.value }))} placeholder="10-digit or with 91" className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Contact Email</label>
            <input value={form.contact_email || ''} onChange={(e) => setForm((f) => ({ ...f, contact_email: e.target.value }))} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Dairy UPI ID (For Invoices/Display)</label>
            <input value={form.upi_id || ''} onChange={(e) => setForm((f) => ({ ...f, upi_id: e.target.value }))} className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold mb-1">Business Address</label>
            <input value={form.business_address || ''} onChange={(e) => setForm((f) => ({ ...f, business_address: e.target.value }))} className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold mb-1">Google Maps Location URL</label>
            <input value={form.google_maps_url || ''} onChange={(e) => setForm((f) => ({ ...f, google_maps_url: e.target.value }))} className={inputCls} />
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1">Dairy Story (English)</label>
            <textarea rows={3} value={form.story_content || ''} onChange={(e) => setForm((f) => ({ ...f, story_content: e.target.value }))} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Dairy Story (Telugu)</label>
            <textarea rows={3} value={form.story_content_te || ''} onChange={(e) => setForm((f) => ({ ...f, story_content_te: e.target.value }))} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Milk Quality Information</label>
            <textarea rows={2} value={form.quality_info || ''} onChange={(e) => setForm((f) => ({ ...f, quality_info: e.target.value }))} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Hygiene Practices</label>
            <textarea rows={2} value={form.hygiene_info || ''} onChange={(e) => setForm((f) => ({ ...f, hygiene_info: e.target.value }))} className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold mb-1">Home Delivery Schedule / Delivery Info</label>
            <textarea rows={2} value={form.delivery_info || ''} onChange={(e) => setForm((f) => ({ ...f, delivery_info: e.target.value }))} className={inputCls} />
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4 pt-2">
          <label className="inline-flex items-center gap-2 rounded-xl border border-[#1B5E20]/20 bg-white px-4 py-2.5 text-xs font-bold cursor-pointer">
            <Upload className="h-4 w-4" /> {uploading ? 'Uploading...' : 'Upload Hero Banner Photo'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => handleImageUpload(e, 'hero_image_url')}
              className="hidden"
            />
          </label>
          <label className="inline-flex items-center gap-2 rounded-xl border border-[#1B5E20]/20 bg-white px-4 py-2.5 text-xs font-bold cursor-pointer">
            <Upload className="h-4 w-4" /> {uploading ? 'Uploading...' : 'Upload Farm Story Photo'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => handleImageUpload(e, 'farm_image_url')}
              className="hidden"
            />
          </label>
        </div>

        <button
          type="submit"
          disabled={saving || uploading}
          className="inline-flex items-center gap-2 rounded-xl bg-[#1B5E20] px-6 py-2.5 text-sm font-bold text-white disabled:opacity-55 cursor-pointer"
        >
          <Save className="h-4 w-4" />
          {saving ? 'Saving...' : 'Save Dairy Information'}
        </button>
      </form>
    </div>
  );
}
