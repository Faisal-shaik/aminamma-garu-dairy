import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ShoppingCart, Zap, Check, AlertCircle } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useCart } from '../../context/CartContext';
import { useToast } from '../../context/ToastContext';
import { useDairySettings } from '../../context/DairySettingsContext';
import { DairyPicture } from '../common/DairyPicture';
import { formatCurrency, formatQuantity } from '../../utils/formatters';

const LITRE_PRESETS = [
  { label: '250 ml', value: 0.25 },
  { label: '500 ml', value: 0.5 },
  { label: '750 ml', value: 0.75 },
  { label: '1 L', value: 1 },
  { label: '2 L', value: 2 },
];

const UNIT_PRESETS = [
  { label: '0.5', value: 0.5 },
  { label: '1', value: 1 },
  { label: '2', value: 2 },
];

export function ProductCard({ product }) {
  const { language, t } = useLanguage();
  const { addItem } = useCart();
  const { toast } = useToast();
  const { settings } = useDairySettings();
  const navigate = useNavigate();

  const isLitre = product.unit_type === 'litre';
  const presets = isLitre ? LITRE_PRESETS : UNIT_PRESETS;
  const [selectedQty, setSelectedQty] = useState(isLitre ? 1 : 1);
  const [customMode, setCustomMode] = useState(false);
  const [customVal, setCustomVal] = useState('1');
  const [addedFeedback, setAddedFeedback] = useState(false);

  const effectiveQty = customMode ? Number(customVal || 0) : selectedQty;
  const computedPrice = Number(product.price_per_unit || 0) * (effectiveQty > 0 ? effectiveQty : 0);

  const canOrder =
    Boolean(product.is_available) &&
    Number(product.available_stock) > 0 &&
    effectiveQty >= Number(product.min_quantity || 0.25) &&
    effectiveQty <= Number(product.max_quantity || 20) &&
    effectiveQty <= Number(product.available_stock);

  const displayName = language === 'te' && product.name_te ? product.name_te : product.name;
  const displayDesc =
    language === 'te' && product.description_te ? product.description_te : product.description;
  const displayQuality =
    language === 'te' && product.quality_details_te
      ? product.quality_details_te
      : product.quality_details;
  const categoryName =
    language === 'te' && product.categories?.name_te
      ? product.categories.name_te
      : product.categories?.name;

  const showStock = settings.show_stock_to_customers && product.show_stock_to_customer;

  const handleAdd = () => {
    if (!canOrder) {
      toast.error('Please select a valid available quantity.');
      return false;
    }
    const res = addItem(product, effectiveQty);
    if (!res.ok) {
      toast.error(res.reason);
      return false;
    }
    setAddedFeedback(true);
    setTimeout(() => setAddedFeedback(false), 1500);
    toast.success(`${displayName} (${formatQuantity(effectiveQty, product.unit_type)}) added to cart`);
    return true;
  };

  const handleBuyNow = () => {
    if (handleAdd()) {
      navigate('/checkout');
    }
  };

  const fallbackImg =
    product.milk_type === 'buffalo'
      ? '/images/buffalo-milk.png'
      : product.milk_type === 'cow'
      ? '/images/cow-milk.png'
      : '/images/dairy-products.png';

  return (
    <article className="group flex flex-col rounded-3xl bg-white border border-[#173D32]/12 shadow-xs hover:shadow-lg hover:border-[#173D32]/25 transition-all duration-300 overflow-hidden">
      <Link to={`/products/${product.id}`} className="relative aspect-[4/3] overflow-hidden bg-[#DCE7D9]/45">
        <DairyPicture
          src={product.image_url || fallbackImg}
          fallbackSrc={fallbackImg}
          alt={displayName}
          width={800}
          height={597}
          className="h-full w-full object-cover group-hover:scale-105 transition duration-500"
        />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/30 to-transparent" />
        <div className="absolute top-3 inset-x-3 flex items-start justify-between gap-2">
          <div className="flex flex-wrap gap-1.5 min-w-0">
            {categoryName && (
              <span className="rounded-full bg-white/95 backdrop-blur-xs px-2.5 py-1 text-[11px] font-bold text-[#102B24] shadow-xs max-w-full truncate">
                {categoryName}
              </span>
            )}
            <span className="rounded-full bg-[#102B24]/90 px-2.5 py-1 text-[11px] font-semibold text-[#E8B890] capitalize">
              {t(`product.${product.milk_type}`, product.milk_type)}
            </span>
          </div>
          <div className="shrink-0">
            {product.is_available && Number(product.available_stock) > 0 ? (
              <span className="rounded-full bg-[#173D32]/95 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs whitespace-nowrap">
                {t('product.available')}
              </span>
            ) : (
              <span className="rounded-full bg-red-700/95 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs whitespace-nowrap">
                {t('product.outOfStock')}
              </span>
            )}
          </div>
        </div>
      </Link>

      <div className="flex-1 p-4 sm:p-5 flex flex-col justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-2.5">
            <Link to={`/products/${product.id}`} className="min-w-0 flex-1">
              <h3 className="font-display text-base sm:text-lg font-bold text-[#102B24] group-hover:text-[#173D32] transition leading-snug break-words">
                {displayName}
              </h3>
            </Link>
            <div className="text-right shrink-0">
              <p className="font-display text-lg font-bold text-[#173D32]">
                {formatCurrency(product.price_per_unit)}
              </p>
              <p className="text-[11px] text-[#4A554E]">
                {t('product.perLitre')} {product.unit_type}
              </p>
            </div>
          </div>

          {displayDesc && (
            <p className="mt-2 text-xs sm:text-sm text-[#4A554E] line-clamp-2 leading-relaxed">
              {displayDesc}
            </p>
          )}

          {displayQuality && (
            <p className="mt-2.5 rounded-xl bg-[#F8F5EC] border border-[#173D32]/10 px-3 py-2 text-[11px] text-[#102B24] leading-snug">
              {displayQuality}
            </p>
          )}

          {showStock && (
            <p className="mt-2 text-xs font-medium text-[#4A554E]">
              {t('product.stockLeft')}:{' '}
              <span className="font-bold text-[#102B24]">
                {formatQuantity(product.available_stock, product.unit_type)}
              </span>
            </p>
          )}
        </div>

        {/* Quantity Selector */}
        <div className="space-y-2.5 pt-2.5 border-t border-[#173D32]/10">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#102B24]">{t('product.selectQty')}</span>
            <span className="font-bold text-[#173D32]">
              {effectiveQty > 0 ? formatCurrency(computedPrice) : '—'}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {presets.map((preset) => {
              const active = !customMode && selectedQty === preset.value;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setCustomMode(false);
                    setSelectedQty(preset.value);
                  }}
                  className={`rounded-xl px-3 min-h-9 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-[#173D32] text-white shadow-xs'
                      : 'bg-[#F8F5EC] text-[#102B24] border border-[#173D32]/15 hover:bg-[#DCE7D9]/70'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
            {product.allow_custom_quantity && (
              <button
                type="button"
                onClick={() => setCustomMode((v) => !v)}
                className={`rounded-xl px-3 min-h-9 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  customMode
                    ? 'bg-[#B8754B] text-white'
                    : 'bg-[#F8F5EC] text-[#4A554E] border border-[#173D32]/15 hover:bg-[#DCE7D9]/70'
                }`}
              >
                {t('product.customQty')}
              </button>
            )}
          </div>

          {customMode && (
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="0.25"
                min={product.min_quantity || 0.25}
                max={Math.min(Number(product.max_quantity || 20), Number(product.available_stock || 20))}
                value={customVal}
                onChange={(e) => setCustomVal(e.target.value)}
                aria-label={`${displayName} custom quantity`}
                className="w-28 rounded-xl border border-[#173D32]/25 bg-white px-3 py-1.5 text-base sm:text-xs font-semibold focus:border-[#173D32] focus:outline-none"
              />
              <span className="text-xs text-[#4A554E]">{product.unit_type}</span>
            </div>
          )}

          {!product.is_available || Number(product.available_stock) <= 0 ? (
            <div className="flex items-center gap-1.5 rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {t('product.unavailable')}
            </div>
          ) : (
            <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={handleAdd}
                disabled={!canOrder}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#173D32] bg-white px-3 min-h-10 py-2 text-xs font-bold text-[#173D32] hover:bg-[#DCE7D9]/55 transition disabled:opacity-50 cursor-pointer"
              >
                {addedFeedback ? <Check className="h-4 w-4 shrink-0" /> : <ShoppingCart className="h-4 w-4 shrink-0" />}
                <span>{addedFeedback ? 'Added' : t('product.addToCart')}</span>
              </button>
              <button
                type="button"
                onClick={handleBuyNow}
                disabled={!canOrder}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-[#173D32] px-3 min-h-10 py-2 text-xs font-bold text-white hover:bg-[#102B24] transition disabled:opacity-50 cursor-pointer"
              >
                <Zap className="h-4 w-4 text-[#E8B890] shrink-0" />
                <span>{t('product.buyNow')}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
