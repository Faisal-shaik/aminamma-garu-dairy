import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  User,
  MapPin,
  Package,
  CalendarSync,
  CalendarDays,
  Receipt,
  CreditCard,
  Wallet,
  Phone,
  Download,
  Pause,
  Play,
  SkipForward,
  Pencil,
  XCircle,
  Plus,
  Trash2,
  MessageCircle,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useLanguage } from '../../context/LanguageContext';
import { useDairySettings } from '../../context/DairySettingsContext';
import { getCustomerOrders } from '../../services/orderService';
import {
  getSubscriptions,
  getSubscriptionDeliveries,
  updateSubscriptionState,
} from '../../services/dairyOpsService';
import {
  getCustomerAddresses,
  saveAddress,
  deleteAddress,
  updateOwnProfile,
  deleteCustomerAccount,
  getInvoices,
  getPayments,
  getCustomerOutstandingBalance,
} from '../../services/financeService';
import { StatusBadge } from '../../components/common/StatusBadge';
import { OrderTimeline } from '../../components/orders/OrderTimeline';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { SocialBusinessLinks } from '../../components/common/SocialBusinessLinks';
import { generateInvoicePdf, generatePaymentReceiptPdf } from '../../utils/invoicePdf';
import {
  formatCurrency,
  formatDate,
  formatQuantity,
  buildWhatsAppUrl,
  formatDbError,
} from '../../utils/formatters';
import {
  getTodayIST,
  getEarliestCustomerChangeDateIST,
  formatShortDateIST,
} from '../../utils/istDate';
import {
  SUBSCRIPTION_MODIFIABLE_STATUSES,
  formatSavedAddress,
  canResumeSubscription,
  assertSubscriptionOwnership,
  evaluateSkipTomorrow,
  validatePauseDates,
  validateSubscriptionAddress,
} from '../../utils/subscriptionHelpers';
import {
  DAIRY_COORDINATES,
  SELLING_LOCATION_COORDINATES,
  buildTelUrl,
  getMergedContactNumbers,
  getPrimaryWhatsAppNumber,
  getDirectionsUrl,
} from '../../utils/dairyContact';

export function CustomerAccountPage() {
  const { profile, user, refreshProfile, signOut } = useAuth();
  const { toast } = useToast();
  const { t } = useLanguage();
  const { settings } = useDairySettings();
  const location = useLocation();
  const navigate = useNavigate();

  const currentTab = location.pathname.split('/')[2] || 'profile';

  const [loading, setLoading] = useState(true);
  const [orders, setOrders] = useState([]);
  const [subscriptions, setSubscriptions] = useState([]);
  const [deliveries, setDeliveries] = useState([]);
  const [addresses, setAddresses] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [payments, setPayments] = useState([]);
  const [balance, setBalance] = useState(0);

  // Profile edit state
  const [profileForm, setProfileForm] = useState({});
  const [savingProfile, setSavingProfile] = useState(false);

  // New Address form
  const [showAddrForm, setShowAddrForm] = useState(false);
  const [savingAddr, setSavingAddr] = useState(false);
  const [addrForm, setAddrForm] = useState({
    label: 'Home',
    full_name: '',
    mobile: '',
    house_no: '',
    street: '',
    village: '',
    city: '',
    district: '',
    state: 'Andhra Pradesh',
    pincode: '',
    landmark: '',
    is_default: true,
  });

  // Subscription action confirm & inline editors
  const [subConfirm, setSubConfirm] = useState(null);
  const [subBusyId, setSubBusyId] = useState(null);
  const [qtyEdit, setQtyEdit] = useState({});
  const [pausePanelId, setPausePanelId] = useState(null);
  const [pauseRange, setPauseRange] = useState({ from: '', until: '' });
  const [addressPanelId, setAddressPanelId] = useState(null);
  const [addressInput, setAddressInput] = useState('');

  // Delete account & profile submit locks
  const profileLockRef = useRef(false);
  const deleteAccountLockRef = useRef(false);

  // Account deletion confirm modal
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Address delete confirm modal
  const [addrDeleteTarget, setAddrDeleteTarget] = useState(null);
  const [deletingAddr, setDeletingAddr] = useState(false);

  const loadAll = useCallback(async () => {
    if (!profile?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [ords, subs, dels, addrs, invs, pays, bal] = await Promise.all([
        getCustomerOrders(profile.id),
        getSubscriptions({ customerId: profile.id }),
        getSubscriptionDeliveries({ customerId: profile.id }),
        getCustomerAddresses(profile.id),
        getInvoices({ customerId: profile.id }),
        getPayments({ customerId: profile.id }),
        getCustomerOutstandingBalance(profile.id),
      ]);
      setOrders(ords);
      setSubscriptions(subs);
      setDeliveries(dels);
      setAddresses(addrs);
      setInvoices(invs);
      setPayments(pays);
      setBalance(bal);
      setProfileForm({
        id: profile.id,
        full_name: profile.full_name || '',
        mobile: profile.mobile || '',
        alt_mobile: profile.alt_mobile || '',
        email: profile.email || user?.email || '',
        house_no: profile.house_no || '',
        street: profile.street || '',
        village: profile.village || '',
        town: profile.town || '',
        city: profile.city || '',
        district: profile.district || '',
        state: profile.state || 'Andhra Pradesh',
        pincode: profile.pincode || '',
        landmark: profile.landmark || '',
      });
    } catch (err) {
      console.error(err);
      toast.error(formatDbError(err, 'Could not load account data.'));
    } finally {
      setLoading(false);
    }
  }, [profile?.id, user?.email, toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (profileLockRef.current || savingProfile) return;
    if (!profile?.id) {
      toast.error('Profile is still loading. Please refresh the page and try again.');
      return;
    }
    const mobileTrimmed = String(profileForm.mobile || '').trim();
    if (!/^[0-9]{10}$/.test(mobileTrimmed)) {
      toast.error('Please enter a valid 10-digit mobile number.');
      return;
    }
    const altTrimmed = String(profileForm.alt_mobile || '').trim();
    if (altTrimmed && !/^[0-9]{10}$/.test(altTrimmed)) {
      toast.error('Alternative mobile number must be 10 digits.');
      return;
    }
    const pinTrimmed = String(profileForm.pincode || '').trim();
    if (pinTrimmed && !/^[0-9]{6}$/.test(pinTrimmed)) {
      toast.error('Pincode must be 6 digits.');
      return;
    }
    profileLockRef.current = true;
    setSavingProfile(true);
    try {
      await updateOwnProfile(profile.id, profileForm);
      await refreshProfile();
      toast.success('Profile updated!');
    } catch (err) {
      toast.error(formatDbError(err, 'Could not update profile'));
    } finally {
      profileLockRef.current = false;
      setSavingProfile(false);
    }
  };

  const handleSaveAddress = async (e) => {
    e.preventDefault();
    if (savingAddr) return;
    if (!profile?.id) {
      toast.error('Profile is still loading. Please refresh the page and try again.');
      return;
    }
    const trimmedPincode = String(addrForm.pincode || '').trim();
    if (!/^[0-9]{6}$/.test(trimmedPincode)) {
      toast.error('Please enter a valid 6-digit pincode.');
      return;
    }
    const contactMobile = String(addrForm.mobile || profile.mobile || '').trim();
    if (contactMobile && !/^[0-9]{10}$/.test(contactMobile)) {
      toast.error('Please enter a valid 10-digit mobile number.');
      return;
    }
    setSavingAddr(true);
    try {
      await saveAddress({
        ...addrForm,
        pincode: trimmedPincode,
        profile_id: profile.id,
        full_name: addrForm.full_name || profile.full_name,
        mobile: contactMobile,
      });
      toast.success('Delivery address saved!');
      setShowAddrForm(false);
      setAddrForm({
        label: 'Home',
        full_name: '',
        mobile: '',
        house_no: '',
        street: '',
        village: '',
        city: '',
        district: '',
        state: 'Andhra Pradesh',
        pincode: '',
        landmark: '',
        is_default: true,
      });
      loadAll();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save address'));
    } finally {
      setSavingAddr(false);
    }
  };

  const handleDeleteAddress = async () => {
    if (!addrDeleteTarget) return;
    setDeletingAddr(true);
    try {
      await deleteAddress(addrDeleteTarget.id);
      toast.success('Address removed');
      setAddrDeleteTarget(null);
      loadAll();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not remove address'));
    } finally {
      setDeletingAddr(false);
    }
  };

  const handleSubAction = async (
    subscriptionId,
    action,
    extra = {},
    successMessage = null
  ) => {
    const targetSub = subscriptions.find((s) => s.id === subscriptionId);
    setSubBusyId(subscriptionId);
    try {
      if (targetSub) {
        assertSubscriptionOwnership(targetSub, profile?.id);
      }
      await updateSubscriptionState({ subscriptionId, action, ...extra });
      toast.success(successMessage || `Subscription ${action.replace('_', ' ')} completed.`);
      setSubConfirm(null);
      setPausePanelId(null);
      setAddressPanelId(null);
      if (action === 'update_quantity') {
        setQtyEdit((prev) => ({ ...prev, [subscriptionId]: '' }));
      }
      await loadAll();
    } catch (err) {
      toast.error(formatDbError(err, 'Subscription update failed'));
    } finally {
      setSubBusyId(null);
    }
  };

  const handleSkipTomorrow = (sub) => {
    const check = evaluateSkipTomorrow(sub, deliveries);
    if (!check.allowed) {
      toast.error(check.reason);
      return;
    }
    setPausePanelId(null);
    setAddressPanelId(null);
    setSubConfirm({
      id: sub.id,
      action: 'pause',
      title: "Skip Tomorrow's Delivery?",
      confirmLabel: 'Skip Tomorrow',
      message: `Skip your milk delivery on ${formatShortDateIST(check.tomorrowIST)} (${formatDate(
        check.tomorrowIST
      )})? You will not be billed for that day, and deliveries will automatically resume afterward.`,
      extra: {
        effectiveDate: check.tomorrowIST,
        pausedUntil: check.tomorrowIST,
        notes: `Customer skipped delivery for ${check.tomorrowIST}`,
      },
      successMessage: `Tomorrow's delivery (${formatShortDateIST(check.tomorrowIST)}) skipped.`,
    });
  };

  const togglePausePanel = (sub) => {
    const earliest = getEarliestCustomerChangeDateIST();
    setAddressPanelId(null);
    setPausePanelId((prev) => (prev === sub.id ? null : sub.id));
    setPauseRange({ from: earliest, until: earliest });
  };

  const handlePauseSubmit = async (e, sub) => {
    e.preventDefault();
    const check = validatePauseDates(sub, pauseRange.from, pauseRange.until);
    if (!check.allowed) {
      toast.error(check.reason);
      return;
    }
    await handleSubAction(
      sub.id,
      'pause',
      {
        effectiveDate: check.pausedFrom,
        pausedUntil: check.pausedUntil,
        notes: `Customer paused subscription from ${check.pausedFrom} to ${check.pausedUntil}`,
      },
      `Subscription paused from ${formatDate(check.pausedFrom)} to ${formatDate(check.pausedUntil)}.`
    );
  };

  const toggleAddressPanel = (sub) => {
    setPausePanelId(null);
    setAddressPanelId((prev) => (prev === sub.id ? null : sub.id));
    setAddressInput(sub.delivery_address || '');
  };

  const handleAddressSubmit = async (e, sub) => {
    e.preventDefault();
    const check = validateSubscriptionAddress(addressInput, sub.delivery_address);
    if (!check.allowed) {
      toast.error(check.reason);
      return;
    }
    await handleSubAction(
      sub.id,
      'update_address',
      {
        effectiveDate: getTodayIST(),
        newAddress: check.address,
      },
      'Subscription delivery address updated.'
    );
  };

  const handleDeleteOwnAccount = async (e) => {
    e.preventDefault();
    if (deleteAccountLockRef.current || deletingAccount) return;
    if (deleteConfirmText.trim().toUpperCase() !== 'DELETE') {
      toast.error('Please type DELETE to confirm account deletion.');
      return;
    }
    deleteAccountLockRef.current = true;
    setDeletingAccount(true);
    try {
      const result = await deleteCustomerAccount();
      setShowDeleteModal(false);
      toast.success(
        result?.mode === 'anonymized'
          ? 'Your account login was removed and personal details were erased.'
          : 'Your account has been permanently deleted.'
      );
      navigate('/', { replace: true });
      await signOut();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not delete account'));
    } finally {
      deleteAccountLockRef.current = false;
      setDeletingAccount(false);
    }
  };

  const tabs = [
    { key: 'profile', to: '/account', label: t('customer.myProfile'), icon: User },
    { key: 'addresses', to: '/account/addresses', label: t('customer.myAddresses'), icon: MapPin },
    { key: 'orders', to: '/account/orders', label: t('customer.myOrders'), icon: Package },
    { key: 'subscriptions', to: '/account/subscriptions', label: t('customer.mySubscriptions'), icon: CalendarSync },
    { key: 'calendar', to: '/account/calendar', label: t('customer.deliveryCalendar'), icon: CalendarDays },
    { key: 'bills', to: '/account/bills', label: t('customer.myBills'), icon: Receipt },
    { key: 'payments', to: '/account/payments', label: t('customer.paymentHistory'), icon: CreditCard },
    { key: 'balance', to: '/account/balance', label: t('customer.pendingBalance'), icon: Wallet },
    { key: 'contact', to: '/account/contact', label: t('customer.contactDairy'), icon: Phone },
  ];

  const validTabKeys = new Set(tabs.map((item) => item.key));
  const activeTabKey =
    location.pathname === '/account' || !validTabKeys.has(currentTab) ? 'profile' : currentTab;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header Summary */}
      <div className="rounded-3xl bg-[#102B24] text-white p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-wider text-[#E8B890] font-bold">
            Customer ID: {profile?.customer_code || '—'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold mt-1">
            {profile?.full_name || 'Customer Account'}
          </h1>
          <p className="text-xs text-emerald-100/80 mt-0.5">{profile?.mobile || user?.email}</p>
        </div>
        <div className="rounded-2xl bg-white/10 px-5 py-3 text-left sm:text-right shrink-0">
          <p className="text-xs text-emerald-100">Current Pending Balance</p>
          <p className="font-display text-2xl font-bold text-[#E8B890]">{formatCurrency(balance)}</p>
        </div>
      </div>

      <div className="grid lg:grid-cols-4 gap-6 items-start">
        {/* Sidebar / Horizontal Tab Bar */}
        <aside className="lg:col-span-1 min-w-0 flex lg:flex-col gap-1.5 overflow-x-auto pb-2 lg:pb-0">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <NavLink
                key={tab.key}
                to={tab.to}
                end={tab.key === 'profile'}
                className={({ isActive }) =>
                  `inline-flex items-center gap-2.5 rounded-2xl px-4 py-2.5 text-xs sm:text-sm font-semibold whitespace-nowrap transition ${
                    isActive
                      ? 'bg-[#173D32] text-white shadow-xs'
                      : 'bg-[#FFFFFF] text-[#102B24] border border-[#173D32]/10 hover:bg-[#DCE7D9]'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{tab.label}</span>
              </NavLink>
            );
          })}
        </aside>

        {/* Tab Body */}
        <section className="lg:col-span-3 min-w-0">
          {loading ? (
            <LoadingSpinner label="Loading your account data..." />
          ) : (
            <>
              {/* 1. Profile */}
              {activeTabKey === 'profile' && (
                <div className="space-y-6">
                  <form
                    onSubmit={handleSaveProfile}
                    className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-6 space-y-4"
                  >
                    <h2 className="font-display text-xl font-bold text-[#102B24]">{t('customer.myProfile')}</h2>
                    <div className="grid sm:grid-cols-2 gap-4">
                      {[
                        ['full_name', 'Full Name', true],
                        ['mobile', 'Mobile Number', true],
                        ['alt_mobile', 'Alternative Mobile', false],
                        ['house_no', 'House No', false],
                        ['street', 'Street', false],
                        ['village', 'Village / Area', false],
                        ['town', 'Town / Mandal', false],
                        ['city', 'City', false],
                        ['district', 'District', false],
                        ['state', 'State', false],
                        ['pincode', 'Pincode', false],
                        ['landmark', 'Landmark', false],
                      ].map(([key, label, isRequired]) => (
                        <div key={key}>
                          <label className="block text-xs font-semibold text-[#102B24] mb-1">
                            {label}{isRequired ? ' *' : ''}
                          </label>
                          <input
                            type="text"
                            required={isRequired}
                            value={profileForm[key] || ''}
                            onChange={(e) => setProfileForm((p) => ({ ...p, [key]: e.target.value }))}
                            className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm"
                          />
                        </div>
                      ))}
                    </div>
                    <button
                      type="submit"
                      disabled={savingProfile}
                      className="rounded-xl bg-[#173D32] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#102B24] cursor-pointer"
                    >
                      {savingProfile ? 'Saving...' : 'Save Profile'}
                    </button>
                  </form>

                  {Boolean(profile) && profile?.roles?.name !== 'admin' && (
                    <div className="rounded-3xl bg-red-50/50 border border-red-200 p-6 space-y-3">
                      <div className="flex items-start justify-between gap-4 flex-wrap">
                        <div className="space-y-1 max-w-xl">
                          <h3 className="font-display text-lg font-bold text-red-900">
                            {t('customer.deleteAccount')}
                          </h3>
                          <p className="text-xs text-red-800/80 leading-relaxed">
                            Permanently remove your login and saved addresses. Accounts with unpaid dues or
                            active orders/deliveries cannot be deleted until settled. If you have past dairy
                            invoices or orders, your personal details are erased while billing records are
                            preserved.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteConfirmText('');
                            setShowDeleteModal(true);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-white px-4 py-2.5 text-xs font-bold text-red-700 hover:bg-red-600 hover:text-white transition cursor-pointer shrink-0"
                        >
                          <Trash2 className="h-4 w-4" /> Delete My Account
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 2. Addresses */}
              {activeTabKey === 'addresses' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-xl font-bold text-[#102B24]">{t('customer.myAddresses')}</h2>
                    <button
                      type="button"
                      onClick={() => setShowAddrForm((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white cursor-pointer"
                    >
                      <Plus className="h-4 w-4" /> Add Address
                    </button>
                  </div>

                  {showAddrForm && (
                    <form
                      onSubmit={handleSaveAddress}
                      className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/15 p-4 sm:p-6 grid sm:grid-cols-2 gap-3"
                    >
                      {[
                        ['label', 'Label (Home/Work)', true],
                        ['house_no', 'House No *', true],
                        ['street', 'Street *', true],
                        ['village', 'Village / Area', false],
                        ['city', 'City *', true],
                        ['district', 'District *', true],
                        ['pincode', 'Pincode *', true],
                        ['landmark', 'Landmark', false],
                      ].map(([key, label, req]) => (
                        <input
                          key={key}
                          required={req}
                          placeholder={label}
                          value={addrForm[key]}
                          onChange={(e) => setAddrForm((a) => ({ ...a, [key]: e.target.value }))}
                          className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-base sm:text-sm"
                        />
                      ))}
                      <div className="sm:col-span-2 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowAddrForm(false)}
                          className="rounded-xl border px-4 py-2 text-xs font-bold"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={savingAddr}
                          className="rounded-xl bg-[#173D32] px-5 py-2 text-xs font-bold text-white disabled:opacity-55 cursor-pointer"
                        >
                          {savingAddr ? 'Saving...' : 'Save Address'}
                        </button>
                      </div>
                    </form>
                  )}

                  {addresses.length === 0 ? (
                    <EmptyState icon={MapPin} title="No saved addresses" description="Add a delivery address for faster checkout." />
                  ) : (
                    <div className="grid sm:grid-cols-2 gap-4">
                      {addresses.map((addr) => (
                        <div key={addr.id} className="rounded-2xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="rounded-full bg-[#DCE7D9] px-2.5 py-0.5 text-xs font-bold text-[#102B24]">
                              {addr.label}
                            </span>
                            <button
                              type="button"
                              onClick={() => setAddrDeleteTarget(addr)}
                              aria-label={`Delete ${addr.label || 'saved'} address`}
                              className="p-2 rounded-xl text-red-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                              title="Delete Saved Address"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                          <p className="text-sm font-bold text-[#102B24]">{addr.full_name}</p>
                          <p className="text-xs text-[#4A554E]">
                            {[addr.house_no, addr.street, addr.village, addr.city, addr.district, addr.pincode]
                              .filter(Boolean)
                              .join(', ')}
                          </p>
                          <p className="text-xs text-[#4A554E]">Mobile: {addr.mobile}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 3. Orders */}
              {activeTabKey === 'orders' && (
                <div className="space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#102B24]">{t('customer.myOrders')}</h2>
                  {orders.length === 0 ? (
                    <EmptyState
                      icon={Package}
                      title="No orders yet"
                      description="Browse our fresh buffalo and cow milk products to place your first order."
                      action={
                        <Link to="/products" className="inline-flex rounded-xl bg-[#173D32] px-5 py-2.5 text-xs font-bold text-white">
                          Shop Now
                        </Link>
                      }
                    />
                  ) : (
                    orders.map((ord) => (
                      <div key={ord.id} className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-6 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-mono text-sm font-bold text-[#102B24]">{ord.order_number}</p>
                            <p className="text-xs text-[#4A554E]">
                              Delivery: {formatDate(ord.preferred_delivery_date)} ({ord.preferred_delivery_shift})
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <StatusBadge status={ord.order_status} />
                            <span className="font-display font-bold text-[#173D32]">{formatCurrency(ord.total_amount)}</span>
                          </div>
                        </div>
                        <OrderTimeline status={ord.order_status} />
                        <div className="text-xs text-[#4A554E] space-y-1 border-t border-gray-100 pt-3">
                          {(ord.order_items || []).map((item) => (
                            <div key={item.id} className="flex justify-between">
                              <span>
                                {item.product_name} ({formatQuantity(item.quantity, item.unit_type)})
                              </span>
                              <span className="font-semibold">{formatCurrency(item.line_total)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* 4. Subscriptions */}
              {activeTabKey === 'subscriptions' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-xl font-bold text-[#102B24]">{t('customer.mySubscriptions')}</h2>
                    <Link
                      to="/subscriptions"
                      className="rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white"
                    >
                      + New Subscription
                    </Link>
                  </div>
                  {subscriptions.length === 0 ? (
                    <EmptyState
                      icon={CalendarSync}
                      title="No subscriptions yet"
                      description="Start a daily, weekly, or monthly milk delivery plan."
                    />
                  ) : (
                    subscriptions.map((sub) => {
                      const earliestChangeDate = getEarliestCustomerChangeDateIST();
                      const skipCheck = evaluateSkipTomorrow(sub, deliveries);
                      const showResume = canResumeSubscription(sub);
                      const isScheduledPause = sub.status === 'active' && Boolean(sub.paused_from);
                      const isBusy = subBusyId === sub.id;
                      const isModifiable = SUBSCRIPTION_MODIFIABLE_STATUSES.includes(sub.status);

                      return (
                        <div key={sub.id} className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-5 sm:p-6 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="font-mono text-xs font-bold text-[#173D32]">{sub.subscription_code}</p>
                              <h3 className="font-display text-lg font-bold text-[#102B24] capitalize">
                                {sub.milk_type} Milk · {formatQuantity(sub.daily_quantity, 'litre')} / {sub.delivery_shift}
                              </h3>
                              <p className="text-xs text-[#4A554E]">
                                Plan: {sub.frequency} · Started {formatDate(sub.start_date)}
                              </p>
                            </div>
                            <StatusBadge status={sub.status} />
                          </div>

                          {(sub.status === 'paused' || isScheduledPause) && (
                            <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900">
                              {isScheduledPause && sub.paused_from === sub.paused_until ? (
                                <span>
                                  <strong>Scheduled Skip:</strong> Delivery on{' '}
                                  <strong>{formatDate(sub.paused_from)}</strong> will be skipped and resumes automatically afterward.
                                </span>
                              ) : sub.paused_from && sub.paused_until ? (
                                <span>
                                  <strong>{isScheduledPause ? 'Scheduled Pause' : 'Paused'}:</strong>{' '}
                                  {formatDate(sub.paused_from)} to {formatDate(sub.paused_until)} (auto-resumes afterward).
                                </span>
                              ) : (
                                <span>
                                  <strong>Subscription Paused</strong>
                                  {sub.paused_from ? ` since ${formatDate(sub.paused_from)}` : ''}. Resume anytime to restart deliveries.
                                </span>
                              )}
                            </div>
                          )}

                          <div className="flex flex-wrap items-start justify-between gap-2 text-xs text-[#4A554E]">
                            <p className="min-w-0 flex-1 break-words">
                              <strong className="text-[#102B24]">Delivery Address:</strong> {sub.delivery_address}
                            </p>
                            {isModifiable && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => toggleAddressPanel(sub)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#173D32]/20 bg-white px-2.5 py-1 text-[11px] font-bold text-[#102B24] hover:bg-[#F8F5EC] disabled:opacity-50 cursor-pointer"
                              >
                                <Pencil className="h-3 w-3" /> Change Address
                              </button>
                            )}
                          </div>

                          {addressPanelId === sub.id && isModifiable && (
                            <form
                              onSubmit={(e) => handleAddressSubmit(e, sub)}
                              className="rounded-2xl border border-[#173D32]/15 bg-[#F8F5EC] p-4 space-y-3"
                            >
                              <p className="text-xs font-bold text-[#102B24]">Update Subscription Delivery Address</p>
                              {addresses.length > 0 && (
                                <div className="space-y-1.5">
                                  <p className="text-[11px] font-semibold text-[#4A554E]">Choose a saved address:</p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {addresses.map((addr) => {
                                      const formatted = formatSavedAddress(addr);
                                      const isSelected = addressInput.trim() === formatted;
                                      return (
                                        <button
                                          key={addr.id}
                                          type="button"
                                          onClick={() => setAddressInput(formatted)}
                                          className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold border transition cursor-pointer ${
                                            isSelected
                                              ? 'border-[#173D32] bg-[#173D32] text-white'
                                              : 'border-[#173D32]/20 bg-white text-[#102B24] hover:bg-[#DCE7D9]'
                                          }`}
                                        >
                                          <MapPin className="h-3 w-3" /> {addr.label || 'Saved'}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                              <textarea
                                rows={2}
                                required
                                minLength={5}
                                value={addressInput}
                                onChange={(e) => setAddressInput(e.target.value)}
                                placeholder="Enter full delivery address (House No, Street, Village/City, Pincode)"
                                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs text-[#102B24]"
                              />
                              <div className="flex flex-wrap justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setAddressPanelId(null)}
                                  className="rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  disabled={isBusy}
                                  className="rounded-xl bg-[#173D32] px-4 py-1.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                                >
                                  {isBusy ? 'Saving...' : 'Save Address'}
                                </button>
                              </div>
                            </form>
                          )}

                          {pausePanelId === sub.id && sub.status === 'active' && (
                            <form
                              onSubmit={(e) => handlePauseSubmit(e, sub)}
                              className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 space-y-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-xs font-bold text-amber-950">Pause Subscription Between Dates</p>
                                <span className="text-[11px] font-medium text-amber-800">Cutoff: 10:00 PM IST for next day</span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                  <label className="block text-[11px] font-semibold text-[#102B24] mb-1">Pause From *</label>
                                  <input
                                    type="date"
                                    required
                                    min={earliestChangeDate}
                                    max={sub.end_date || undefined}
                                    value={pauseRange.from}
                                    onChange={(e) => {
                                      const nextFrom = e.target.value;
                                      setPauseRange((prev) => ({
                                        from: nextFrom,
                                        until: prev.until && prev.until >= nextFrom ? prev.until : nextFrom,
                                      }));
                                    }}
                                    className="w-full rounded-xl border border-amber-200 bg-white px-3 py-1.5 text-xs text-[#102B24]"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-[#102B24] mb-1">Pause Until *</label>
                                  <input
                                    type="date"
                                    required
                                    min={pauseRange.from || earliestChangeDate}
                                    max={sub.end_date || undefined}
                                    value={pauseRange.until}
                                    onChange={(e) =>
                                      setPauseRange((prev) => ({ ...prev, until: e.target.value }))
                                    }
                                    className="w-full rounded-xl border border-amber-200 bg-white px-3 py-1.5 text-xs text-[#102B24]"
                                  />
                                </div>
                              </div>
                              <p className="text-[11px] text-amber-900">
                                Deliveries resume automatically the day after your selected end date, or anytime you click Resume.
                              </p>
                              <div className="flex flex-wrap justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setPausePanelId(null)}
                                  className="rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  disabled={isBusy}
                                  className="rounded-xl bg-amber-700 px-4 py-1.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                                >
                                  {isBusy ? 'Pausing...' : 'Confirm Pause'}
                                </button>
                              </div>
                            </form>
                          )}

                          {isModifiable && (
                            <div className="space-y-2 pt-2 border-t border-gray-100">
                              <div className="flex flex-wrap items-center gap-2">
                                {sub.status === 'active' && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={isBusy || Boolean(skipCheck.alreadySkipped)}
                                      onClick={() => handleSkipTomorrow(sub)}
                                      className="inline-flex items-center gap-1 rounded-xl border border-[#173D32]/25 bg-[#DCE7D9] px-3 py-1.5 text-xs font-bold text-[#102B24] hover:bg-[#CADCC8] disabled:opacity-55 cursor-pointer"
                                    >
                                      <SkipForward className="h-3.5 w-3.5" />
                                      {skipCheck.alreadySkipped ? 'Tomorrow Skipped' : 'Skip Tomorrow'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => togglePausePanel(sub)}
                                      className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                                    >
                                      <Pause className="h-3.5 w-3.5" /> Pause Dates
                                    </button>
                                  </>
                                )}
                                {showResume && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      handleSubAction(
                                        sub.id,
                                        'resume',
                                        { effectiveDate: getTodayIST() },
                                        isScheduledPause
                                          ? 'Scheduled skip/pause cleared.'
                                          : 'Subscription resumed.'
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded-xl bg-[#173D32] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#102B24] disabled:opacity-50 cursor-pointer"
                                  >
                                    <Play className="h-3.5 w-3.5" />{' '}
                                    {isScheduledPause ? 'Resume / Undo Pause' : 'Resume'}
                                  </button>
                                )}

                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    step="0.25"
                                    min="0.25"
                                    max="20"
                                    placeholder="New L"
                                    value={qtyEdit[sub.id] ?? ''}
                                    onChange={(e) => setQtyEdit((p) => ({ ...p, [sub.id]: e.target.value }))}
                                    className="w-20 rounded-xl border border-gray-200 px-2.5 py-1.5 text-xs"
                                  />
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      const qty = Number(qtyEdit[sub.id]);
                                      if (!Number.isFinite(qty) || qty < 0.25 || qty > 20) {
                                        toast.error('Please enter a valid quantity between 0.25 L and 20 L.');
                                        return;
                                      }
                                      handleSubAction(
                                        sub.id,
                                        'update_quantity',
                                        { newQuantity: qty, effectiveDate: getTodayIST() },
                                        `Daily quantity updated to ${qty} L.`
                                      );
                                    }}
                                    className="rounded-xl border border-[#173D32]/25 px-3 py-1.5 text-xs font-bold text-[#102B24] disabled:opacity-50 cursor-pointer"
                                  >
                                    Update Qty
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setSubConfirm({
                                      id: sub.id,
                                      action: 'cancel',
                                      title: 'Cancel Subscription',
                                      confirmLabel: 'Cancel Subscription',
                                      message: 'Are you sure you want to permanently cancel this milk subscription?',
                                    })
                                  }
                                  className="sm:ml-auto inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 disabled:opacity-50 cursor-pointer"
                                >
                                  <XCircle className="h-3.5 w-3.5" /> Cancel
                                </button>
                              </div>
                              {sub.status === 'active' && !skipCheck.allowed && !skipCheck.alreadySkipped && (
                                <p className="text-[11px] text-amber-800">{skipCheck.reason}</p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* 5. Delivery Calendar / History */}
              {activeTabKey === 'calendar' && (
                <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-xl font-bold text-[#102B24]">{t('customer.deliveryCalendar')}</h2>
                    <span className="text-xs text-[#4A554E]">Cutoff: 10:00 PM IST for next-day changes</span>
                  </div>
                  {subscriptions
                    .filter((s) => s.status === 'paused' || (s.status === 'active' && Boolean(s.paused_from)))
                    .map((s) => (
                      <div
                        key={`cal-pause-${s.id}`}
                        className="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900"
                      >
                        <strong>{s.subscription_code}</strong> ({s.milk_type}):{' '}
                        {s.paused_from && s.paused_from === s.paused_until
                          ? `Scheduled skip on ${formatDate(s.paused_from)}`
                          : s.paused_from && s.paused_until
                          ? `Paused from ${formatDate(s.paused_from)} to ${formatDate(s.paused_until)}`
                          : `Paused${s.paused_from ? ` since ${formatDate(s.paused_from)}` : ''}`}
                      </div>
                    ))}
                  {deliveries.length === 0 ? (
                    <EmptyState icon={CalendarDays} title="No scheduled deliveries yet" description="Active subscription deliveries will appear here daily." />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs sm:text-sm">
                        <thead className="border-b border-gray-200 text-[#4A554E]">
                          <tr>
                            <th className="py-2 pr-4">Date</th>
                            <th className="py-2 pr-4">Shift</th>
                            <th className="py-2 pr-4">Milk</th>
                            <th className="py-2 pr-4">Qty</th>
                            <th className="py-2 pr-4">Amount</th>
                            <th className="py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {deliveries.map((del) => (
                            <tr key={del.id}>
                              <td className="py-2.5 pr-4 font-semibold whitespace-nowrap">{formatDate(del.delivery_date)}</td>
                              <td className="py-2.5 pr-4 capitalize whitespace-nowrap">{del.shift}</td>
                              <td className="py-2.5 pr-4 capitalize whitespace-nowrap">{del.milk_type}</td>
                              <td className="py-2.5 pr-4 whitespace-nowrap">{formatQuantity(del.quantity, 'litre')}</td>
                              <td className="py-2.5 pr-4 font-semibold whitespace-nowrap">
                                {del.status === 'skipped' || del.status === 'cancelled'
                                  ? '₹0.00 (Not Billed)'
                                  : formatCurrency(del.line_amount)}
                              </td>
                              <td className="py-2.5 whitespace-nowrap"><StatusBadge status={del.status} /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* 6. My Monthly Bills */}
              {activeTabKey === 'bills' && (
                <div className="space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#102B24]">{t('customer.myBills')}</h2>
                  {invoices.length === 0 ? (
                    <EmptyState icon={Receipt} title="No monthly bills generated yet" description="Monthly bills generated from your delivered milk will appear here." />
                  ) : (
                    invoices.map((inv) => (
                      <div key={inv.id} className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-6 flex flex-wrap items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-sm text-[#102B24]">{inv.invoice_number}</span>
                            <StatusBadge status={inv.status} />
                          </div>
                          <p className="text-xs text-[#4A554E]">
                            Period: {formatDate(inv.billing_period_start)} – {formatDate(inv.billing_period_end)}
                          </p>
                          <p className="text-xs text-[#4A554E]">
                            Current Bill: {formatCurrency(inv.current_bill_total)} · Total Payable:{' '}
                            {formatCurrency(inv.total_payable)} · Paid: {formatCurrency(inv.amount_paid)} · Current Bill Due:{' '}
                            <strong className="text-[#102B24]">{formatCurrency(inv.outstanding_balance)}</strong>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await generateInvoicePdf(inv, settings);
                            } catch (err) {
                              toast.error(err?.message || 'Could not generate invoice PDF.');
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white hover:bg-[#102B24] cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download PDF
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* 7. Payment History */}
              {activeTabKey === 'payments' && (
                <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-6 space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#102B24]">{t('customer.paymentHistory')}</h2>
                  {payments.length === 0 ? (
                    <EmptyState icon={CreditCard} title="No payments recorded yet" description="Payments recorded by Aminamma Gari Dairy will appear here." />
                  ) : (
                    <div className="space-y-3">
                      {payments.map((pay) => (
                        <div key={pay.id} className="rounded-2xl border border-gray-100 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <p className="font-mono text-xs font-bold text-[#102B24]">{pay.receipt_number}</p>
                            <p className="text-xs text-[#4A554E]">
                              {formatDate(pay.payment_date)} · {String(pay.payment_method).toUpperCase()}
                              {pay.reference_number ? ` · Ref: ${pay.reference_number}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-display font-bold text-[#173D32]">{formatCurrency(pay.amount)}</span>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await generatePaymentReceiptPdf(pay, settings);
                                } catch (err) {
                                  toast.error(err?.message || 'Could not generate payment receipt PDF.');
                                }
                              }}
                              className="rounded-lg border border-[#173D32]/20 px-3 py-1.5 text-xs font-bold text-[#102B24] cursor-pointer"
                            >
                              Receipt PDF
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 8. Pending Balance */}
              {activeTabKey === 'balance' && (
                <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-5 sm:p-8 text-center space-y-4">
                  <Wallet className="h-10 w-10 text-[#173D32] mx-auto" />
                  <h2 className="font-display text-2xl font-bold text-[#102B24]">{t('customer.pendingBalance')}</h2>
                  <p className="font-display text-3xl sm:text-4xl font-bold text-[#173D32]">{formatCurrency(balance)}</p>
                  <p className="text-xs text-[#4A554E] max-w-md mx-auto">
                    Calculated from all finalized invoices minus recorded payments. Contact the dairy to settle via Cash, UPI, or Bank Transfer.
                  </p>
                  {settings.upi_id && (
                    <p className="inline-block max-w-full break-all rounded-xl bg-[#F5E7DC] px-4 py-2 text-xs font-bold text-[#102B24]">
                      Dairy UPI ID: {settings.upi_id}
                    </p>
                  )}
                </div>
              )}

              {/* 9. Contact Dairy */}
              {activeTabKey === 'contact' && (
                <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-5 sm:p-8 space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#102B24]">{t('customer.contactDairy')}</h2>
                  <p className="text-sm text-[#4A554E]">
                    Need help with delivery timings, quantity changes, or billing? Reach Aminamma Gari Dairy directly.
                  </p>
                  <div className="space-y-2 text-sm text-[#102B24]">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <strong>Phone:</strong>
                      {getMergedContactNumbers(settings.contact_phone).map((phone) => (
                        <a
                          key={phone}
                          href={buildTelUrl(phone)}
                          className="font-semibold text-[#173D32] hover:underline"
                        >
                          {phone}
                        </a>
                      ))}
                    </div>
                    {settings.contact_email && <p className="break-all"><strong>Email:</strong> {settings.contact_email}</p>}
                    <p className="text-xs text-[#4A554E]">
                      <strong>Our Locations:</strong> Dairy Farm &amp; {SELLING_LOCATION_COORDINATES.name}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <a
                      href={getDirectionsUrl(settings.google_maps_url, DAIRY_COORDINATES)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 rounded-2xl border border-[#173D32]/25 bg-white px-5 py-3 text-sm font-bold text-[#102B24] hover:bg-[#DCE7D9]"
                    >
                      <MapPin className="h-4 w-4 text-[#173D32]" /> Dairy Farm Directions (Google Maps)
                    </a>
                    <a
                      href={SELLING_LOCATION_COORDINATES.directionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 rounded-2xl border border-[#173D32]/25 bg-white px-5 py-3 text-sm font-bold text-[#102B24] hover:bg-[#DCE7D9]"
                    >
                      <MapPin className="h-4 w-4 text-[#173D32]" /> Product Selling Location Directions (Google Maps)
                    </a>
                    <a
                      href={buildWhatsAppUrl(
                        getPrimaryWhatsAppNumber(settings.whatsapp_number),
                        `Hello Aminamma Gari Dairy, this is ${profile?.full_name || 'a customer'} (${profile?.customer_code || ''}).`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 rounded-2xl bg-[#25D366] px-5 py-3 text-sm font-bold text-white"
                    >
                      <MessageCircle className="h-4 w-4" /> Message on WhatsApp
                    </a>
                  </div>
                  <SocialBusinessLinks variant="light" className="pt-3 border-t border-[#173D32]/10" />
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(subConfirm)}
        title={subConfirm?.title}
        message={subConfirm?.message}
        confirmLabel={subConfirm?.confirmLabel || 'Confirm'}
        variant={subConfirm?.action === 'cancel' ? 'danger' : 'primary'}
        loading={Boolean(subBusyId)}
        onCancel={() => setSubConfirm(null)}
        onConfirm={() =>
          handleSubAction(
            subConfirm.id,
            subConfirm.action,
            subConfirm.extra || {},
            subConfirm.successMessage || null
          )
        }
      />

      <ConfirmDialog
        open={Boolean(addrDeleteTarget)}
        title="Delete Saved Address?"
        message={`Remove the "${addrDeleteTarget?.label || 'saved'}" delivery address?`}
        confirmLabel="Remove Address"
        variant="danger"
        loading={deletingAddr}
        onCancel={() => setAddrDeleteTarget(null)}
        onConfirm={handleDeleteAddress}
      />

      {showDeleteModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Delete your account confirmation"
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/45 p-4 backdrop-blur-xs"
        >
          <form
            onSubmit={handleDeleteOwnAccount}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-4 sm:p-6 shadow-xl border border-red-200 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-700">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-lg font-bold text-[#102B24]">Delete Your Account?</h3>
                <p className="mt-1.5 text-sm text-[#4A554E] leading-relaxed">
                  This action cannot be undone. Your login and saved addresses will be permanently
                  deleted, and any active subscriptions will be cancelled.
                </p>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">
                Type <span className="font-mono font-bold text-red-700">DELETE</span> to confirm
              </label>
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="DELETE"
                disabled={deletingAccount}
                className="w-full rounded-xl border border-gray-200 px-3.5 py-2 text-base sm:text-sm font-mono"
              />
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowDeleteModal(false)}
                disabled={deletingAccount}
                className="rounded-xl border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
                className="rounded-xl bg-red-600 hover:bg-red-700 px-4 py-2 text-sm font-semibold text-white transition cursor-pointer disabled:opacity-50"
              >
                {deletingAccount ? 'Deleting...' : 'Permanently Delete Account'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
