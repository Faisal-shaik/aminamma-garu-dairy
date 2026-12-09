import { useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ShoppingCart, Zap, ShieldCheck, CalendarSync, AlertCircle } from 'lucide-react';
import { getProductById } from '../../services/catalogService';
import { useLanguage } from '../../context/LanguageContext';
import { useCart } from '../../context/CartContext';
import { useToast } from '../../context/ToastContext';
import { useDairySettings } from '../../context/DairySettingsContext';
import { useLiveSync } from '../../context/LiveSyncContext';
import { DairyPicture } from '../../components/common/DairyPicture';
import { LoadingSpinner } from '../../components/common/LoadingSpinner';
import { formatCurrency, formatQuantity } from '../../utils/formatters';

const LITRE_OPTIONS = [
  { label: '250 ml', value: 0.25 },
  { label: '500 ml', value: 0.5 },
  { label: '750 ml', value: 0.75 },
  { label: '1 Litre', value: 1 },
  { label: '2 Litres', value: 2 },
];
const UNIT_OPTIONS = [0.5, 1, 2];

export function ProductDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { language, t } = useLanguage();
  const { addItem } = useCart();
  const { toast } = useToast();
  const { settings } = useDairySettings();
  const { products } = useLiveSync();

  const liveMatch = products.find((p) => p.id === id) || null;
  const [fetchedProduct, setFetchedProduct] = useState(null);
  const [loading, setLoading] = useState(!liveMatch);
  const [quantity, setQuantity] = useState(1);
  const [customDraft, setCustomDraft] = useState('1');
  const [customMode, setCustomMode] = useState(false);

  useEffect(() => {
    if (liveMatch) {
      setLoading(false);
      return;
    }
    setLoading(true);
    getProductById(id)
      .then((data) => setFetchedProduct(data))
      .catch((err) => console.error(err))
      .finally(() => setLoading(false));
  }, [id, liveMatch]);

  const product = liveMatch || fetchedProduct;

  if (loading) return <LoadingSpinner fullScreen label="Loading product details..." />;
  if (!product) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold text-[#102B24]">Product Not Found</h1>
        <Link to="/products" className="inline-flex items-center gap-2 text-sm font-bold text-[#173D32]">
          <ArrowLeft className="h-4 w-4" /> Back to Products
        </Link>
      </div>
    );
  }

  const displayName = language === 'te' && product.name_te ? product.name_te : product.name;
  const displayDesc =
    language === 'te' && product.description_te ? product.description_te : product.description;
  const displayQuality =
    language === 'te' && product.quality_details_te
      ? product.quality_details_te
      : product.quality_details;
  const fallbackImg =
    product.milk_type === 'buffalo'
      ? '/images/buffalo-milk.png'
      : product.milk_type === 'cow'
      ? '/images/cow-milk.png'
      : '/images/dairy-products.png';

  const effectiveQty = customMode ? Number(customDraft || 0) : Number(quantity);
  const canOrder =
    Boolean(product.is_available) &&
    Number.isFinite(effectiveQty) &&
    effectiveQty >= Number(product.min_quantity || 0.25) &&
    effectiveQty <= Number(product.max_quantity || 20) &&
    Number(product.available_stock) >= effectiveQty;

  const handleAdd = () => {
    const res = addItem(product, effectiveQty);
    if (!res.ok) {
      toast.error(res.reason);
      return false;
    }
    toast.success(`${displayName} added to cart`);
    return true;
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <Link
        to="/products"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#173D32] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Products
      </Link>

      <div className="rounded-3xl bg-white border border-[#173D32]/12 overflow-hidden grid md:grid-cols-2 shadow-sm items-stretch">
        <div className="bg-[#DCE7D9]/40 aspect-[4/3] md:aspect-auto md:flex md:items-center md:justify-center overflow-hidden">
          <DairyPicture
            src={product.image_url || fallbackImg}
            fallbackSrc={fallbackImg}
            alt={displayName}
            width={800}
            height={597}
            priority
            className="h-full w-full object-cover"
          />
        </div>

        <div className="p-5 sm:p-8 lg:p-10 space-y-5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {product.categories?.name && (
              <span className="rounded-full bg-[#DCE7D9] px-3 py-1 text-xs font-bold text-[#102B24]">
                {product.categories.name}
              </span>
            )}
            <span className="rounded-full bg-[#F5E7DC] px-3 py-1 text-xs font-bold text-[#8F5430] capitalize">
              {t(`product.${product.milk_type}`, product.milk_type)}
            </span>
            {product.is_available && Number(product.available_stock) > 0 ? (
              <span className="rounded-full bg-[#DCE7D9]/80 px-3 py-1 text-xs font-bold text-[#173D32]">
                {t('product.available')}
              </span>
            ) : (
              <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-bold text-red-700">
                {t('product.outOfStock')}
              </span>
            )}
          </div>

          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24] break-words">{displayName}</h1>

          <div className="flex items-baseline gap-2">
            <span className="font-display text-3xl font-bold text-[#173D32]">
              {formatCurrency(product.price_per_unit)}
            </span>
            <span className="text-sm text-[#4A554E]">per {product.unit_type}</span>
          </div>

          {displayDesc && <p className="text-sm sm:text-base text-[#4A554E] leading-relaxed">{displayDesc}</p>}

          {displayQuality && (
            <div className="rounded-2xl bg-[#F8F5EC] border border-[#173D32]/10 p-4 flex items-start gap-3">
              <ShieldCheck className="h-5 w-5 text-[#173D32] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold text-[#102B24]">{t('product.qualityDetails')}</p>
                <p className="text-xs text-[#4A554E] mt-0.5 leading-relaxed">{displayQuality}</p>
              </div>
            </div>
          )}

          {settings.show_stock_to_customers && product.show_stock_to_customer && (
            <p className="text-sm font-medium text-[#4A554E]">
              {t('product.stockLeft')}:{' '}
              <span className="font-bold text-[#102B24]">
                {formatQuantity(product.available_stock, product.unit_type)}
              </span>
            </p>
          )}

          {/* Quantity Selector */}
          <div className="space-y-3 pt-3 border-t border-[#173D32]/10">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-[#102B24]">{t('product.selectQty')}</span>
              <span className="text-base font-bold text-[#173D32]">
                {formatCurrency(Number(product.price_per_unit) * (Number.isFinite(effectiveQty) && effectiveQty > 0 ? effectiveQty : 0))}
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              {product.unit_type === 'litre'
                ? LITRE_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => {
                        setCustomMode(false);
                        setQuantity(opt.value);
                        setCustomDraft(String(opt.value));
                      }}
                      className={`rounded-xl px-3.5 py-2 text-xs font-bold transition cursor-pointer ${
                        !customMode && quantity === opt.value
                          ? 'bg-[#173D32] text-white'
                          : 'bg-[#F8F5EC] text-[#102B24] border border-[#173D32]/15 hover:bg-[#DCE7D9]/60'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))
                : UNIT_OPTIONS.map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => {
                        setCustomMode(false);
                        setQuantity(val);
                        setCustomDraft(String(val));
                      }}
                      className={`rounded-xl px-3.5 py-2 text-xs font-bold transition cursor-pointer ${
                        !customMode && quantity === val
                          ? 'bg-[#173D32] text-white'
                          : 'bg-[#F8F5EC] text-[#102B24] border border-[#173D32]/15 hover:bg-[#DCE7D9]/60'
                      }`}
                    >
                      {formatQuantity(val, product.unit_type)}
                    </button>
                  ))}
            </div>

            {product.allow_custom_quantity && (
              <div className="flex items-center gap-3">
                <label className="text-xs font-semibold text-[#4A554E]">Custom ({product.unit_type}):</label>
                <input
                  type="number"
                  step="0.25"
                  min={product.min_quantity || 0.25}
                  max={Math.min(Number(product.max_quantity || 20), Number(product.available_stock || 20))}
                  value={customMode ? customDraft : String(quantity)}
                  onChange={(e) => {
                    setCustomMode(true);
                    setCustomDraft(e.target.value);
                  }}
                  className="w-28 rounded-xl border border-[#173D32]/25 bg-white px-3 py-2 text-base sm:text-sm font-bold"
                />
              </div>
            )}
          </div>

          {!product.is_available || Number(product.available_stock) <= 0 ? (
            <div className="flex items-center gap-2 rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-semibold text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{t('product.unavailable')}</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={handleAdd}
                disabled={!canOrder}
                className="flex items-center justify-center gap-2 rounded-2xl border-2 border-[#173D32] bg-white px-4 py-3.5 text-sm font-bold text-[#173D32] hover:bg-[#DCE7D9]/55 transition disabled:opacity-50 cursor-pointer"
              >
                <ShoppingCart className="h-4 w-4 shrink-0" />
                {t('product.addToCart')}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (handleAdd()) navigate('/checkout');
                }}
                disabled={!canOrder}
                className="flex items-center justify-center gap-2 rounded-2xl bg-[#173D32] px-4 py-3.5 text-sm font-bold text-white hover:bg-[#102B24] transition disabled:opacity-50 cursor-pointer"
              >
                <Zap className="h-4 w-4 text-[#E8B890] shrink-0" />
                {t('product.buyNow')}
              </button>
            </div>
          )}

          {product.is_subscription_eligible && (
            <Link
              to="/subscriptions"
              className="flex items-center justify-center gap-2 rounded-2xl bg-[#F5E7DC] border border-[#B8754B]/25 px-4 py-3 text-xs font-bold text-[#102B24] hover:bg-[#eed8c7] transition"
            >
              <CalendarSync className="h-4 w-4 text-[#8F5430]" />
              Subscribe to daily delivery for this milk →
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
