export const PUBLIC_REALTIME_TABLES = [
  'dairy_settings',
  'products',
  'categories',
  'promotions',
];

/**
 * Compares saved cart items against newly fetched live products, returning updated items
 * alongside any price or availability changes so customers are clearly informed before checkout.
 */
export function detectCartLiveChanges(prevItems, liveProducts) {
  if (!Array.isArray(prevItems) || prevItems.length === 0 || !Array.isArray(liveProducts)) {
    return {
      nextItems: Array.isArray(prevItems) ? prevItems : [],
      priceChanges: [],
      availabilityChanges: [],
    };
  }

  const productMap = new Map(liveProducts.map((p) => [p.id, p]));
  const priceChanges = [];
  const availabilityChanges = [];

  const nextItems = prevItems.map((item) => {
    const live = productMap.get(item.product_id);
    if (!live) {
      if (item.is_available !== false) {
        availabilityChanges.push({
          product_id: item.product_id,
          name: item.name,
          reason: 'removed',
        });
      }
      return {
        ...item,
        is_available: false,
        available_stock: 0,
      };
    }

    const oldPrice = Number(item.price_per_unit);
    const newPrice = Number(live.price_per_unit);
    if (Number.isFinite(oldPrice) && Number.isFinite(newPrice) && oldPrice !== newPrice) {
      priceChanges.push({
        product_id: item.product_id,
        name: live.name || item.name,
        oldPrice,
        newPrice,
      });
    }

    const prevAvail = Boolean(item.is_available);
    const nextAvail = Boolean(live.is_available);
    const nextStock = Number(live.available_stock);
    if ((prevAvail && !nextAvail) || (nextStock < Number(item.quantity) && Number(item.available_stock) >= Number(item.quantity))) {
      availabilityChanges.push({
        product_id: item.product_id,
        name: live.name || item.name,
        reason: !nextAvail ? 'unavailable' : 'low_stock',
      });
    }

    return {
      ...item,
      name: live.name,
      name_te: live.name_te,
      price_per_unit: newPrice,
      available_stock: nextStock,
      is_available: nextAvail,
      image_url: live.image_url,
      min_quantity: Number(live.min_quantity || 0.25),
      max_quantity: Number(live.max_quantity || 20),
    };
  });

  return { nextItems, priceChanges, availabilityChanges };
}

/**
 * Opens a single Supabase Realtime channel scoped strictly to public storefront tables
 * (dairy_settings, products, categories, promotions). Never broadcasts private customer tables.
 */
export function subscribePublicStorefrontRealtime({
  supabaseClient,
  onTableChange,
  onStatus,
} = {}) {
  if (!supabaseClient || typeof supabaseClient.channel !== 'function') {
    onStatus?.('fallback');
    return () => {};
  }

  let channel = null;
  try {
    channel = supabaseClient.channel('public-storefront-sync');
    for (const table of PUBLIC_REALTIME_TABLES) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        (payload) => {
          onTableChange?.(table, payload);
        }
      );
    }

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        onStatus?.('subscribed');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        onStatus?.('fallback');
      }
    });
  } catch {
    onStatus?.('fallback');
    return () => {};
  }

  return () => {
    try {
      if (channel && typeof supabaseClient.removeChannel === 'function') {
        supabaseClient.removeChannel(channel);
      } else if (channel && typeof channel.unsubscribe === 'function') {
        channel.unsubscribe();
      }
    } catch {
      // Safe cleanup guard
    }
  };
}
