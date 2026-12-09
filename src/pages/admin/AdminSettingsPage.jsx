import { useState, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Save,
  RefreshCw,
  Mail,
  ShieldCheck,
  Clock,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { getTodayIST } from '../../utils/istDate';
import { useAuth } from '../../context/AuthContext';
import { useDairySettings } from '../../context/DairySettingsContext';
import { useToast } from '../../context/ToastContext';
import { updateDairySettings } from '../../services/financeService';
import { generateDailyDeliveries } from '../../services/dairyOpsService';
import { formatDbError } from '../../utils/formatters';
import { formatAuthError, normalizeEmail } from '../../utils/authHelpers';
import {
  assertAdminEmailChangeAuthorized,
  parseAuthRedirectOutcome,
  resolveAdminEmailRedirectUrl,
  validateAdminEmailChange,
} from '../../utils/adminEmailChange';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { AdminSocialLinksSection } from '../../components/admin/AdminSocialLinksSection';
import { PRODUCTION_APP_URL, validateQrTargetUrl } from '../../utils/qrConfig';

export function AdminSettingsPage() {
  const { user, profile, updateAdminEmail, refreshAuthSession } = useAuth();
  const { settings, refreshSettings } = useDairySettings();
  const { toast } = useToast();
  const location = useLocation();
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);
  const [runningCron, setRunningCron] = useState(false);

  const [newEmail, setNewEmail] = useState('');
  const [confirmEmail, setConfirmEmail] = useState('');
  const [pendingSubmitEmail, setPendingSubmitEmail] = useState('');
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [updatingEmail, setUpdatingEmail] = useState(false);
  const [refreshingEmailState, setRefreshingEmailState] = useState(false);
  const [emailStatusBanner, setEmailStatusBanner] = useState(null);
  const emailSubmitLockRef = useRef(false);
  const previousAuthEmailRef = useRef(normalizeEmail(user?.email || ''));

  const currentAuthEmail = normalizeEmail(user?.email || '');
  const pendingAuthNewEmail = normalizeEmail(user?.new_email || '');
  const adminAuthCheck = assertAdminEmailChangeAuthorized({ user, profile });
  const isProfileEmailSynced =
    Boolean(currentAuthEmail) && normalizeEmail(profile?.email || '') === currentAuthEmail;

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    if (!currentAuthEmail) return;
    const prevEmail = previousAuthEmailRef.current;
    if (prevEmail && prevEmail !== currentAuthEmail && !pendingAuthNewEmail) {
      setEmailStatusBanner({
        type: 'success',
        title: 'Admin Login Email Verified',
        message: `Your login email is now ${currentAuthEmail} and your admin profile has been synchronized.`,
      });
      toast.success(`Admin login email verified: ${currentAuthEmail}`);
      setNewEmail('');
      setConfirmEmail('');
    }
    previousAuthEmailRef.current = currentAuthEmail;
  }, [currentAuthEmail, pendingAuthNewEmail, toast]);

  useEffect(() => {
    const search = location.search || (typeof window !== 'undefined' ? window.location.search : '');
    const hash = location.hash || (typeof window !== 'undefined' ? window.location.hash : '');
    const parsed = parseAuthRedirectOutcome({ search, hash });
    if (parsed.type === 'none') return;

    if (parsed.type === 'error') {
      setEmailStatusBanner({
        type: 'error',
        title: 'Verification Link Invalid or Expired',
        message: parsed.message,
      });
      toast.error(parsed.message);
      return;
    }

    if (parsed.type === 'notice') {
      setEmailStatusBanner({
        type: 'pending',
        title: 'Verification Step Recorded',
        message: parsed.message,
      });
    }

    if (parsed.shouldRefreshSession) {
      refreshAuthSession()
        .then(({ user: refreshedUser }) => {
          const refreshedEmail = normalizeEmail(refreshedUser?.email || '');
          const refreshedPending = normalizeEmail(refreshedUser?.new_email || '');
          if (refreshedEmail && !refreshedPending && parsed.type === 'callback') {
            setEmailStatusBanner({
              type: 'success',
              title: 'Admin Login Email Verified',
              message: `Your administrator login email is ${refreshedEmail}.`,
            });
          }
        })
        .catch((err) => {
          const msg = formatAuthError(err, 'Session refresh required. Please sign in again on Admin Login.');
          setEmailStatusBanner({
            type: 'error',
            title: 'Session Check Failed',
            message: msg,
          });
        });
    }
  }, [location.search, location.hash, refreshAuthSession, toast]);

  const handleRequestEmailChange = (e) => {
    e.preventDefault();
    if (emailSubmitLockRef.current || updatingEmail) return;

    if (!adminAuthCheck.authorized) {
      toast.error(adminAuthCheck.reason);
      return;
    }

    const validation = validateAdminEmailChange({
      currentEmail: user?.email || '',
      newEmail,
      confirmEmail,
    });
    if (!validation.valid) {
      toast.error(validation.reason);
      return;
    }

    setPendingSubmitEmail(validation.newEmail);
    setConfirmDialogOpen(true);
  };

  const handleConfirmEmailChange = async () => {
    if (emailSubmitLockRef.current || updatingEmail) return;
    emailSubmitLockRef.current = true;
    setUpdatingEmail(true);
    try {
      const runtimeOrigin = typeof window !== 'undefined' ? window.location.origin : '';
      const redirectTo = resolveAdminEmailRedirectUrl({
        path: '/admin/settings',
        runtimeOrigin,
        publicAppUrl: settings?.public_app_url,
        envAppUrl: import.meta.env.VITE_APP_URL || '',
      });

      const outcome = await updateAdminEmail({
        newEmail: pendingSubmitEmail,
        confirmEmail: pendingSubmitEmail,
        redirectTo,
      });

      setConfirmDialogOpen(false);
      setPendingSubmitEmail('');

      if (outcome.status === 'updated') {
        setNewEmail('');
        setConfirmEmail('');
        setEmailStatusBanner({
          type: 'success',
          title: 'Admin Login Email Updated',
          message: outcome.message,
        });
        toast.success(outcome.message);
      } else {
        setEmailStatusBanner({
          type: 'pending',
          title: 'Email Verification Required',
          message: outcome.message,
        });
        toast.success('Verification email sent. Your current login email remains active until verified.');
      }
    } catch (err) {
      setConfirmDialogOpen(false);
      const msg = formatAuthError(err, 'Could not change administrator email.');
      setEmailStatusBanner({
        type: 'error',
        title: 'Email Change Failed',
        message: msg,
      });
      toast.error(msg);
    } finally {
      emailSubmitLockRef.current = false;
      setUpdatingEmail(false);
    }
  };

  const handleRefreshEmailStatus = async () => {
    if (refreshingEmailState) return;
    setRefreshingEmailState(true);
    try {
      const { user: latestUser } = await refreshAuthSession();
      const latestEmail = normalizeEmail(latestUser?.email || '');
      const stillPending = normalizeEmail(latestUser?.new_email || '');
      if (stillPending) {
        setEmailStatusBanner({
          type: 'pending',
          title: 'Verification Still Pending',
          message: `Waiting for confirmation of ${stillPending}. Please check your new email inbox (and current email inbox if double confirmation is enabled), then refresh again.`,
        });
        toast.info('Email verification is still pending.');
      } else if (latestEmail) {
        setEmailStatusBanner({
          type: 'success',
          title: 'Authenticated Email Verified',
          message: `Current login email ${latestEmail} is active and synchronized with your admin profile.`,
        });
        toast.success(`Verified email: ${latestEmail}`);
      }
    } catch (err) {
      const msg = formatAuthError(
        err,
        'Could not refresh verification status. If your session expired, please sign in again on Admin Login.'
      );
      setEmailStatusBanner({
        type: 'error',
        title: 'Verification Status Check Failed',
        message: msg,
      });
      toast.error(msg);
    } finally {
      setRefreshingEmailState(false);
    }
  };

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
      <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24]">Dairy Settings</h1>

      <form onSubmit={handleSave} className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-6 space-y-4">
        <h2 className="font-display text-lg font-bold text-[#102B24]">Delivery, Pricing & Storefront Controls</h2>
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
          className="inline-flex items-center gap-2 rounded-xl bg-[#173D32] px-6 py-2.5 text-sm font-bold text-white cursor-pointer"
        >
          <Save className="h-4 w-4" />
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </form>

      {/* Server-side Subscription Delivery Generation */}
      <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-6 space-y-3">
        <h2 className="font-display text-lg font-bold text-[#102B24]">
          Server-Side Subscription Delivery Scheduler
        </h2>
        <p className="text-xs sm:text-sm text-[#4A554E] leading-relaxed">
          Daily deliveries are generated via the idempotent <code className="bg-[#F8F5EC] px-1.5 py-0.5 rounded break-all">generate_daily_deliveries</code> PostgreSQL RPC and the <code className="bg-[#F8F5EC] px-1.5 py-0.5 rounded break-all">supabase/functions/generate-daily-deliveries</code> Edge Function (schedule via Supabase Cron / pg_cron so it runs automatically without any user browser open).
        </p>
        <button
          type="button"
          onClick={handleRunSubscriptionSync}
          disabled={runningCron}
          className="inline-flex items-center gap-2 rounded-xl bg-[#B8754B] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#9E603A] cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${runningCron ? 'animate-spin' : ''}`} />
          Run Idempotent Sync for Today
        </button>
      </div>

      {/* Social Media & Business Links */}
      <AdminSocialLinksSection />

      {/* Admin Account Settings */}
      <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-[#102B24]">Admin Account Settings</h2>
            <p className="text-xs sm:text-sm text-[#4A554E] mt-0.5">
              Securely update the Supabase Auth login email for your active administrator account.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#DCE7D9] px-3 py-1 text-xs font-semibold text-[#102B24]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#173D32]" />
            {adminAuthCheck.authorized ? 'Active Administrator' : 'Restricted'}
          </span>
        </div>

        <div className="rounded-2xl bg-[#F8F5EC] border border-[#173D32]/10 p-4 space-y-2">
          <label htmlFor="current-admin-email" className="block text-xs font-semibold text-[#102B24]">
            Current Login Email (Authenticated Session)
          </label>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="relative flex-1">
              <Mail className="h-4 w-4 text-[#4A554E] absolute left-3.5 top-2.5" />
              <input
                id="current-admin-email"
                type="email"
                readOnly
                value={currentAuthEmail || 'Not available'}
                className="w-full rounded-xl border border-gray-200 bg-gray-50 pl-10 pr-4 py-2 text-sm font-medium text-[#102B24] cursor-not-allowed"
              />
            </div>
            <button
              type="button"
              onClick={handleRefreshEmailStatus}
              disabled={refreshingEmailState}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2 text-xs font-semibold text-[#102B24] hover:bg-[#DCE7D9]/50 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshingEmailState ? 'animate-spin' : ''}`} />
              {refreshingEmailState ? 'Checking...' : 'Refresh Status'}
            </button>
          </div>
          <p className="text-[11px] text-[#4A554E]">
            Profile synchronization:{' '}
            <strong className="text-[#102B24]">
              {isProfileEmailSynced
                ? 'Matched with authenticated login email'
                : 'Will synchronize automatically once Auth email is verified'}
            </strong>
          </p>
        </div>

        {pendingAuthNewEmail && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs sm:text-sm text-amber-900 space-y-1.5 break-words">
            <div className="flex items-center gap-2 font-bold">
              <Clock className="h-4 w-4 text-amber-700 shrink-0" />
              <span>Verification Pending for {pendingAuthNewEmail}</span>
            </div>
            <p className="text-amber-800 leading-relaxed">
              Your current login email (<strong>{currentAuthEmail}</strong>) remains active until verification is completed. Please open the confirmation link sent to <strong>{pendingAuthNewEmail}</strong> (and to <strong>{currentAuthEmail}</strong> if Supabase double confirmation is enabled), then click <strong>Refresh Status</strong> or sign in again if prompted for reauthentication.
            </p>
          </div>
        )}

        {emailStatusBanner && (
          <div
            className={`rounded-2xl border p-4 text-xs sm:text-sm space-y-1 ${
              emailStatusBanner.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : emailStatusBanner.type === 'error'
                  ? 'border-red-200 bg-red-50 text-red-900'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            <div className="flex items-center gap-2 font-bold">
              {emailStatusBanner.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
              ) : emailStatusBanner.type === 'error' ? (
                <AlertTriangle className="h-4 w-4 text-red-700 shrink-0" />
              ) : (
                <Clock className="h-4 w-4 text-amber-700 shrink-0" />
              )}
              <span>{emailStatusBanner.title}</span>
            </div>
            <p className="leading-relaxed">{emailStatusBanner.message}</p>
          </div>
        )}

        <form onSubmit={handleRequestEmailChange} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="admin-new-email" className="block text-xs font-semibold mb-1">
                New Email Address
              </label>
              <input
                id="admin-new-email"
                type="email"
                required
                autoComplete="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="new-admin@yourdomain.com"
                disabled={!adminAuthCheck.authorized || updatingEmail}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="admin-confirm-email" className="block text-xs font-semibold mb-1">
                Confirm New Email Address
              </label>
              <input
                id="admin-confirm-email"
                type="email"
                required
                autoComplete="email"
                value={confirmEmail}
                onChange={(e) => setConfirmEmail(e.target.value)}
                placeholder="new-admin@yourdomain.com"
                disabled={!adminAuthCheck.authorized || updatingEmail}
                className={inputCls}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-[#4A554E]">
              Requires email confirmation. Admin role, UUID, orders, customers, and billing records remain unchanged.
            </p>
            <button
              type="submit"
              disabled={!adminAuthCheck.authorized || updatingEmail}
              className="inline-flex items-center gap-2 rounded-xl bg-[#173D32] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#102B24] disabled:opacity-60 cursor-pointer"
            >
              <Mail className="h-4 w-4" />
              {updatingEmail ? 'Sending Verification...' : 'Change Email'}
            </button>
          </div>
        </form>
      </div>

      <ConfirmDialog
        open={confirmDialogOpen}
        title="Confirm Admin Login Email Change"
        message={`Send a Supabase Auth verification link to change your admin login email from "${currentAuthEmail}" to "${pendingSubmitEmail}"? Your current email stays active until verification completes.`}
        confirmLabel="Send Verification Link"
        cancelLabel="Cancel"
        variant="primary"
        loading={updatingEmail}
        onConfirm={handleConfirmEmailChange}
        onCancel={() => {
          if (!updatingEmail) {
            setConfirmDialogOpen(false);
            setPendingSubmitEmail('');
          }
        }}
      />
    </div>
  );
}
