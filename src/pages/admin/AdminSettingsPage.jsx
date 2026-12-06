import { useState, useEffect } from 'react';
import { Save, RefreshCw } from 'lucide-react';
import { getTodayIST } from '../../utils/istDate';
import { useDairySettings } from '../../context/DairySettingsContext';
import { useToast } from '../../context/ToastContext';
import { updateDairySettings } from '../../services/financeService';
import { generateDailyDeliveries } from '../../services/dairyOpsService';
import { formatDbError } from '../../utils/formatters';
import { PRODUCTION_APP_URL, validateQrTargetUrl } from '../../utils/qrConfig';

export function AdminSettingsPage() {
  const { settings, refreshSettings } = useDairySettings();
  const { toast } = useToast();
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);
  const [runningCron, setRunningCron] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!settings.id) {
      toast.error('Dairy settings record is not loaded yet. Please refresh the page.');
      return;
    }
    const cleanPublicUrl = String(form.public_app_url || '').trim();
    if (cleanPublicUrl) {
      const check = validateQrTargetUrl(cleanPublicUrl);
      if (!check.valid) {
        toast.error(check.reason);
        return;
      }
    }
    setSaving(true);
    try {
      await updateDairySettings(settings.id, {
        default_delivery_charge: Number(form.default_delivery_charge || 0),
        free_delivery_threshold: Number(form.free_delivery_threshold || 0),
        morning_shift_label: form.morning_shift_label,
        evening_shift_label: form.evening_shift_label,
        public_app_url: cleanPublicUrl,
        show_stock_to_customers: Boolean(form.show_stock_to_customers),
      });
      await refreshSettings();
      toast.success('Operational settings saved!');
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save settings.'));
    } finally {
      setSaving(false);
    }
  };

  const handleRunSubscriptionSync = async () => {
    setRunningCron(true);
    try {
      const res = await generateDailyDeliveries(getTodayIST());
      toast.success(
        `Idempotent sync complete: ${res.subscription_deliveries_created} new subscription deliveries, ${res.order_deliveries_synced} orders.`
      );
      if (res.skipped_insufficient_stock > 0) {
        toast.warning(
          `${res.skipped_insufficient_stock} subscription delivery(ies) skipped due to insufficient stock.`
        );
      }
    } catch (err) {
      toast.error(formatDbError(err, 'Could not sync daily deliveries.'));
    } finally {
      setRunningCron(false);
    }
  };

  const inputCls = 'w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm';

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">Dairy Settings</h1>

      <form onSubmit={handleSave} className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-6 space-y-4">
        <h2 className="font-display text-lg font-bold text-[#143D18]">Delivery, Pricing & Storefront Controls</h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1">Default Delivery Charge (₹)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={form.default_delivery_charge ?? 0}
              onChange={(e) => setForm((f) => ({ ...f, default_delivery_charge: e.target.value }))}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Free Delivery Order Threshold (₹, 0 = disabled)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={form.free_delivery_threshold ?? 0}
              onChange={(e) => setForm((f) => ({ ...f, free_delivery_threshold: e.target.value }))}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Morning Shift Hours</label>
            <input
              value={form.morning_shift_label || ''}
              onChange={(e) => setForm((f) => ({ ...f, morning_shift_label: e.target.value }))}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Evening Shift Hours</label>
            <input
              value={form.evening_shift_label || ''}
              onChange={(e) => setForm((f) => ({ ...f, evening_shift_label: e.target.value }))}
              className={inputCls}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold mb-1">Deployed Public App URL (for QR Code)</label>
            <input
              type="url"
              placeholder={PRODUCTION_APP_URL}
              value={form.public_app_url || ''}
              onChange={(e) => setForm((f) => ({ ...f, public_app_url: e.target.value }))}
              className={inputCls}
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs font-semibold">
          <input
            type="checkbox"
            checked={Boolean(form.show_stock_to_customers)}
            onChange={(e) => setForm((f) => ({ ...f, show_stock_to_customers: e.target.checked }))}
          />
          Display available stock quantities to customers on product cards
        </label>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-[#1B5E20] px-6 py-2.5 text-sm font-bold text-white cursor-pointer"
        >
          <Save className="h-4 w-4" />
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </form>

      {/* Server-side Subscription Delivery Generation */}
      <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-6 space-y-3">
        <h2 className="font-display text-lg font-bold text-[#143D18]">
          Server-Side Subscription Delivery Scheduler
        </h2>
        <p className="text-xs sm:text-sm text-[#5A645A]">
          Daily deliveries are generated via the idempotent <code className="bg-[#FAF6EE] px-1.5 py-0.5 rounded">generate_daily_deliveries</code> PostgreSQL RPC and the <code className="bg-[#FAF6EE] px-1.5 py-0.5 rounded">supabase/functions/generate-daily-deliveries</code> Edge Function (schedule via Supabase Cron / pg_cron so it runs automatically without any user browser open).
        </p>
        <button
          type="button"
          onClick={handleRunSubscriptionSync}
          disabled={runningCron}
          className="inline-flex items-center gap-2 rounded-xl bg-[#F6C945] px-5 py-2.5 text-xs font-bold text-[#143D18] cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${runningCron ? 'animate-spin' : ''}`} />
          Run Idempotent Sync for Today
        </button>
      </div>
    </div>
  );
}
