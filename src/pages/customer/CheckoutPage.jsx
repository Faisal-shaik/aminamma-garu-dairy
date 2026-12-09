import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, MapPin, Navigation, ShieldCheck, Copy, AlertTriangle, MessageCircle, Smartphone, RefreshCw } from 'lucide-react';
import { useCart } from '../../context/CartContext';
import { useLiveSync } from '../../context/LiveSyncContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useLanguage } from '../../context/LanguageContext';
import { useDairySettings } from '../../context/DairySettingsContext';
import { placeOrder } from '../../services/orderService';
import { getCustomerAddresses } from '../../services/financeService';
import { StatusBadge } from '../../components/common/StatusBadge';
import { formatCurrency, formatQuantity, formatDbError, isSafeHttpUrl, buildWhatsAppUrl } from '../../utils/formatters';
import { buildUpiPaymentUrl, getPrimaryWhatsAppNumber } from '../../utils/dairyContact';
import { getTodayIST } from '../../utils/istDate';

const checkoutSchema = z.object({
  customer_name: z.string().trim().min(2, 'Full name is required'),
  mobile: z.string().trim().regex(/^[0-9]{10}$/, 'Enter a valid 10-digit mobile number'),
  alt_mobile: z
    .string()
    .trim()
    .refine((v) => !v || /^[0-9]{10}$/.test(v), 'Enter a valid 10-digit alternate mobile number')
    .optional(),
  house_no: z.string().trim().min(1, 'House number is required'),
  street: z.string().trim().min(2, 'Street / colony is required'),
  village: z.string().trim().optional(),
  town: z.string().trim().optional(),
  city: z.string().trim().min(2, 'City is required'),
  district: z.string().trim().min(2, 'District is required'),
  state: z.string().trim().min(2, 'State is required'),
  pincode: z.string().trim().regex(/^[0-9]{6}$/, 'Enter a valid 6-digit pincode'),
  landmark: z.string().trim().optional(),
  delivery_instructions: z.string().trim().optional(),
  google_maps_url: z
    .string()
    .trim()
    .refine((v) => !v || isSafeHttpUrl(v), 'Enter a valid http:// or https:// Google Maps URL')
    .optional(),
  preferred_delivery_date: z
    .string()
    .min(1, 'Preferred delivery date is required')
    .refine((v) => v >= getTodayIST(), 'Preferred delivery date cannot be in the past'),
  preferred_delivery_shift: z.enum(['morning', 'evening']),
  payment_method: z.enum(['cod', 'upi']),
});

export function CheckoutPage() {
  const { items, subtotal, deliveryCharge, total, clearCart, syncWithLiveProducts, priceUpdateNotice, dismissPriceUpdateNotice } = useCart();
  const { refreshStorefrontData } = useLiveSync();
  const { profile, isActive } = useAuth();
  const { toast } = useToast();
  const { t } = useLanguage();
  const { settings } = useDairySettings();

  const [savedAddresses, setSavedAddresses] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const submitLockRef = useRef(false);
  const idempotencyKeyRef = useRef(`ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

  const todayStr = getTodayIST();

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(checkoutSchema),
    defaultValues: {
      customer_name: profile?.full_name || '',
      mobile: profile?.mobile || '',
      alt_mobile: profile?.alt_mobile || '',
      house_no: profile?.house_no || '',
      street: profile?.street || '',
      village: profile?.village || '',
      town: profile?.town || '',
      city: profile?.city || '',
      district: profile?.district || '',
      state: profile?.state || 'Andhra Pradesh',
      pincode: profile?.pincode || '',
      landmark: profile?.landmark || '',
      google_maps_url: profile?.google_maps_url || '',
      preferred_delivery_date: todayStr,
      preferred_delivery_shift: 'morning',
      payment_method: 'cod',
    },
  });

  useEffect(() => {
    let active = true;
    refreshStorefrontData({ silent: true }).then((data) => {
      if (active && Array.isArray(data?.products)) {
        syncWithLiveProducts(data.products);
      }
    });
    return () => {
      active = false;
    };
  }, [refreshStorefrontData, syncWithLiveProducts]);

  useEffect(() => {
    if (profile?.id) {
      getCustomerAddresses(profile.id)
        .then((list) => {
          setSavedAddresses(list);
          const def = list.find((a) => a.is_default) || list[0];
          if (def) {
            applySavedAddress(def);
          } else {
            applySavedAddress({
              full_name: profile.full_name,
              mobile: profile.mobile,
              alt_mobile: profile.alt_mobile,
              house_no: profile.house_no,
              street: profile.street,
              village: profile.village,
              town: profile.town,
              city: profile.city,
              district: profile.district,
              state: profile.state,
              pincode: profile.pincode,
              landmark: profile.landmark,
              google_maps_url: profile.google_maps_url,
            });
          }
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  const applySavedAddress = (addr) => {
    setValue('customer_name', addr.full_name || profile?.full_name || '');
    setValue('mobile', addr.mobile || profile?.mobile || '');
    setValue('alt_mobile', addr.alt_mobile || '');
    setValue('house_no', addr.house_no || '');
    setValue('street', addr.street || '');
    setValue('village', addr.village || '');
    setValue('town', addr.town || '');
    setValue('city', addr.city || '');
    setValue('district', addr.district || '');
    setValue('state', addr.state || 'Andhra Pradesh');
    setValue('pincode', addr.pincode || '');
    setValue('landmark', addr.landmark || '');
    setValue('delivery_instructions', addr.delivery_instructions || '');
    setValue('google_maps_url', addr.google_maps_url || '');
  };

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      toast.error('Geolocation is not supported by your browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        setValue('google_maps_url', `https://maps.google.com/?q=${latitude},${longitude}`);
        toast.success('Location link captured!');
      },
      () => {
        toast.error('Could not fetch GPS location. Please paste your Google Maps link manually.');
      }
    );
  };

  const onSubmit = async (values) => {
    if (submitLockRef.current || submitting) return;
    if (!isActive || profile?.is_active === false) {
      toast.error('Your account is currently deactivated. Please contact the dairy administrator.');
      return;
    }
    if (items.length === 0) {
      toast.error('Your cart is empty.');
      return;
    }
    const unavailableItem = items.find((i) => i.is_available === false || Number(i.available_stock ?? 1) <= 0);
    if (unavailableItem) {
      toast.error(`"${unavailableItem.name}" is currently unavailable or out of stock. Please review your cart.`);
      return;
    }
    submitLockRef.current = true;
    setSubmitError('');
    setSubmitting(true);
    try {
      const fullAddress = [
        values.house_no,
        values.street,
        values.village,
        values.town,
        values.city,
        values.district,
        values.state,
        values.pincode,
      ]
        .filter(Boolean)
        .join(', ');

      const result = await placeOrder({
        idempotencyKey: idempotencyKeyRef.current,
        items,
        ...values,
        delivery_address: fullAddress,
      });

      clearCart();
      idempotencyKeyRef.current = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      setConfirmation({
        ...result,
        payment_method: result.payment_method || values.payment_method,
        payment_status: result.payment_status || 'unpaid',
      });
      toast.success(`Order ${result.order_number} confirmed!`);
    } catch (err) {
      const msg = formatDbError(err, 'Could not place order. Please review stock and details.');
      setSubmitError(msg);
      toast.error(msg);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const selectedPaymentMethod = watch('payment_method');

  if (confirmation) {
    const isUpiOrder = confirmation.payment_method === 'upi';
    const upiPayUrl = isUpiOrder
      ? buildUpiPaymentUrl({
          upiId: settings.upi_id,
          payeeName: settings.business_name,
          amount: confirmation.total_amount,
          orderNumber: confirmation.order_number,
        })
      : '';
    const whatsappContact = getPrimaryWhatsAppNumber(settings.whatsapp_number);

    return (
      <div className="max-w-2xl mx-auto px-4 py-8 sm:py-12">
        <div className="rounded-3xl bg-white border border-[#173D32]/12 p-5 sm:p-8 text-center shadow-sm space-y-5">
          <div className="mx-auto h-16 w-16 rounded-full bg-[#DCE7D9] text-[#173D32] flex items-center justify-center">
            <CheckCircle2 className="h-9 w-9" />
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24]">Order Confirmed!</h1>
          <p className="text-sm text-[#4A554E]">
            Thank you for ordering from Aminamma Gari Dairy. Your order total verified by our server is{' '}
            <strong className="text-[#173D32]">{formatCurrency(confirmation.total_amount)}</strong>.
          </p>

          <div className="rounded-2xl bg-[#F8F5EC] border border-[#173D32]/12 p-4 sm:p-5 text-left space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#4A554E]">Order ID</span>
              <span className="font-mono text-sm font-bold text-[#102B24] break-all">{confirmation.order_number}</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#4A554E]">Payment Method</span>
              <span className="text-xs font-bold uppercase text-[#102B24]">
                {isUpiOrder ? 'UPI (Manual Verification)' : 'Cash on Delivery'}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#4A554E]">Payment Status</span>
              <StatusBadge status={confirmation.payment_status || 'unpaid'} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#4A554E]">Private Tracking Token</span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
                    await navigator.clipboard.writeText(confirmation.lookup_token);
                    toast.success('Tracking token copied!');
                  } catch {
                    toast.info('Please copy your tracking token manually from above.');
                  }
                }}
                className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[#173D32] hover:underline cursor-pointer break-all text-left"
              >
                {confirmation.lookup_token}
                <Copy className="h-3.5 w-3.5 shrink-0" />
              </button>
            </div>
            <p className="text-[11px] text-[#4A554E] pt-1">
              Save your Order ID and Tracking Token to track guest orders anytime.
            </p>
          </div>

          {isUpiOrder && (
            <div className="rounded-2xl border border-[#B8754B]/40 bg-[#F5E7DC]/70 p-5 text-left space-y-3">
              <div className="flex items-start gap-2.5">
                <Smartphone className="h-5 w-5 text-[#8F5430] shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs text-[#292D29]">
                  <p className="font-bold text-sm text-[#102B24]">UPI Payment &amp; Verification</p>
                  <p>
                    Online payment gateway auto-verification is not active yet. Your order remains{' '}
                    <strong>Unpaid</strong> until the dairy verifies your UPI transfer.
                  </p>
                </div>
              </div>
              {upiPayUrl ? (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3.5 py-2 border border-[#B8754B]/30 text-xs">
                    <span className="min-w-0 break-all">
                      Dairy UPI ID: <strong className="font-mono text-[#102B24] break-all">{settings.upi_id}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
                          await navigator.clipboard.writeText(settings.upi_id);
                          toast.success('UPI ID copied!');
                        } catch {
                          toast.info('Copy the UPI ID manually above.');
                        }
                      }}
                      className="font-bold text-[#173D32] hover:underline cursor-pointer"
                    >
                      Copy UPI ID
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={upiPayUrl}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white hover:bg-[#102B24]"
                    >
                      <Smartphone className="h-3.5 w-3.5" /> Pay via UPI App
                    </a>
                    <a
                      href={buildWhatsAppUrl(
                        whatsappContact,
                        `Hello Aminamma Gari Dairy, I placed Order ${confirmation.order_number} (${formatCurrency(
                          confirmation.total_amount
                        )}) via UPI. Sharing my payment confirmation.`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] px-4 py-2 text-xs font-bold text-white"
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> Share Payment Ref on WhatsApp
                    </a>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-[#292D29]">
                    Pay via UPI at delivery or message us on WhatsApp to receive the dairy UPI QR/ID.
                  </p>
                  <a
                    href={buildWhatsAppUrl(
                      whatsappContact,
                      `Hello Aminamma Gari Dairy, I placed Order ${confirmation.order_number} (${formatCurrency(
                        confirmation.total_amount
                      )}) and would like your UPI ID/QR to pay.`
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] px-4 py-2 text-xs font-bold text-white"
                  >
                    <MessageCircle className="h-3.5 w-3.5" /> Request UPI QR on WhatsApp
                  </a>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Link
              to={`/track-order?order=${encodeURIComponent(confirmation.order_number)}&token=${encodeURIComponent(confirmation.lookup_token)}`}
              className="rounded-2xl bg-[#173D32] px-6 py-3 text-sm font-bold text-white hover:bg-[#102B24] transition"
            >
              Track Order Live
            </Link>
            <Link
              to="/products"
              className="rounded-2xl border border-[#173D32]/20 bg-[#F8F5EC] px-6 py-3 text-sm font-bold text-[#102B24] hover:bg-[#DCE7D9] transition"
            >
              Continue Shopping
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold text-[#102B24]">No items in cart</h1>
        <Link to="/products" className="inline-flex rounded-2xl bg-[#173D32] px-6 py-3 text-sm font-bold text-white hover:bg-[#102B24]">
          Browse Dairy Products
        </Link>
      </div>
    );
  }

  const fieldCls =
    'w-full min-w-0 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2.5 text-base sm:text-sm focus:border-[#173D32] focus:outline-none';

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div>
        <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#B8754B]">Secure Order Checkout</span>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24] mt-1">{t('checkout.title')}</h1>
      </div>

      {priceUpdateNotice && (priceUpdateNotice.priceChanges?.length > 0 || priceUpdateNotice.availabilityChanges?.length > 0) && (
        <div
          role="status"
          className="rounded-2xl border border-[#B8754B]/45 bg-[#F5E7DC] p-4 text-xs sm:text-sm text-[#102B24] flex flex-wrap items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <RefreshCw className="h-4 w-4 text-[#8F5430] shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <p className="font-bold">Cart updated with latest dairy prices &amp; stock before checkout</p>
              {priceUpdateNotice.priceChanges?.map((chg) => (
                <p key={chg.product_id} className="text-xs text-[#292D29]">
                  {chg.name}: {formatCurrency(chg.oldPrice)} →{' '}
                  <strong className="text-[#173D32]">{formatCurrency(chg.newPrice)}</strong>
                </p>
              ))}
              {priceUpdateNotice.availabilityChanges?.map((chg) => (
                <p key={chg.product_id} className="text-xs text-red-700 font-semibold">
                  {chg.name}: {chg.reason === 'low_stock' ? 'available stock is now below your selected quantity' : 'currently unavailable'}
                </p>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={dismissPriceUpdateNotice}
            className="text-xs font-bold text-[#8F5430] hover:underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {savedAddresses.length > 0 && (
        <div className="rounded-2xl bg-white border border-[#173D32]/12 p-4 shadow-xs">
          <p className="text-xs font-bold uppercase tracking-wider text-[#B8754B] mb-2">
            Use Saved Address
          </p>
          <div className="flex flex-wrap gap-2">
            {savedAddresses.map((addr) => (
              <button
                key={addr.id}
                type="button"
                onClick={() => applySavedAddress(addr)}
                className="rounded-xl border border-[#173D32]/20 bg-[#F8F5EC] px-3 py-2 text-xs font-semibold text-[#102B24] hover:bg-[#DCE7D9] text-left cursor-pointer transition"
              >
                {addr.label}: {addr.house_no}, {addr.street}, {addr.city}
              </button>
            ))}
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="grid lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2 rounded-3xl bg-white border border-[#173D32]/12 p-4 sm:p-6 space-y-5 min-w-0 shadow-xs">
          <h2 className="font-display text-xl font-bold text-[#102B24]">Contact &amp; Delivery Address</h2>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Full Name *</label>
              <input {...register('customer_name')} className={fieldCls} />
              {errors.customer_name && <p className="text-xs text-red-600 mt-1">{errors.customer_name.message}</p>}
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Mobile Number *</label>
              <input {...register('mobile')} placeholder="10-digit mobile" className={fieldCls} />
              {errors.mobile && <p className="text-xs text-red-600 mt-1">{errors.mobile.message}</p>}
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Alternative Number (Optional)</label>
              <input {...register('alt_mobile')} className={fieldCls} />
              {errors.alt_mobile && <p className="text-xs text-red-600 mt-1">{errors.alt_mobile.message}</p>}
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">House / Door No. *</label>
              <input {...register('house_no')} className={fieldCls} />
              {errors.house_no && <p className="text-xs text-red-600 mt-1">{errors.house_no.message}</p>}
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Street / Colony *</label>
              <input {...register('street')} className={fieldCls} />
              {errors.street && <p className="text-xs text-red-600 mt-1">{errors.street.message}</p>}
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Village / Area</label>
              <input {...register('village')} className={fieldCls} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Town / Mandal</label>
              <input {...register('town')} className={fieldCls} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">City *</label>
              <input {...register('city')} className={fieldCls} />
              {errors.city && <p className="text-xs text-red-600 mt-1">{errors.city.message}</p>}
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">District *</label>
              <input {...register('district')} className={fieldCls} />
              {errors.district && <p className="text-xs text-red-600 mt-1">{errors.district.message}</p>}
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">State *</label>
              <input {...register('state')} className={fieldCls} />
              {errors.state && <p className="text-xs text-red-600 mt-1">{errors.state.message}</p>}
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Pincode *</label>
              <input {...register('pincode')} placeholder="6-digit pincode" className={fieldCls} />
              {errors.pincode && <p className="text-xs text-red-600 mt-1">{errors.pincode.message}</p>}
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Nearby Landmark</label>
              <input {...register('landmark')} className={fieldCls} />
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="text-xs font-semibold text-[#102B24] flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-[#173D32]" />
                Google Maps Location Link (Optional)
              </label>
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#173D32] hover:underline cursor-pointer"
              >
                <Navigation className="h-3 w-3" />
                Use My GPS Location
              </button>
            </div>
            <input
              {...register('google_maps_url')}
              placeholder="https://maps.google.com/?q=..."
              className={fieldCls}
            />
            {errors.google_maps_url && (
              <p className="text-xs text-red-600 mt-1">{errors.google_maps_url.message}</p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Delivery Instructions</label>
            <textarea
              {...register('delivery_instructions')}
              rows={2}
              placeholder="e.g., Leave milk bag on gate hook / call on arrival"
              className={fieldCls}
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-4 pt-2 border-t border-gray-100">
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Preferred Delivery Date *</label>
              <input type="date" min={todayStr} {...register('preferred_delivery_date')} className={fieldCls} />
              {errors.preferred_delivery_date && (
                <p className="text-xs text-red-600 mt-1">{errors.preferred_delivery_date.message}</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102B24] mb-1">Preferred Shift *</label>
              <select {...register('preferred_delivery_shift')} className={fieldCls}>
                <option value="morning">Morning ({settings.morning_shift_label})</option>
                <option value="evening">Evening ({settings.evening_shift_label})</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-2">{t('checkout.paymentMethod')}</label>
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="flex items-center gap-2.5 rounded-xl border border-[#173D32]/20 bg-[#F8F5EC]/50 p-3.5 cursor-pointer hover:bg-[#DCE7D9]/40 transition">
                <input type="radio" value="cod" {...register('payment_method')} />
                <span className="text-sm font-semibold text-[#102B24]">{t('checkout.cod')}</span>
              </label>
              <label className="flex items-center gap-2.5 rounded-xl border border-[#173D32]/20 bg-[#F8F5EC]/50 p-3.5 cursor-pointer hover:bg-[#DCE7D9]/40 transition">
                <input type="radio" value="upi" {...register('payment_method')} />
                <span className="text-sm font-semibold text-[#102B24]">{t('checkout.upi')}</span>
              </label>
            </div>
            {selectedPaymentMethod === 'upi' && (
              <div className="mt-2.5 rounded-xl border border-[#B8754B]/40 bg-[#F5E7DC]/70 p-3 text-xs text-[#292D29]">
                Online payment gateway auto-checkout is not enabled yet. Placing this order records it as{' '}
                <strong>Unpaid</strong> for UPI payment on delivery or manual verification
                {settings.upi_id ? ` (${settings.upi_id})` : ''}.
              </div>
            )}
          </div>
        </div>

        {/* Order Review */}
        <div className="rounded-3xl bg-white border border-[#173D32]/12 p-6 space-y-4 shadow-xs">
          <h2 className="font-display text-xl font-bold text-[#102B24]">Review Items</h2>
          <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
            {items.map((item) => (
              <div key={item.product_id} className="flex justify-between text-xs border-b border-gray-100 pb-2">
                <div>
                  <p className="font-bold text-[#102B24]">{item.name}</p>
                  <p className="text-[#4A554E]">
                    {formatQuantity(item.quantity, item.unit_type)} × {formatCurrency(item.price_per_unit)}
                  </p>
                </div>
                <span className="font-bold text-[#102B24]">
                  {formatCurrency(Number(item.quantity) * Number(item.price_per_unit))}
                </span>
              </div>
            ))}
          </div>

          <div className="space-y-2 text-sm pt-2">
            <div className="flex justify-between text-[#4A554E]">
              <span>{t('cart.subtotal')}</span>
              <span>{formatCurrency(subtotal)}</span>
            </div>
            <div className="flex justify-between text-[#4A554E]">
              <span>{t('cart.deliveryCharge')}</span>
              <span>{deliveryCharge === 0 ? t('cart.freeDelivery') : formatCurrency(deliveryCharge)}</span>
            </div>
            <div className="flex justify-between font-bold text-base text-[#102B24] pt-2 border-t border-gray-200">
              <span>{t('cart.total')}</span>
              <span className="text-[#173D32]">{formatCurrency(total)}</span>
            </div>
          </div>

          <div className="rounded-xl bg-[#DCE7D9]/55 p-3 text-[11px] text-[#102B24] flex items-start gap-2">
            <ShieldCheck className="h-4 w-4 text-[#173D32] shrink-0 mt-0.5" />
            <span>Prices and stock availability are verified securely on the server before confirmation.</span>
          </div>

          {submitError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-2xl bg-[#173D32] py-3.5 text-sm font-bold text-white hover:bg-[#102B24] transition disabled:opacity-60 cursor-pointer shadow-xs"
          >
            {submitting
              ? t('checkout.placingOrder')
              : submitError
              ? 'Retry Place Order'
              : t('checkout.placeOrder')}
          </button>
        </div>
      </form>
    </div>
  );
}
