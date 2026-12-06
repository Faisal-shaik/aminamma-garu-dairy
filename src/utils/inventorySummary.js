/**
 * Computes daily inventory summaries grouped by milk type (`buffalo`, `cow`, `other`).
 * Counts `collection` movements and subtracts `milk_collection_deleted` reversal
 * adjustments (from migration 009) without double-counting duplicate movements or
 * failing on null/missing reference fields.
 */
export function calculateDailyInventorySummary(movements = [], products = [], selectedDate) {
  const safeMovements = Array.isArray(movements) ? movements : [];
  const safeProducts = Array.isArray(products) ? products : [];

  const seenMovementIds = new Set();
  const dayMovs = [];

  for (const m of safeMovements) {
    if (!m || m.movement_date !== selectedDate) continue;
    if (m.id != null) {
      if (seenMovementIds.has(m.id)) continue;
      seenMovementIds.add(m.id);
    }
    dayMovs.push(m);
  }

  const sumByMovementType = (list, movementType) =>
    list.reduce((sum, m) => {
      if (m.movement_type !== movementType) return sum;
      const qty = Number(m.quantity_change);
      return Number.isFinite(qty) ? sum + qty : sum;
    }, 0);

  const calcFor = (type) => {
    const list = dayMovs.filter((m) => m.milk_type === type);
    const seenDeletedRefs = new Set();
    let grossCollected = 0;
    let deletedReversals = 0;

    for (const m of list) {
      const qty = Number(m.quantity_change);
      if (!Number.isFinite(qty)) continue;

      if (m.movement_type === 'collection' && m.reference_type !== 'milk_collection_deleted') {
        grossCollected += qty;
      } else if (
        m.reference_type === 'milk_collection_deleted' &&
        (m.movement_type === 'adjustment' || m.movement_type == null)
      ) {
        if (m.reference_id != null) {
          if (seenDeletedRefs.has(m.reference_id)) continue;
          seenDeletedRefs.add(m.reference_id);
        }
        deletedReversals += Math.abs(qty);
      }
    }

    const collected = Math.max(0, Number((grossCollected - deletedReversals).toFixed(3)));
    const subscriptionRelease = list.reduce((sum, m) => {
      if (m.movement_type === 'order_release' && m.reference_type === 'subscription_delivery_release') {
        const qty = Number(m.quantity_change);
        return Number.isFinite(qty) ? sum + qty : sum;
      }
      return sum;
    }, 0);
    const orderCancellationRelease = list.reduce((sum, m) => {
      if (m.movement_type === 'order_release' && m.reference_type !== 'subscription_delivery_release') {
        const qty = Number(m.quantity_change);
        return Number.isFinite(qty) ? sum + qty : sum;
      }
      return sum;
    }, 0);
    const subAlloc = Math.max(
      0,
      Number((Math.abs(sumByMovementType(list, 'subscription_allocation')) - subscriptionRelease).toFixed(3))
    );
    const ordAlloc = Math.max(
      0,
      Number((Math.abs(sumByMovementType(list, 'order_allocation')) - orderCancellationRelease).toFixed(3))
    );
    const wastage = Math.abs(sumByMovementType(list, 'wastage'));
    const liveProductStock = safeProducts
      .filter((p) => p && p.milk_type === type)
      .reduce((sum, p) => {
        const stock = Number(p.available_stock);
        return Number.isFinite(stock) ? sum + stock : sum;
      }, 0);

    return {
      collected,
      subAlloc,
      ordAlloc,
      wastage,
      liveProductStock,
    };
  };

  return {
    buffalo: calcFor('buffalo'),
    cow: calcFor('cow'),
    other: calcFor('other'),
  };
}
