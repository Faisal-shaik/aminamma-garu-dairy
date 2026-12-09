import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ShoppingCart, Trash2, Plus, Minus, ArrowRight, AlertTriangle } from 'lucide-react';
import { useCart } from '../../context/CartContext';
import { useLanguage } from '../../context/LanguageContext';
import { getProducts } from '../../services/catalogService';
import { EmptyState } from '../../components/common/LoadingSpinner';
import { formatCurrency, formatQuantity } from '../../utils/formatters';

export function CartPage() {
  const {
    items,
    subtotal,
    deliveryCharge,
    total,
    updateQuantity,
    removeItem,
    clearCart,
    syncWithLiveProducts,
  } = useCart();
  const { language, t } = useLanguage();
  const navigate = useNavigate();

  useEffect(() => {
    getProducts()
      .then((live) => syncWithLiveProducts(live))
      .catch(() => {});
  }, [syncWithLiveProducts]);

  const hasUnavailable = items.some((item) => {
    const minQty = Number(item.min_quantity || 0.25);
    const maxQty = Number(item.max_quantity || 20);
    const qty = Number(item.quantity);
    return !item.is_available || Number(item.available_stock) < qty || qty < minQty || qty > maxQty;
  });

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-3xl font-bold text-[#143D18]">{t('cart.title')}</h1>
        {items.length > 0 && (
          <button
            type="button"
            onClick={clearCart}
            className="text-xs font-semibold text-red-600 hover:underline cursor-pointer"
          >
            {t('cart.clearCart')}
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon={ShoppingCart}
          title={t('cart.empty')}
          description={t('cart.emptyDesc')}
          action={
            <Link
              to="/products"
              className="inline-flex items-center gap-2 rounded-2xl bg-[#1B5E20] px-6 py-3 text-sm font-bold text-white hover:bg-[#143D18]"
            >
              Browse Fresh Milk
              <ArrowRight className="h-4 w-4" />
            </Link>
          }
        />
      ) : (
        <div className="grid lg:grid-cols-3 gap-6 items-start">
          <div className="lg:col-span-2 space-y-3">
            {items.map((item) => {
              const step = item.unit_type === 'litre' ? 0.25 : 0.5;
              const minQty = Number(item.min_quantity || 0.25);
              const maxQty = Number(item.max_quantity || 20);
              const unavailable =
                !item.is_available ||
                Number(item.available_stock) < Number(item.quantity) ||
                Number(item.quantity) < minQty ||
                Number(item.quantity) > maxQty;
              const name = language === 'te' && item.name_te ? item.name_te : item.name;
              return (
                <div
                  key={item.product_id}
                  className={`rounded-2xl bg-[#FFFDF8] border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-3.5 sm:gap-4 ${
                    unavailable ? 'border-red-300 bg-red-50/40' : 'border-[#1B5E20]/10'
                  }`}
                >
                  <div className="flex items-start sm:items-center gap-3.5 flex-1 min-w-0">
                    <img
                      src={
                        item.image_url ||
                        (item.milk_type === 'buffalo'
                          ? '/images/buffalo-milk.png'
                          : item.milk_type === 'cow'
                          ? '/images/cow-milk.png'
                          : '/images/dairy-products.png')
                      }
                      alt={name}
                      className="h-16 w-16 sm:h-20 sm:w-20 rounded-xl object-cover shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <h3 className="font-display font-bold text-sm sm:text-base text-[#143D18] break-words">{name}</h3>
                      <p className="text-xs text-[#5A645A]">
                        {formatCurrency(item.price_per_unit)} per {item.unit_type}
                      </p>
                      {unavailable && (
                        <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-red-700">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>Unavailable or exceeds stock ({item.available_stock} {item.unit_type})</span>
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 sm:gap-3 pt-2 border-t border-gray-100 sm:border-t-0 sm:pt-0">
                    <div className="flex items-center gap-1 rounded-xl border border-[#1B5E20]/20 bg-white px-1.5 py-1">
                      <button
                        type="button"
                        onClick={() => {
                          const next = Number((item.quantity - step).toFixed(3));
                          updateQuantity(item.product_id, next < minQty ? 0 : next);
                        }}
                        className="p-2 text-[#143D18] hover:bg-[#E6F3E6] rounded-lg cursor-pointer"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="text-xs font-bold min-w-12 text-center">
                        {formatQuantity(item.quantity, item.unit_type)}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.product_id, Number((item.quantity + step).toFixed(3)))}
                        className="p-2 text-[#143D18] hover:bg-[#E6F3E6] rounded-lg cursor-pointer"
                        aria-label="Increase quantity"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <p className="font-display font-bold text-[#1B5E20] min-w-16 text-right">
                      {formatCurrency(Number(item.price_per_unit) * Number(item.quantity))}
                    </p>

                    <button
                      type="button"
                      onClick={() => removeItem(item.product_id)}
                      className="p-2 text-red-500 hover:bg-red-50 rounded-xl cursor-pointer"
                      aria-label="Remove item"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Summary Card */}
          <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-6 space-y-4 shadow-xs">
            <h2 className="font-display text-xl font-bold text-[#143D18]">Order Summary</h2>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between text-[#5A645A]">
                <span>{t('cart.subtotal')}</span>
                <span className="font-semibold text-[#143D18]">{formatCurrency(subtotal)}</span>
              </div>
              <div className="flex justify-between text-[#5A645A]">
                <span>{t('cart.deliveryCharge')}</span>
                <span className="font-semibold text-[#143D18]">
                  {deliveryCharge === 0 ? t('cart.freeDelivery') : formatCurrency(deliveryCharge)}
                </span>
              </div>
              <div className="pt-3 border-t border-gray-200 flex justify-between text-base font-bold text-[#143D18]">
                <span>{t('cart.total')}</span>
                <span className="text-[#1B5E20]">{formatCurrency(total)}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={hasUnavailable}
              onClick={() => navigate('/checkout')}
              className="w-full flex items-center justify-center gap-2 rounded-2xl bg-[#1B5E20] py-3.5 text-sm font-bold text-white hover:bg-[#143D18] transition disabled:opacity-50 cursor-pointer"
            >
              {t('cart.proceedCheckout')}
              <ArrowRight className="h-4 w-4" />
            </button>

            {hasUnavailable && (
              <p className="text-xs text-red-600 text-center">
                Remove or adjust unavailable items before checking out.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
