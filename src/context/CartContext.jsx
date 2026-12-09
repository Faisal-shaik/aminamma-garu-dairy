import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useDairySettings } from './DairySettingsContext';
import { detectCartLiveChanges } from '../utils/liveSyncHelpers';

const CartContext = createContext(null);
const CART_STORAGE_KEY = 'agd_cart_v1';

export function CartProvider({ children }) {
  const { settings } = useDairySettings();
  const [priceUpdateNotice, setPriceUpdateNotice] = useState(null);

  const [items, setItems] = useState(() => {
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignore storage quota issues
    }
  }, [items]);

  const addItem = useCallback((product, quantity) => {
    if (!product?.is_available) return { ok: false, reason: 'Product is currently unavailable' };
    const qty = Number(quantity);
    const minQty = Number(product.min_quantity || 0.25);
    const maxQty = Number(product.max_quantity || 20);
    if (!Number.isFinite(qty) || qty <= 0) return { ok: false, reason: 'Invalid quantity' };
    if (qty < minQty) {
      return { ok: false, reason: `Minimum quantity is ${minQty} ${product.unit_type}` };
    }
    if (qty > maxQty) {
      return { ok: false, reason: `Maximum quantity per order is ${maxQty} ${product.unit_type}` };
    }
    if (product.available_stock !== undefined && qty > Number(product.available_stock)) {
      return { ok: false, reason: `Only ${product.available_stock} ${product.unit_type} available` };
    }

    setItems((prev) => {
      const idx = prev.findIndex((item) => item.product_id === product.id);
      if (idx >= 0) {
        const nextQty = Number((prev[idx].quantity + qty).toFixed(3));
        const stockCap =
          product.available_stock !== undefined ? Number(product.available_stock) : maxQty;
        const capped = Math.min(nextQty, maxQty, stockCap);
        const copy = [...prev];
        copy[idx] = {
          ...copy[idx],
          quantity: capped,
          price_per_unit: Number(product.price_per_unit),
          available_stock: Number(product.available_stock),
          is_available: product.is_available,
          min_quantity: minQty,
          max_quantity: maxQty,
        };
        return copy;
      }
      return [
        ...prev,
        {
          product_id: product.id,
          name: product.name,
          name_te: product.name_te,
          milk_type: product.milk_type,
          unit_type: product.unit_type,
          price_per_unit: Number(product.price_per_unit),
          quantity: qty,
          image_url: product.image_url,
          available_stock: Number(product.available_stock),
          is_available: product.is_available,
          min_quantity: minQty,
          max_quantity: maxQty,
        },
      ];
    });
    return { ok: true };
  }, []);

  const updateQuantity = useCallback((productId, nextQty) => {
    const qty = Number(nextQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setItems((prev) => prev.filter((item) => item.product_id !== productId));
      return;
    }
    setItems((prev) =>
      prev.map((item) => {
        if (item.product_id !== productId) return item;
        const minAllowed = Number(item.min_quantity || 0.25);
        const maxQty = Number(item.max_quantity || 20);
        const maxAllowed =
          item.available_stock !== undefined
            ? Math.min(maxQty, Number(item.available_stock))
            : maxQty;
        const effectiveMax = Math.max(0, maxAllowed);
        if (effectiveMax <= 0) {
          return item;
        }
        const clamped = Math.max(Math.min(minAllowed, effectiveMax), Math.min(qty, effectiveMax));
        return {
          ...item,
          quantity: Number(clamped.toFixed(3)),
        };
      })
    );
  }, []);

  const removeItem = useCallback((productId) => {
    setItems((prev) => prev.filter((item) => item.product_id !== productId));
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
    setPriceUpdateNotice(null);
  }, []);

  const dismissPriceUpdateNotice = useCallback(() => {
    setPriceUpdateNotice(null);
  }, []);

  // Sync live product pricing, bounds & availability into cart items when fetched
  const syncWithLiveProducts = useCallback((liveProducts) => {
    if (!Array.isArray(liveProducts)) return { priceChanges: [], availabilityChanges: [] };
    let detected = { priceChanges: [], availabilityChanges: [] };
    setItems((prev) => {
      const res = detectCartLiveChanges(prev, liveProducts);
      detected = {
        priceChanges: res.priceChanges,
        availabilityChanges: res.availabilityChanges,
      };
      if (res.priceChanges.length > 0 || res.availabilityChanges.length > 0) {
        setPriceUpdateNotice({
          priceChanges: res.priceChanges,
          availabilityChanges: res.availabilityChanges,
          updatedAt: Date.now(),
        });
      }
      return res.nextItems;
    });
    return detected;
  }, []);

  const subtotal = items.reduce(
    (sum, item) => sum + Number((Number(item.price_per_unit) * Number(item.quantity)).toFixed(2)),
    0
  );

  const defaultCharge = Number(settings?.default_delivery_charge || 0);
  const freeThreshold = Number(settings?.free_delivery_threshold || 0);
  const deliveryCharge =
    items.length === 0
      ? 0
      : freeThreshold > 0 && subtotal >= freeThreshold
      ? 0
      : defaultCharge;
  const total = subtotal + deliveryCharge;
  const itemCount = items.length;

  return (
    <CartContext.Provider
      value={{
        items,
        itemCount,
        subtotal: Number(subtotal.toFixed(2)),
        deliveryCharge: Number(deliveryCharge.toFixed(2)),
        total: Number(total.toFixed(2)),
        addItem,
        updateQuantity,
        removeItem,
        clearCart,
        syncWithLiveProducts,
        priceUpdateNotice,
        dismissPriceUpdateNotice,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within CartProvider');
  return ctx;
}
