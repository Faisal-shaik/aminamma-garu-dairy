import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarSync, CheckCircle2, ArrowRight } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useDairySettings } from '../../context/DairySettingsContext';
import { getProducts } from '../../services/catalogService';
import { createSubscription } from '../../services/dairyOpsService';
import { formatCurrency, formatQuantity, formatDbError } from '../../utils/formatters';
import { getTodayIST } from '../../utils/istDate';

const QTY_OPTIONS = [0.25, 0.5, 1, 2];
const WEEKDAYS = [
  { value: 0, label: 'Sun' },
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
];

export function SubscriptionsPublicPage() {
  const { user, profile, isActive } = useAuth();
  const { toast } = useToast();
  const { settings } = useDairySettings();
  const navigate = useNavigate();
  const submitLockRef = useRef(false);

  const [products, setProducts] = useState([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [milkType, setMilkType] = useState('buffalo');
  const [frequency, setFrequency] = useState('daily');
  const [weeklyDays, setWeeklyDays] = useState([1, 3, 5]);
  const [dailyQuantity, setDailyQuantity] = useState(1);
  const [customQty, setCustomQty] = useState('');
  const [shift, setShift] = useState('morning');
  const [startDate, setStartDate] = useState(() => getTodayIST());
  const [endDate, setEndDate] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [areaName, setAreaName] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadSubscriptionCatalog = () => {
    setLoadingProducts(true);
    setCatalogError('');
    getProducts({ onlyAvailable: true })
      .then((list) => {
        const subEligible = list.filter((p) => p.is_subscription_eligible && p.milk_type !== 'other');
        setProducts(subEligible);
        if (subEligible.length > 0) {
          setSelectedProductId(subEligible[0].id);
          setMilkType(subEligible[0].milk_type);
        }
      })
      .catch((err) => {
        setCatalogError(formatDbError(err, 'Could not load subscription plans. Please try again.'));
      })
      .finally(() => setLoadingProducts(false));
  };

  useEffect(() => {
    loadSubscriptionCatalog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (profile) {
      const addr = [
        profile.house_no,
        profile.street,
        profile.village,
        profile.town,
        profile.city,
        profile.district,
        profile.pincode,
      ]
        .filter(Boolean)
        .join(', ');
      if (addr && !deliveryAddress) setDeliveryAddress(addr);
      if ((profile.village || profile.town || profile.city) && !areaName) {
        setAreaName(profile.village || profile.town || profile.city);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  const selectedProduct =
    products.find((p) => p.id === selectedProductId) ||
    products.find((p) => p.milk_type === milkType);

  const effectiveQty = customQty ? Number(customQty) : Number(dailyQuantity);
  const unitPrice = Number(selectedProduct?.price_per_unit || 0);
  const perDeliveryCost = effectiveQty * unitPrice;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitLockRef.current || submitting) return;
    if (!user || !profile) {
      toast.info('Please sign in or create an account to start a milk subscription.');
      navigate('/login');
      return;
    }
    if (!isActive || profile?.is_active === false) {
      toast.error('Your account is currently deactivated. Please contact the dairy administrator.');
      return;
    }
    if (!selectedProduct) {
      toast.error(`No active ${milkType} milk subscription product is currently available.`);
      return;
    }
    if (!deliveryAddress.trim() || deliveryAddress.trim().length < 5) {
      toast.error('Please enter your full delivery address (minimum 5 characters).');
      return;
    }
    const minQty = Number(selectedProduct.min_quantity || 0.25);
    const maxQty = Number(selectedProduct.max_quantity || 20);
    if (!Number.isFinite(effectiveQty) || effectiveQty < minQty || effectiveQty > maxQty) {
      toast.error(`Daily quantity must be between ${minQty} L and ${maxQty} L.`);
      return;
    }
    const todayIST = getTodayIST();
    if (!startDate || startDate < todayIST) {
      toast.error('Subscription start date cannot be in the past.');
      return;
    }
    if (endDate && endDate < startDate) {
      toast.error('Subscription end date must be on or after the start date.');
      return;
    }
    if (frequency === 'weekly' && weeklyDays.length === 0) {
      toast.error('Please select at least one delivery day for a weekly subscription.');
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await createSubscription({
        customer_id: profile.id,
        product_id: selectedProduct.id,
        milk_type: milkType,
        frequency,
        weekly_days: frequency === 'weekly' ? weeklyDays : undefined,
        daily_quantity: effectiveQty,
        price_per_litre: unitPrice,
        delivery_shift: shift,
        delivery_address: deliveryAddress.trim(),
        area_name: areaName.trim() || null,
        start_date: startDate,
        end_date: endDate || null,
        status: 'pending_approval',
        notes: notes.trim() || null,
      });
      toast.success('Subscription request submitted! Our dairy admin will activate it shortly.');
      navigate('/account/subscriptions');
    } catch (err) {
      toast.error(formatDbError(err, 'Could not submit subscription.'));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
      <div className="rounded-3xl bg-[#143D18] text-white p-5 sm:p-8 lg:p-10 space-y-3">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F6C945] px-3 py-1 text-xs font-bold text-[#143D18]">
          <CalendarSync className="h-3.5 w-3.5 shrink-0" />
          Daily, Weekly & Monthly Milk Subscriptions
        </span>
        <h1 className="font-display text-2xl sm:text-4xl font-bold">
          Subscribe to Fresh Morning & Evening Milk
        </h1>
        <p className="text-sm sm:text-base text-emerald-100/90 max-w-2xl">
          Pause anytime when you travel, adjust daily quantity, and receive accurate monthly invoices
          calculated strictly from actual delivered milk.
        </p>
      </div>

      <div className="grid lg:grid-cols-3 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-2 rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-4 sm:p-8 space-y-5 shadow-xs min-w-0"
        >
          <h2 className="font-display text-xl font-bold text-[#143D18]">Configure Your Plan</h2>

          {catalogError && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-800 flex items-center justify-between gap-3">
              <span>{catalogError}</span>
              <button
                type="button"
                onClick={loadSubscriptionCatalog}
                className="rounded-lg border border-red-300 bg-white px-3 py-1 font-bold text-red-700 cursor-pointer shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#143D18] mb-1">Milk Type</label>
              <select
                value={milkType}
                onChange={(e) => {
                  const type = e.target.value;
                  setMilkType(type);
                  const match = products.find((p) => p.milk_type === type);
                  setSelectedProductId(match ? match.id : '');
                }}
                className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base sm:text-sm"
              >
                <option value="buffalo">Buffalo Milk</option>
                <option value="cow">Cow Milk</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#143D18] mb-1">Frequency</label>
              <select
                value={frequency}
                onChange={(e) => setFrequency(e.target.value)}
                className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base sm:text-sm"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
          </div>

          {frequency === 'weekly' && (
            <div>
              <label className="block text-xs font-semibold text-[#143D18] mb-2">
                Select Weekly Delivery Days
              </label>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((day) => {
                  const selected = weeklyDays.includes(day.value);
                  return (
                    <button
                      key={day.value}
                      type="button"
                      onClick={() =>
                        setWeeklyDays((prev) =>
                          prev.includes(day.value)
                            ? prev.filter((d) => d !== day.value)
                            : [...prev, day.value].sort((a, b) => a - b)
                        )
                      }
                      className={`rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer ${
                        selected
                          ? 'bg-[#1B5E20] text-white'
                          : 'bg-[#FAF6EE] text-[#143D18] border border-[#1B5E20]/15'
                      }`}
                    >
                      {day.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#143D18] mb-2">Quantity per Delivery</label>
            <div className="flex flex-wrap gap-2">
              {QTY_OPTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => {
                    setDailyQuantity(q);
                    setCustomQty('');
                  }}
                  className={`rounded-xl px-4 py-2 text-xs font-bold cursor-pointer ${
                    !customQty && dailyQuantity === q
                      ? 'bg-[#1B5E20] text-white'
                      : 'bg-[#FAF6EE] text-[#143D18] border border-[#1B5E20]/15'
                  }`}
                >
                  {formatQuantity(q, 'litre')}
                </button>
              ))}
              <input
                type="number"
                step="0.25"
                min="0.25"
                max="20"
                value={customQty}
                onChange={(e) => setCustomQty(e.target.value)}
                placeholder="Custom (L)"
                className="w-28 rounded-xl border border-gray-200 bg-white px-3 py-2 text-base sm:text-xs"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#143D18] mb-1">Delivery Shift</label>
              <select
                value={shift}
                onChange={(e) => setShift(e.target.value)}
                className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base sm:text-sm"
              >
                <option value="morning">Morning ({settings.morning_shift_label})</option>
                <option value="evening">Evening ({settings.evening_shift_label})</option>
                <option value="both">Both Morning & Evening</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#143D18] mb-1">Start Date</label>
              <input
                type="date"
                value={startDate}
                min={getTodayIST()}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#143D18] mb-1">End Date (Optional)</label>
              <input
                type="date"
                value={endDate}
                min={startDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base sm:text-sm"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#143D18] mb-1">Delivery Address *</label>
              <textarea
                rows={2}
                required
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                placeholder="House No, Street, Village/Area, City, Pincode"
                className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#143D18] mb-1">Area / Route Name</label>
              <input
                type="text"
                value={areaName}
                onChange={(e) => setAreaName(e.target.value)}
                placeholder="Colony or Village name"
                className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#143D18] mb-1">Delivery Notes</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Gate hook / ring bell"
                className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base sm:text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || loadingProducts || (user && !selectedProduct)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-[#1B5E20] py-3.5 text-sm font-bold text-white hover:bg-[#143D18] transition disabled:opacity-55 cursor-pointer"
          >
            {user ? (submitting ? 'Submitting Request...' : 'Start Milk Subscription') : 'Sign In to Subscribe'}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-6 space-y-4 shadow-xs">
          <h3 className="font-display text-lg font-bold text-[#143D18]">Plan Summary</h3>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-[#5A645A]">Milk Type</span>
              <span className="font-bold capitalize">{milkType} Milk</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#5A645A]">Current Rate / L</span>
              <span className="font-bold">{unitPrice > 0 ? formatCurrency(unitPrice) : 'Set in Admin'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#5A645A]">Qty / Shift</span>
              <span className="font-bold">{formatQuantity(effectiveQty, 'litre')}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-gray-100">
              <span className="font-semibold text-[#143D18]">Est. Cost / Delivery</span>
              <span className="font-bold text-[#1B5E20]">
                {unitPrice > 0 ? formatCurrency(perDeliveryCost) : '—'}
              </span>
            </div>
          </div>

          <ul className="space-y-2 pt-3 border-t border-gray-100 text-xs text-[#5A645A]">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#1B5E20] shrink-0" />
              Zero subscription or membership fees — pay only for delivered milk.
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#1B5E20] shrink-0" />
              Skipped or cancelled days are never billed.
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#1B5E20] shrink-0" />
              Pause or resume anytime from your Customer Account.
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#1B5E20] shrink-0" />
              Download monthly PDF statements anytime.
            </li>
          </ul>

          {!user && (
            <Link
              to="/register"
              className="block text-center rounded-xl border border-[#1B5E20] py-2.5 text-xs font-bold text-[#1B5E20] hover:bg-[#E6F3E6]"
            >
              New Customer? Register Free
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
