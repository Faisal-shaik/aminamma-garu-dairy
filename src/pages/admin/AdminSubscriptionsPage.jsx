import { useEffect, useMemo, useState } from 'react';
import { CalendarSync, Plus, Check, Pause, Play, XCircle, History, RefreshCw, MessageCircle, Search, X } from 'lucide-react';
import { getTodayIST } from '../../utils/istDate';
import {
  getSubscriptions,
  createSubscription,
  updateSubscriptionState,
  getSubscriptionHistory,
  generateDailyDeliveries,
} from '../../services/dairyOpsService';
import { CustomerSearchSelect } from '../../components/admin/CustomerSearchSelect';
import { normalizeCustomerSearchQuery } from '../../utils/customerSearch';
import { getProducts } from '../../services/catalogService';
import { useToast } from '../../context/ToastContext';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { StatusBadge } from '../../components/common/StatusBadge';
import { formatCurrency, formatDate, formatQuantity, buildWhatsAppUrl, formatDbError } from '../../utils/formatters';
import { canResumeSubscription, SUBSCRIPTION_MODIFIABLE_STATUSES } from '../../utils/subscriptionHelpers';

export function AdminSubscriptionsPage() {
  const { toast } = useToast();
  const [subs, setSubs] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [subSearch, setSubSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [actingId, setActingId] = useState(null);
  const [cancelSubTarget, setCancelSubTarget] = useState(null);
  const [historyModal, setHistoryModal] = useState(null);
  const [generating, setGenerating] = useState(false);

  const [form, setForm] = useState({
    customer_id: '',
    product_id: '',
    milk_type: 'buffalo',
    frequency: 'daily',
    daily_quantity: '1',
    price_per_litre: '',
    delivery_shift: 'morning',
    delivery_address: '',
    area_name: '',
    start_date: getTodayIST(),
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [subData, prodData] = await Promise.all([
        getSubscriptions({ status: statusFilter }),
        getProducts(),
      ]);
      setSubs(subData);
      const milkProds = prodData.filter((p) => p.milk_type !== 'other');
      setProducts(milkProds);
      if (milkProds.length > 0 && !form.product_id) {
        setForm((f) => ({
          ...f,
          product_id: milkProds[0].id,
          milk_type: milkProds[0].milk_type,
          price_per_litre: String(milkProds[0].price_per_unit),
        }));
      }
    } catch (err) {
      toast.error(formatDbError(err, 'Could not load subscriptions.'));
    } finally {
      setLoading(false);
    }
  };

  const filteredSubs = useMemo(() => {
    const q = normalizeCustomerSearchQuery(subSearch);
    if (!q) return subs;
    return subs.filter((sub) =>
      [
        sub.subscription_code,
        sub.customer_id,
        sub.profiles?.full_name,
        sub.profiles?.mobile,
        sub.profiles?.email,
        sub.profiles?.customer_code,
      ].some((v) => v && String(v).toLowerCase().includes(q))
    );
  }, [subs, subSearch]);

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (creating) return;
    if (!form.customer_id) {
      toast.error('Please select a customer.');
      return;
    }
    if (!form.product_id) {
      toast.error('Please add a milk product first before creating a subscription.');
      return;
    }
    const qty = Number(form.daily_quantity);
    const price = Number(form.price_per_litre);
    if (!Number.isFinite(qty) || qty < 0.25 || qty > 20) {
      toast.error('Daily quantity must be between 0.25 L and 20 L.');
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      toast.error('Price per litre must be greater than zero.');
      return;
    }
    setCreating(true);
    try {
      await createSubscription({
        ...form,
        daily_quantity: qty,
        price_per_litre: price,
        status: 'active',
      });
      toast.success('Subscription created and activated!');
      setShowCreate(false);
      loadData();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not create subscription.'));
    } finally {
      setCreating(false);
    }
  };

  const handleAction = async (subscriptionId, action) => {
    if (actingId) return;
    setActingId(subscriptionId);
    try {
      await updateSubscriptionState({ subscriptionId, action });
      toast.success(`Subscription updated (${action})`);
      setCancelSubTarget(null);
      loadData();
    } catch (err) {
      toast.error(formatDbError(err));
    } finally {
      setActingId(null);
    }
  };

  const handleGenerateToday = async () => {
    setGenerating(true);
    try {
      const res = await generateDailyDeliveries(getTodayIST());
      toast.success(
        `Generated ${res.subscription_deliveries_created} subscription deliveries & synced ${res.order_deliveries_synced} orders.`
      );
      if (res.skipped_insufficient_stock > 0) {
        toast.warning(
          `${res.skipped_insufficient_stock} subscription delivery(ies) skipped due to insufficient stock. Check Audit Logs or Inventory.`
        );
      }
      loadData();
    } catch (err) {
      toast.error(formatDbError(err));
    } finally {
      setGenerating(false);
    }
  };

  const openHistory = async (sub) => {
    try {
      const list = await getSubscriptionHistory(sub.id);
      setHistoryModal({ sub, list });
    } catch (err) {
      toast.error(formatDbError(err));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24]">Milk Subscriptions</h1>
          <p className="text-xs sm:text-sm text-[#4A554E]">
            Approve customer requests, pause/resume plans, and generate daily route deliveries.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleGenerateToday}
            disabled={generating}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#B8754B] px-4 py-2 text-xs font-bold text-white hover:bg-[#9E603A] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${generating ? 'animate-spin' : ''}`} />
            Generate Today's Deliveries
          </button>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white cursor-pointer"
          >
            <Plus className="h-4 w-4" /> Create Subscription
          </button>
        </div>
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/15 p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-[#102B24]">Create Customer Subscription</h2>
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <CustomerSearchSelect
                label="Customer *"
                required
                onlySelectable
                autoSelectFirst
                value={form.customer_id}
                onChange={(custId, c) =>
                  setForm((f) => ({
                    ...f,
                    customer_id: custId,
                    delivery_address: c
                      ? [c.house_no, c.street, c.village, c.city].filter(Boolean).join(', ')
                      : f.delivery_address,
                    area_name: c?.village || c?.town || c?.city || '',
                  }))
                }
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Milk Product *</label>
              <select
                value={form.product_id}
                onChange={(e) => {
                  const p = products.find((x) => x.id === e.target.value);
                  setForm((f) => ({
                    ...f,
                    product_id: e.target.value,
                    milk_type: p?.milk_type || f.milk_type,
                    price_per_litre: p ? String(p.price_per_unit) : f.price_per_litre,
                  }));
                }}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({formatCurrency(p.price_per_unit)}/L)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Plan Frequency</label>
              <select
                value={form.frequency}
                onChange={(e) => setForm((f) => ({ ...f, frequency: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Daily Quantity (L) *</label>
              <input
                type="number"
                step="0.25"
                min="0.25"
                max="20"
                required
                value={form.daily_quantity}
                onChange={(e) => setForm((f) => ({ ...f, daily_quantity: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Price / Litre (₹) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={form.price_per_litre}
                onChange={(e) => setForm((f) => ({ ...f, price_per_litre: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Delivery Shift</label>
              <select
                value={form.delivery_shift}
                onChange={(e) => setForm((f) => ({ ...f, delivery_shift: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              >
                <option value="morning">Morning</option>
                <option value="evening">Evening</option>
                <option value="both">Both</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Start Date</label>
              <input
                type="date"
                value={form.start_date}
                onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Area / Route</label>
              <input
                type="text"
                value={form.area_name}
                onChange={(e) => setForm((f) => ({ ...f, area_name: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Delivery Address *</label>
              <input
                type="text"
                required
                value={form.delivery_address}
                onChange={(e) => setForm((f) => ({ ...f, delivery_address: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={creating}
            className="rounded-xl bg-[#173D32] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-55 cursor-pointer"
          >
            {creating ? 'Activating...' : 'Activate Subscription'}
          </button>
        </form>
      )}

      {/* Filter Pills + Customer Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {['all', 'pending_approval', 'active', 'paused', 'cancelled'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold capitalize cursor-pointer ${
                statusFilter === st
                  ? 'bg-[#173D32] text-white'
                  : 'bg-white border border-[#173D32]/15 text-[#102B24]'
              }`}
            >
              {st.replace('_', ' ')}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="h-4 w-4 text-[#4A554E] absolute left-3 top-2.5" />
          <input
            type="text"
            value={subSearch}
            onChange={(e) => setSubSearch(e.target.value)}
            placeholder="Search customer name, mobile, email, ID..."
            aria-label="Search subscriptions by customer"
            className="w-full rounded-xl border border-gray-200 bg-white pl-9 pr-8 py-2 text-xs sm:text-sm"
          />
          {subSearch && (
            <button
              type="button"
              onClick={() => setSubSearch('')}
              aria-label="Clear subscription search"
              className="absolute right-2.5 top-2.5 text-[#4A554E] hover:text-[#102B24] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <LoadingSpinner />
      ) : filteredSubs.length === 0 ? (
        <EmptyState icon={CalendarSync} title="No subscriptions found" description="Create a subscription, adjust search, or switch filter." />
      ) : (
        <div className="space-y-3">
          {filteredSubs.map((sub) => (
            <div key={sub.id} className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-[#173D32]">{sub.subscription_code}</span>
                  <StatusBadge status={sub.status} />
                </div>
                <p className="font-display font-bold text-[#102B24]">
                  {sub.profiles?.full_name} ({sub.profiles?.mobile})
                </p>
                <p className="text-xs text-[#4A554E] capitalize">
                  {sub.milk_type} Milk · {formatQuantity(sub.daily_quantity, 'litre')} · {sub.delivery_shift} shift · {sub.frequency} · Since {formatDate(sub.start_date)}
                </p>
                <p className="text-xs text-[#4A554E]">Address: {sub.delivery_address}</p>
                {sub.status === 'active' && sub.paused_from && (
                  <p className="text-xs font-semibold text-amber-800">
                    Scheduled Pause: {formatDate(sub.paused_from)}
                    {sub.paused_until ? ` to ${formatDate(sub.paused_until)}` : ' onwards'}
                  </p>
                )}
                {sub.scheduled_cancel_date && sub.status !== 'cancelled' && (
                  <p className="text-xs font-semibold text-red-700">
                    Scheduled Cancel: {formatDate(sub.scheduled_cancel_date)}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {sub.status === 'pending_approval' && (
                  <button
                    type="button"
                    disabled={actingId === sub.id}
                    onClick={() => handleAction(sub.id, 'approve')}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#173D32] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" /> Approve
                  </button>
                )}
                {sub.status === 'active' && (
                  <button
                    type="button"
                    disabled={actingId === sub.id}
                    onClick={() => handleAction(sub.id, 'pause')}
                    className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 disabled:opacity-50 cursor-pointer"
                  >
                    <Pause className="h-3.5 w-3.5" /> Pause
                  </button>
                )}
                {canResumeSubscription(sub) && (
                  <button
                    type="button"
                    disabled={actingId === sub.id}
                    onClick={() => handleAction(sub.id, 'resume')}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#173D32] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" /> Resume
                  </button>
                )}
                {SUBSCRIPTION_MODIFIABLE_STATUSES.includes(sub.status) && (
                  <button
                    type="button"
                    disabled={actingId === sub.id}
                    onClick={() => setCancelSubTarget(sub)}
                    className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 disabled:opacity-50 cursor-pointer"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Cancel
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openHistory(sub)}
                  className="inline-flex items-center gap-1 rounded-xl border border-gray-200 px-3 py-1.5 text-xs font-semibold text-[#102B24] cursor-pointer"
                >
                  <History className="h-3.5 w-3.5" /> History
                </button>
                {sub.profiles?.mobile && sub.profiles.mobile !== 'DELETED' && (
                  <a
                    href={buildWhatsAppUrl(
                      sub.profiles.mobile,
                      `Namaste ${sub.profiles.full_name}, your Aminamma Gari Dairy subscription (${sub.subscription_code}) for ${formatQuantity(sub.daily_quantity, 'litre')} ${sub.milk_type} milk (${sub.delivery_shift} shift) is currently ${sub.status.toUpperCase()}.`
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-xl bg-[#25D366] px-3 py-1.5 text-xs font-bold text-white"
                  >
                    <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {historyModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-lg font-bold text-[#102B24] min-w-0 break-all">
                History: {historyModal.sub.subscription_code}
              </h3>
              <button
                type="button"
                onClick={() => setHistoryModal(null)}
                className="px-3 py-1.5 rounded-xl hover:bg-gray-100 text-xs font-bold text-[#4A554E] shrink-0 cursor-pointer"
              >
                Close
              </button>
            </div>
            {historyModal.list.length === 0 ? (
              <p className="text-xs text-[#4A554E]">No changes recorded yet.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {historyModal.list.map((h) => (
                  <div key={h.id} className="rounded-xl bg-[#F8F5EC] p-3 text-xs">
                    <p className="font-bold text-[#102B24] capitalize">{h.change_type.replace(/_/g, ' ')}</p>
                    <p className="text-[#4A554E]">Effective: {formatDate(h.effective_date)}</p>
                    {h.notes && <p className="text-[#4A554E] mt-0.5">{h.notes}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(cancelSubTarget)}
        title="Cancel Subscription?"
        message={`Permanently cancel ${cancelSubTarget?.subscription_code || 'this subscription'} for ${cancelSubTarget?.profiles?.full_name || 'customer'}?`}
        confirmLabel="Cancel Subscription"
        variant="danger"
        loading={Boolean(actingId)}
        onCancel={() => setCancelSubTarget(null)}
        onConfirm={() => handleAction(cancelSubTarget.id, 'cancel')}
      />
    </div>
  );
}
