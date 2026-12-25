import { addDaysIST, getMonthStartIST, getTodayIST } from './istDate';

export const ROUND_STOCK_QTY = (val) => Number(Number(val || 0).toFixed(4));
export const DISPLAY_STOCK_QTY = (val) => Number(Number(val || 0).toFixed(2));
export const ROUND_MONEY = (val) => Number(Number(val || 0).toFixed(2));

export const PREDEFINED_STOCK_UNITS = [
  { code: 'kg', name: 'Kilogram (kg)' },
  { code: 'g', name: 'Gram (g)' },
  { code: 'L', name: 'Litre (L)' },
  { code: 'ml', name: 'Millilitre (ml)' },
  { code: 'bundle', name: 'Bundle' },
  { code: 'bag', name: 'Bag' },
  { code: 'packet', name: 'Packet' },
  { code: 'piece', name: 'Piece' },
  { code: 'box', name: 'Box' },
  { code: 'bottle', name: 'Bottle' },
  { code: 'other', name: 'Other / Custom Unit' },
];

export const DEFAULT_STOCK_CATEGORIES = [
  'Cattle Feed & Fodder',
  'Packaging & Containers',
  'Cleaning & Sanitization',
  'Veterinary & Supplements',
  'Equipment & Consumables',
];

export const STOCK_MOVEMENT_TYPES = [
  { value: 'damaged', label: 'Damaged Stock', sign: -1, group: 'wastage' },
  { value: 'expired', label: 'Expired Stock', sign: -1, group: 'wastage' },
  { value: 'spillage_wastage', label: 'Spillage / Wastage', sign: -1, group: 'wastage' },
  { value: 'positive_adjustment', label: 'Stock Correction (+ Add)', sign: 1, group: 'adjustment' },
  { value: 'negative_adjustment', label: 'Stock Correction (- Deduct)', sign: -1, group: 'adjustment' },
  { value: 'returned_to_supplier', label: 'Stock Returned to Supplier (-)', sign: -1, group: 'adjustment' },
  { value: 'received_as_return', label: 'Stock Received as Return (+)', sign: 1, group: 'adjustment' },
];

export const PAYMENT_STATUS_OPTIONS = [
  { value: 'paid', label: 'Paid' },
  { value: 'pending', label: 'Pending' },
  { value: 'partially_paid', label: 'Partially Paid' },
];

export function normalizeStockCode(value) {
  return String(value || '')
    .trim()
    .replace(/\s+/g, '-')
    .toUpperCase();
}

export function normalizeUnitLabel(value) {
  return String(value || '').trim().toLowerCase();
}

/**
 * Resolves explicit Admin-configured conversion factor for (stockItem, unitEntered) -> base_unit.
 * Never assumes a universal bundle/bag/box size; requires an explicit conversion entry
 * when unitEntered differs from item.base_unit.
 */
export function resolveUnitConversionFactor(item, unitEntered, conversions = []) {
  if (!item || !item.base_unit) {
    return { valid: false, factor: null, reason: 'Stock item base unit is missing.' };
  }
  const entered = String(unitEntered || '').trim();
  const baseUnit = String(item.base_unit || '').trim();
  if (!entered) {
    return { valid: false, factor: null, reason: 'Please select a unit.' };
  }
  if (normalizeUnitLabel(entered) === normalizeUnitLabel(baseUnit)) {
    return { valid: true, factor: 1, baseUnit, enteredUnit: baseUnit, reason: '' };
  }

  const match = (conversions || []).find(
    (c) =>
      c.stock_item_id === item.id &&
      c.is_active !== false &&
      normalizeUnitLabel(c.from_unit) === normalizeUnitLabel(entered) &&
      normalizeUnitLabel(c.to_unit) === normalizeUnitLabel(baseUnit)
  );

  if (!match || !(Number(match.conversion_factor) > 0)) {
    return {
      valid: false,
      factor: null,
      reason: `No unit conversion configured for "${item.name}" from "${entered}" to "${baseUnit}". Configure conversion first (e.g. 1 ${entered} = X ${baseUnit}).`,
    };
  }

  return {
    valid: true,
    factor: Number(match.conversion_factor),
    baseUnit,
    enteredUnit: match.from_unit,
    reason: '',
  };
}

/**
 * Converts an entered quantity into item base units and validates positivity.
 */
export function convertToBaseQuantity(rawQuantity, factor) {
  if (rawQuantity === '' || rawQuantity === null || rawQuantity === undefined) {
    return { valid: false, quantityEntered: null, quantityBase: null, reason: 'Quantity is required.' };
  }
  const qty = Number(rawQuantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    return {
      valid: false,
      quantityEntered: null,
      quantityBase: null,
      reason: 'Quantity must be greater than zero.',
    };
  }
  const conv = Number(factor);
  if (!Number.isFinite(conv) || conv <= 0) {
    return {
      valid: false,
      quantityEntered: null,
      quantityBase: null,
      reason: 'Conversion factor must be greater than zero.',
    };
  }
  return {
    valid: true,
    quantityEntered: ROUND_STOCK_QTY(qty),
    quantityBase: ROUND_STOCK_QTY(qty * conv),
    reason: '',
  };
}

/**
 * Automatically calculates subtotal, landed total purchase cost, and effective base rate.
 * Example: 100 kg * Rs.40 = Rs.4,000 (+ Rs.0 expenses = Rs.4,000).
 */
export function calculatePurchaseTotals({ quantityEntered, pricePerUnit, additionalExpenses = 0 }) {
  const qty = Number(quantityEntered || 0);
  const rate = Number(pricePerUnit || 0);
  const extra = Number(additionalExpenses || 0);
  if (!Number.isFinite(qty) || qty <= 0) {
    return {
      valid: false,
      subtotalCost: 0,
      totalCost: 0,
      reason: 'Purchase quantity must be greater than zero.',
    };
  }
  if (!Number.isFinite(rate) || rate < 0) {
    return {
      valid: false,
      subtotalCost: 0,
      totalCost: 0,
      reason: 'Price per unit cannot be negative.',
    };
  }
  if (!Number.isFinite(extra) || extra < 0) {
    return {
      valid: false,
      subtotalCost: 0,
      totalCost: 0,
      reason: 'Additional purchase expenses cannot be negative.',
    };
  }
  const subtotalCost = ROUND_MONEY(qty * rate);
  const totalCost = ROUND_MONEY(subtotalCost + extra);
  return { valid: true, subtotalCost, totalCost, reason: '' };
}

/**
 * Checks whether a stock deduction would drive stock negative without explicit admin override.
 */
export function validateStockDeduction({
  currentAvailable,
  deductionBaseQty,
  allowNegativeOverride = false,
  transactionType = 'usage',
}) {
  const avail = Number(currentAvailable || 0);
  const deduct = Number(deductionBaseQty || 0);
  if (!Number.isFinite(deduct) || deduct <= 0) {
    return { valid: false, resultingAvailable: avail, reason: 'Quantity must be greater than zero.' };
  }
  const resultingAvailable = ROUND_STOCK_QTY(avail - deduct);
  if (resultingAvailable < 0) {
    const canOverride = Boolean(allowNegativeOverride) && transactionType === 'negative_adjustment';
    if (!canOverride) {
      return {
        valid: false,
        resultingAvailable,
        reason: `Insufficient stock: available ${DISPLAY_STOCK_QTY(avail)}, deduction would leave ${DISPLAY_STOCK_QTY(resultingAvailable)}. Record an authorized Stock Correction override only if intentional.`,
      };
    }
  }
  return { valid: true, resultingAvailable, reason: '' };
}

export function getMovementSign(transactionType) {
  const hit = STOCK_MOVEMENT_TYPES.find((t) => t.value === transactionType);
  return hit ? hit.sign : 0;
}

export function isWastageType(transactionType) {
  return ['damaged', 'expired', 'spillage_wastage'].includes(transactionType);
}

/**
 * Calculates complete stock quantities, weighted-average purchase rate, distinct purchase cost,
 * consumption cost, wastage cost, and current remaining stock valuation for a single item.
 *
 * Formula:
 *   Available Stock = Opening Stock + Purchases + Positive Adjustments - Usage - Wastage - Negative Adjustments
 *   Weighted-Average Rate = Total Purchase Cost / Total Purchased Quantity (in base unit)
 */
export function computeStockItemMetrics(item, purchases = [], usages = [], adjustments = []) {
  const itemPurchases = (purchases || []).filter((p) => p.stock_item_id === item.id);
  const itemUsages = (usages || []).filter((u) => u.stock_item_id === item.id);
  const itemAdjustments = (adjustments || []).filter((a) => a.stock_item_id === item.id);

  const openingQty = ROUND_STOCK_QTY(item.opening_quantity || 0);
  const openingRate = Number(item.opening_rate || 0);

  let purchasedQty = 0;
  let totalPurchaseCost = 0;
  let subtotalPurchaseCost = 0;

  for (const p of itemPurchases) {
    const qBase = Number(p.quantity_base || 0);
    const sub =
      p.subtotal_cost !== undefined && p.subtotal_cost !== null
        ? Number(p.subtotal_cost)
        : ROUND_MONEY(Number(p.quantity_entered || 0) * Number(p.price_per_entered_unit || 0));
    const tot =
      p.total_cost !== undefined && p.total_cost !== null
        ? Number(p.total_cost)
        : ROUND_MONEY(sub + Number(p.additional_expenses || 0));

    purchasedQty += qBase;
    subtotalPurchaseCost += sub;
    totalPurchaseCost += tot;
  }

  let usedQty = 0;
  for (const u of itemUsages) {
    usedQty += Number(u.quantity_base || 0);
  }

  let positiveAdjustmentsQty = 0;
  let negativeAdjustmentsQty = 0;
  let wastageQty = 0;
  let returnedToSupplierQty = 0;
  let receivedAsReturnQty = 0;

  for (const a of itemAdjustments) {
    const qBase = Number(a.quantity_base || 0);
    if (a.transaction_type === 'positive_adjustment') {
      positiveAdjustmentsQty += qBase;
    } else if (a.transaction_type === 'received_as_return') {
      receivedAsReturnQty += qBase;
      positiveAdjustmentsQty += qBase;
    } else if (isWastageType(a.transaction_type)) {
      wastageQty += qBase;
    } else if (a.transaction_type === 'returned_to_supplier') {
      returnedToSupplierQty += qBase;
      negativeAdjustmentsQty += qBase;
    } else if (a.transaction_type === 'negative_adjustment') {
      negativeAdjustmentsQty += qBase;
    }
  }

  const availableQty = ROUND_STOCK_QTY(
    openingQty +
      purchasedQty +
      positiveAdjustmentsQty -
      usedQty -
      wastageQty -
      negativeAdjustmentsQty
  );

  // Weighted-average costing strictly from purchases of the same item (falls back to opening_rate only when 0 purchases exist)
  const weightedAvgRate =
    purchasedQty > 0
      ? Number((totalPurchaseCost / purchasedQty).toFixed(4))
      : openingRate > 0
      ? Number(openingRate.toFixed(4))
      : 0;

  const consumptionCost = ROUND_MONEY(usedQty * weightedAvgRate);
  const wastageCost = ROUND_MONEY(wastageQty * weightedAvgRate);
  const currentStockValue = ROUND_MONEY(Math.max(0, availableQty) * weightedAvgRate);

  const minAlertQty = Number(item.min_alert_quantity || 0);
  let stockStatus = 'available';
  if (availableQty <= 0) {
    stockStatus = 'out_of_stock';
  } else if (minAlertQty > 0 && availableQty <= minAlertQty) {
    stockStatus = 'low_stock';
  }

  return {
    itemId: item.id,
    openingQty: ROUND_STOCK_QTY(openingQty),
    purchasedQty: ROUND_STOCK_QTY(purchasedQty),
    positiveAdjustmentsQty: ROUND_STOCK_QTY(positiveAdjustmentsQty),
    receivedAsReturnQty: ROUND_STOCK_QTY(receivedAsReturnQty),
    usedQty: ROUND_STOCK_QTY(usedQty),
    wastageQty: ROUND_STOCK_QTY(wastageQty),
    returnedToSupplierQty: ROUND_STOCK_QTY(returnedToSupplierQty),
    negativeAdjustmentsQty: ROUND_STOCK_QTY(negativeAdjustmentsQty),
    availableQty,
    weightedAvgRate,
    subtotalPurchaseCost: ROUND_MONEY(subtotalPurchaseCost),
    totalPurchaseCost: ROUND_MONEY(totalPurchaseCost),
    consumptionCost,
    wastageCost,
    currentStockValue,
    stockStatus,
    minAlertQty,
    purchaseCount: itemPurchases.length,
    usageCount: itemUsages.length,
    adjustmentCount: itemAdjustments.length,
  };
}

/**
 * Resolves quick preset date ranges in IST.
 */
export function resolveStockDateRange(preset = 'month', customStart = '', customEnd = '', now = new Date()) {
  const today = getTodayIST(now);
  if (preset === 'today') return { startDate: today, endDate: today };
  if (preset === 'week') return { startDate: addDaysIST(today, -6), endDate: today };
  if (preset === 'month') return { startDate: getMonthStartIST(now), endDate: today };
  if (preset === '30days') return { startDate: addDaysIST(today, -29), endDate: today };
  if (preset === 'custom') {
    return {
      startDate: customStart || addDaysIST(today, -29),
      endDate: customEnd || today,
    };
  }
  return { startDate: getMonthStartIST(now), endDate: today };
}

/**
 * Computes dashboard KPIs, charts (daily consumption, monthly consumption,
 * purchase expenditure, category distribution, low-stock trend), and low-stock list.
 */
export function computeStockDashboardSummary(
  items = [],
  purchases = [],
  usages = [],
  adjustments = [],
  { startDate = '', endDate = '', categoryFilter = 'all', supplierFilter = 'all', todayStr = getTodayIST() } = {}
) {
  const activeItems = (items || []).filter((it) => {
    if (it.is_active === false) return false;
    if (categoryFilter !== 'all' && it.category_name !== categoryFilter) return false;
    return true;
  });

  const itemById = new Map((items || []).map((i) => [i.id, i]));
  const filteredIds = new Set(activeItems.map((i) => i.id));

  const inRange = (d) => (!startDate || d >= startDate) && (!endDate || d <= endDate);

  const metricsByItem = new Map();
  let availableStockItemsCount = 0;
  let lowStockItemsCount = 0;
  let outOfStockItemsCount = 0;
  let totalPurchaseValue = 0;
  let currentRemainingStockValue = 0;
  let totalConsumptionCost = 0;
  let todayUsageCount = 0;
  let todayUsageBaseTotal = 0;
  let todayWastageCount = 0;
  let todayWastageBaseTotal = 0;

  const lowStockAlerts = [];
  const categoryValueMap = new Map();

  for (const item of activeItems) {
    const itemPurchasesAll = purchases.filter((p) => {
      if (p.stock_item_id !== item.id) return false;
      if (
        supplierFilter !== 'all' &&
        String(p.supplier_name || '').trim().toLowerCase() !== supplierFilter.toLowerCase()
      ) {
        return false;
      }
      return true;
    });
    const m = computeStockItemMetrics(item, itemPurchasesAll, usages, adjustments);
    metricsByItem.set(item.id, m);

    if (m.availableQty > 0) availableStockItemsCount += 1;
    if (m.stockStatus === 'low_stock') {
      lowStockItemsCount += 1;
      lowStockAlerts.push({ item, metrics: m });
    } else if (m.stockStatus === 'out_of_stock') {
      outOfStockItemsCount += 1;
      lowStockAlerts.push({ item, metrics: m });
    }

    totalPurchaseValue += m.totalPurchaseCost;
    currentRemainingStockValue += m.currentStockValue;
    totalConsumptionCost += m.consumptionCost;

    const catEntry = categoryValueMap.get(item.category_name) || {
      category: item.category_name,
      itemCount: 0,
      stockValue: 0,
      availableUnitsSum: 0,
    };
    catEntry.itemCount += 1;
    catEntry.stockValue = ROUND_MONEY(catEntry.stockValue + m.currentStockValue);
    catEntry.availableUnitsSum = ROUND_STOCK_QTY(catEntry.availableUnitsSum + Math.max(0, m.availableQty));
    categoryValueMap.set(item.category_name, catEntry);
  }

  const dailyUsageMap = new Map();
  const monthlyUsageMap = new Map();
  const purchaseSpendMap = new Map();
  const wastageDateMap = new Map();

  for (const u of usages || []) {
    if (!filteredIds.has(u.stock_item_id)) continue;
    const m = metricsByItem.get(u.stock_item_id);
    const rate = m?.weightedAvgRate || 0;
    const cost = ROUND_MONEY(Number(u.quantity_base || 0) * rate);
    if (u.usage_date === todayStr) {
      todayUsageCount += 1;
      todayUsageBaseTotal += Number(u.quantity_base || 0);
    }
    if (inRange(u.usage_date)) {
      const dEntry = dailyUsageMap.get(u.usage_date) || {
        date: u.usage_date,
        quantityBase: 0,
        consumptionCost: 0,
        entries: 0,
      };
      dEntry.quantityBase = ROUND_STOCK_QTY(dEntry.quantityBase + Number(u.quantity_base || 0));
      dEntry.consumptionCost = ROUND_MONEY(dEntry.consumptionCost + cost);
      dEntry.entries += 1;
      dailyUsageMap.set(u.usage_date, dEntry);
    }
    const monthKey = String(u.usage_date || '').slice(0, 7);
    if (monthKey) {
      const mEntry = monthlyUsageMap.get(monthKey) || {
        month: monthKey,
        quantityBase: 0,
        consumptionCost: 0,
      };
      mEntry.quantityBase = ROUND_STOCK_QTY(mEntry.quantityBase + Number(u.quantity_base || 0));
      mEntry.consumptionCost = ROUND_MONEY(mEntry.consumptionCost + cost);
      monthlyUsageMap.set(monthKey, mEntry);
    }
  }

  for (const p of purchases || []) {
    if (!filteredIds.has(p.stock_item_id)) continue;
    if (
      supplierFilter !== 'all' &&
      String(p.supplier_name || '').trim().toLowerCase() !== supplierFilter.toLowerCase()
    ) {
      continue;
    }
    if (inRange(p.purchase_date)) {
      const pEntry = purchaseSpendMap.get(p.purchase_date) || {
        date: p.purchase_date,
        purchaseCost: 0,
        quantityBase: 0,
      };
      pEntry.purchaseCost = ROUND_MONEY(pEntry.purchaseCost + Number(p.total_cost || 0));
      pEntry.quantityBase = ROUND_STOCK_QTY(pEntry.quantityBase + Number(p.quantity_base || 0));
      purchaseSpendMap.set(p.purchase_date, pEntry);
    }
  }

  for (const a of adjustments || []) {
    if (!filteredIds.has(a.stock_item_id)) continue;
    if (isWastageType(a.transaction_type)) {
      if (a.transaction_date === todayStr) {
        todayWastageCount += 1;
        todayWastageBaseTotal += Number(a.quantity_base || 0);
      }
      if (inRange(a.transaction_date)) {
        const m = metricsByItem.get(a.stock_item_id);
        const wCost = ROUND_MONEY(Number(a.quantity_base || 0) * (m?.weightedAvgRate || 0));
        const wEntry = wastageDateMap.get(a.transaction_date) || {
          date: a.transaction_date,
          wastageQty: 0,
          wastageCost: 0,
        };
        wEntry.wastageQty = ROUND_STOCK_QTY(wEntry.wastageQty + Number(a.quantity_base || 0));
        wEntry.wastageCost = ROUND_MONEY(wEntry.wastageCost + wCost);
        wastageDateMap.set(a.transaction_date, wEntry);
      }
    }
  }

  // Low-stock trends: evaluate count of active items at or below alert threshold over recent timeline dates
  const trendDatesSet = new Set();
  for (let i = 6; i >= 0; i -= 1) {
    trendDatesSet.add(addDaysIST(todayStr, -i));
  }
  const lowStockTrendSeries = Array.from(trendDatesSet)
    .sort()
    .map((d) => {
      let lowCount = 0;
      let outCount = 0;
      for (const item of activeItems) {
        const pSub = purchases.filter((p) => p.stock_item_id === item.id && p.purchase_date <= d);
        const uSub = usages.filter((u) => u.stock_item_id === item.id && u.usage_date <= d);
        const aSub = adjustments.filter((a) => a.stock_item_id === item.id && a.transaction_date <= d);
        const m = computeStockItemMetrics(item, pSub, uSub, aSub);
        if (m.availableQty <= 0) outCount += 1;
        else if (m.minAlertQty > 0 && m.availableQty <= m.minAlertQty) lowCount += 1;
      }
      return { date: d, lowStockCount: lowCount, outOfStockCount: outCount };
    });

  // Sort low-stock alerts with out-of-stock first
  lowStockAlerts.sort((a, b) => a.metrics.availableQty - b.metrics.availableQty);

  const uniqueSuppliers = Array.from(
    new Set(
      [
        ...(items || []).map((i) => i.supplier_name),
        ...(purchases || []).map((p) => p.supplier_name),
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
    )
  ).sort();

  const uniqueCategories = Array.from(
    new Set((items || []).map((i) => String(i.category_name || '').trim()).filter(Boolean))
  ).sort();

  return {
    kpis: {
      totalItems: activeItems.length,
      availableItems: availableStockItemsCount,
      lowStockItems: lowStockItemsCount,
      outOfStockItems: outOfStockItemsCount,
      totalPurchaseValue: ROUND_MONEY(totalPurchaseValue),
      currentRemainingStockValue: ROUND_MONEY(currentRemainingStockValue),
      totalConsumptionCost: ROUND_MONEY(totalConsumptionCost),
      todayUsageCount,
      todayUsageBaseTotal: ROUND_STOCK_QTY(todayUsageBaseTotal),
      todayWastageCount,
      todayWastageBaseTotal: ROUND_STOCK_QTY(todayWastageBaseTotal),
    },
    metricsByItem,
    lowStockAlerts,
    dailyConsumptionSeries: Array.from(dailyUsageMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    monthlyConsumptionSeries: Array.from(monthlyUsageMap.values()).sort((a, b) =>
      a.month.localeCompare(b.month)
    ),
    purchaseExpenditureSeries: Array.from(purchaseSpendMap.values()).sort((a, b) =>
      a.date.localeCompare(b.date)
    ),
    categoryDistributionSeries: Array.from(categoryValueMap.values()).sort(
      (a, b) => b.stockValue - a.stockValue
    ),
    wastageTrendSeries: Array.from(wastageDateMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    lowStockTrendSeries,
    uniqueSuppliers,
    uniqueCategories,
    itemById,
  };
}

/**
 * Builds chronological ledger, supplier history, weighted-average cost history,
 * and stock value progression for a single stock item.
 */
export function buildStockItemHistory(item, purchases = [], usages = [], adjustments = []) {
  if (!item) {
    return {
      metrics: null,
      purchases: [],
      usages: [],
      wastages: [],
      adjustments: [],
      supplierHistory: [],
      costHistory: [],
      valueTimeline: [],
    };
  }

  const itemPurchases = [...(purchases || [])]
    .filter((p) => p.stock_item_id === item.id)
    .sort((a, b) => String(a.purchase_date).localeCompare(String(b.purchase_date)) || String(a.created_at || '').localeCompare(String(b.created_at || '')));

  const itemUsages = [...(usages || [])]
    .filter((u) => u.stock_item_id === item.id)
    .sort((a, b) => String(b.usage_date).localeCompare(String(a.usage_date)) || String(b.created_at || '').localeCompare(String(a.created_at || '')));

  const itemAdjAll = [...(adjustments || [])]
    .filter((a) => a.stock_item_id === item.id)
    .sort((a, b) => String(b.transaction_date).localeCompare(String(a.transaction_date)) || String(b.created_at || '').localeCompare(String(a.created_at || '')));

  const itemWastages = itemAdjAll.filter((a) => isWastageType(a.transaction_type));
  const itemAdjustments = itemAdjAll.filter((a) => !isWastageType(a.transaction_type));

  // Supplier aggregate history
  const supMap = new Map();
  for (const p of itemPurchases) {
    const key = String(p.supplier_name || 'Unknown').trim();
    const cur = supMap.get(key) || {
      supplierName: key,
      purchasesCount: 0,
      totalQtyBase: 0,
      totalSpend: 0,
      lastPurchaseDate: p.purchase_date,
    };
    cur.purchasesCount += 1;
    cur.totalQtyBase = ROUND_STOCK_QTY(cur.totalQtyBase + Number(p.quantity_base || 0));
    cur.totalSpend = ROUND_MONEY(cur.totalSpend + Number(p.total_cost || 0));
    if (p.purchase_date > cur.lastPurchaseDate) cur.lastPurchaseDate = p.purchase_date;
    supMap.set(key, cur);
  }

  // Chronological events to compute running balance, weighted avg rate & stock value history
  const events = [
    ...itemPurchases.map((p) => ({
      id: `p-${p.id}`,
      date: p.purchase_date,
      created_at: p.created_at || '',
      kind: 'purchase',
      deltaBase: Number(p.quantity_base || 0),
      totalCost: Number(p.total_cost || 0),
      detail: `Purchased ${p.quantity_entered} ${p.unit_entered} from ${p.supplier_name}`,
      ratePerBase:
        Number(p.quantity_base || 0) > 0
          ? Number((Number(p.total_cost || 0) / Number(p.quantity_base)).toFixed(4))
          : 0,
    })),
    ...itemUsages.map((u) => ({
      id: `u-${u.id}`,
      date: u.usage_date,
      created_at: u.created_at || '',
      kind: 'usage',
      deltaBase: -Number(u.quantity_base || 0),
      totalCost: 0,
      detail: `Usage: ${u.purpose} (${u.used_where})`,
      ratePerBase: null,
    })),
    ...itemAdjAll.map((a) => {
      const sign = getMovementSign(a.transaction_type);
      return {
        id: `a-${a.id}`,
        date: a.transaction_date,
        created_at: a.created_at || '',
        kind: isWastageType(a.transaction_type) ? 'wastage' : 'adjustment',
        deltaBase: sign * Number(a.quantity_base || 0),
        totalCost: 0,
        detail: `${a.transaction_type.replace(/_/g, ' ')}: ${a.reason}`,
        ratePerBase: null,
      };
    }),
  ].sort(
    (a, b) =>
      String(a.date).localeCompare(String(b.date)) ||
      String(a.created_at).localeCompare(String(b.created_at))
  );

  let runningQty = Number(item.opening_quantity || 0);
  let cumPurchaseQty = 0;
  let cumPurchaseCost = 0;
  let currentWeightedRate = Number(item.opening_rate || 0);

  const costHistory = [];
  const valueTimeline = [
    {
      id: 'opening',
      date: item.created_at ? String(item.created_at).slice(0, 10) : 'Opening',
      kind: 'opening',
      detail: 'Opening Stock',
      deltaBase: runningQty,
      balanceQty: ROUND_STOCK_QTY(runningQty),
      weightedRate: ROUND_MONEY(currentWeightedRate),
      stockValue: ROUND_MONEY(Math.max(0, runningQty) * currentWeightedRate),
    },
  ];

  for (const ev of events) {
    runningQty = ROUND_STOCK_QTY(runningQty + ev.deltaBase);
    if (ev.kind === 'purchase') {
      cumPurchaseQty += ev.deltaBase;
      cumPurchaseCost += ev.totalCost;
      if (cumPurchaseQty > 0) {
        currentWeightedRate = Number((cumPurchaseCost / cumPurchaseQty).toFixed(4));
      }
      costHistory.push({
        date: ev.date,
        supplier: ev.detail,
        purchaseRatePerBase: ROUND_MONEY(ev.ratePerBase),
        weightedAvgRateAfter: ROUND_MONEY(currentWeightedRate),
        purchaseTotalCost: ROUND_MONEY(ev.totalCost),
      });
    }
    valueTimeline.push({
      id: ev.id,
      date: ev.date,
      kind: ev.kind,
      detail: ev.detail,
      deltaBase: ROUND_STOCK_QTY(ev.deltaBase),
      balanceQty: runningQty,
      weightedRate: ROUND_MONEY(currentWeightedRate),
      stockValue: ROUND_MONEY(Math.max(0, runningQty) * currentWeightedRate),
    });
  }

  return {
    metrics: computeStockItemMetrics(item, purchases, usages, adjustments),
    purchases: [...itemPurchases].reverse(),
    usages: itemUsages,
    wastages: itemWastages,
    adjustments: itemAdjustments,
    supplierHistory: Array.from(supMap.values()).sort((a, b) => b.totalSpend - a.totalSpend),
    costHistory: [...costHistory].reverse(),
    valueTimeline: [...valueTimeline].reverse(),
  };
}

/**
 * Generates report headers, rows, and totals summary for all 7 required Stock reports.
 */
export function buildStockReportData(
  reportType,
  {
    items = [],
    purchases = [],
    usages = [],
    adjustments = [],
    selectedItemId = null,
    startDate = '',
    endDate = '',
    categoryFilter = 'all',
    supplierFilter = 'all',
  } = {}
) {
  const itemById = new Map((items || []).map((i) => [i.id, i]));
  const inDate = (d) => (!startDate || d >= startDate) && (!endDate || d <= endDate);
  const matchCat = (item) => categoryFilter === 'all' || item?.category_name === categoryFilter;
  const matchSup = (sup) =>
    supplierFilter === 'all' ||
    String(sup || '').trim().toLowerCase() === supplierFilter.toLowerCase();

  if (reportType === 'current_stock') {
    const active = items.filter((i) => i.is_active !== false && matchCat(i));
    let totalPurchaseVal = 0;
    let totalRemainingVal = 0;
    const rows = active.map((it) => {
      const m = computeStockItemMetrics(it, purchases, usages, adjustments);
      totalPurchaseVal += m.totalPurchaseCost;
      totalRemainingVal += m.currentStockValue;
      return {
        Code: it.stock_code,
        'Item Name': it.name,
        Category: it.category_name,
        'Base Unit': it.base_unit,
        Available: DISPLAY_STOCK_QTY(m.availableQty),
        'Alert Qty': DISPLAY_STOCK_QTY(m.minAlertQty),
        'Weighted Avg Rate (Rs)': ROUND_MONEY(m.weightedAvgRate).toFixed(2),
        'Remaining Value (Rs)': m.currentStockValue.toFixed(2),
        Status: m.stockStatus.replace(/_/g, ' ').toUpperCase(),
      };
    });
    return {
      title: 'Current Stock Report',
      headers: [
        'Code',
        'Item Name',
        'Category',
        'Base Unit',
        'Available',
        'Alert Qty',
        'Weighted Avg Rate (Rs)',
        'Remaining Value (Rs)',
        'Status',
      ],
      rows,
      totalsSummary: [
        `Total Items Listed: ${rows.length}`,
        `Total Purchase Value: Rs. ${ROUND_MONEY(totalPurchaseVal).toFixed(2)}`,
        `Current Remaining Stock Value: Rs. ${ROUND_MONEY(totalRemainingVal).toFixed(2)}`,
      ],
    };
  }

  if (reportType === 'daily_usage') {
    let totalBase = 0;
    let totalCost = 0;
    const filtered = usages.filter((u) => {
      const it = itemById.get(u.stock_item_id);
      return inDate(u.usage_date) && matchCat(it);
    });
    const rows = filtered.map((u) => {
      const it = itemById.get(u.stock_item_id);
      const m = it ? computeStockItemMetrics(it, purchases, usages, adjustments) : null;
      const cost = ROUND_MONEY(Number(u.quantity_base || 0) * (m?.weightedAvgRate || 0));
      totalBase += Number(u.quantity_base || 0);
      totalCost += cost;
      return {
        Date: u.usage_date,
        'Stock Item': u.stock_item_name_snapshot || it?.name || 'Item',
        Quantity: `${DISPLAY_STOCK_QTY(u.quantity_entered)} ${u.unit_entered}`,
        'Base Qty': `${DISPLAY_STOCK_QTY(u.quantity_base)} ${u.base_unit_snapshot}`,
        Purpose: u.purpose,
        'Where Used': u.used_where,
        'Est. Cost (Rs)': cost.toFixed(2),
        'Recorded By': u.recorded_by_name || 'Admin',
      };
    });
    return {
      title: 'Daily Stock Usage Report',
      headers: [
        'Date',
        'Stock Item',
        'Quantity',
        'Base Qty',
        'Purpose',
        'Where Used',
        'Est. Cost (Rs)',
        'Recorded By',
      ],
      rows,
      totalsSummary: [
        `Usage Entries: ${rows.length}`,
        `Total Consumption Quantity (sum of base units): ${DISPLAY_STOCK_QTY(totalBase)}`,
        `Total Consumption Cost (Weighted Avg): Rs. ${ROUND_MONEY(totalCost).toFixed(2)}`,
      ],
    };
  }

  if (reportType === 'purchase_report') {
    let totalSpend = 0;
    let totalPaidAmt = 0;
    const filtered = purchases.filter((p) => {
      const it = itemById.get(p.stock_item_id);
      return inDate(p.purchase_date) && matchCat(it) && matchSup(p.supplier_name);
    });
    const rows = filtered.map((p) => {
      const tot = Number(p.total_cost || 0);
      totalSpend += tot;
      totalPaidAmt += Number(p.amount_paid || 0);
      return {
        Date: p.purchase_date,
        'Stock Item': p.stock_item_name_snapshot,
        Supplier: p.supplier_name,
        'Invoice #': p.invoice_number || '—',
        Quantity: `${DISPLAY_STOCK_QTY(p.quantity_entered)} ${p.unit_entered}`,
        'Base Qty': `${DISPLAY_STOCK_QTY(p.quantity_base)} ${p.base_unit_snapshot}`,
        'Total Cost (Rs)': ROUND_MONEY(tot).toFixed(2),
        'Payment Status': String(p.payment_status || '').replace(/_/g, ' ').toUpperCase(),
      };
    });
    return {
      title: 'Stock Purchase Report',
      headers: [
        'Date',
        'Stock Item',
        'Supplier',
        'Invoice #',
        'Quantity',
        'Base Qty',
        'Total Cost (Rs)',
        'Payment Status',
      ],
      rows,
      totalsSummary: [
        `Purchase Entries: ${rows.length}`,
        `Total Purchase Cost: Rs. ${ROUND_MONEY(totalSpend).toFixed(2)}`,
        `Recorded Paid Amount: Rs. ${ROUND_MONEY(totalPaidAmt).toFixed(2)}`,
      ],
    };
  }

  if (reportType === 'wastage_report') {
    let totalWastageCost = 0;
    const filtered = adjustments.filter((a) => {
      const it = itemById.get(a.stock_item_id);
      return isWastageType(a.transaction_type) && inDate(a.transaction_date) && matchCat(it);
    });
    const rows = filtered.map((a) => {
      const it = itemById.get(a.stock_item_id);
      const m = it ? computeStockItemMetrics(it, purchases, usages, adjustments) : null;
      const cost = ROUND_MONEY(Number(a.quantity_base || 0) * (m?.weightedAvgRate || 0));
      totalWastageCost += cost;
      return {
        Date: a.transaction_date,
        'Stock Item': a.stock_item_name_snapshot,
        Type: a.transaction_type.replace(/_/g, ' ').toUpperCase(),
        Quantity: `${DISPLAY_STOCK_QTY(a.quantity_entered)} ${a.unit_entered}`,
        'Base Qty': `${DISPLAY_STOCK_QTY(a.quantity_base)} ${a.base_unit_snapshot}`,
        'Est. Loss (Rs)': cost.toFixed(2),
        Reason: a.reason,
        'Recorded By': a.recorded_by_name || 'Admin',
      };
    });
    return {
      title: 'Stock Wastage & Spoilage Report',
      headers: [
        'Date',
        'Stock Item',
        'Type',
        'Quantity',
        'Base Qty',
        'Est. Loss (Rs)',
        'Reason',
        'Recorded By',
      ],
      rows,
      totalsSummary: [
        `Wastage Entries: ${rows.length}`,
        `Estimated Wastage Cost (Weighted Avg): Rs. ${ROUND_MONEY(totalWastageCost).toFixed(2)}`,
      ],
    };
  }

  if (reportType === 'low_stock') {
    const active = items.filter((i) => i.is_active !== false && matchCat(i));
    const lowRows = [];
    for (const it of active) {
      const m = computeStockItemMetrics(it, purchases, usages, adjustments);
      if (m.stockStatus === 'low_stock' || m.stockStatus === 'out_of_stock') {
        lowRows.push({
          Code: it.stock_code,
          'Item Name': it.name,
          Category: it.category_name,
          Available: `${DISPLAY_STOCK_QTY(m.availableQty)} ${it.base_unit}`,
          'Min Alert': `${DISPLAY_STOCK_QTY(m.minAlertQty)} ${it.base_unit}`,
          Deficit: `${DISPLAY_STOCK_QTY(Math.max(0, m.minAlertQty - m.availableQty))} ${it.base_unit}`,
          Supplier: it.supplier_name || '—',
          Status: m.stockStatus === 'out_of_stock' ? 'OUT OF STOCK' : 'LOW STOCK',
        });
      }
    }
    return {
      title: 'Low-Stock & Out-of-Stock Alert Report',
      headers: ['Code', 'Item Name', 'Category', 'Available', 'Min Alert', 'Deficit', 'Supplier', 'Status'],
      rows: lowRows,
      totalsSummary: [`Items Requiring Restock: ${lowRows.length}`],
    };
  }

  if (reportType === 'item_history') {
    const targetItem = itemById.get(selectedItemId) || items[0];
    if (!targetItem) {
      return {
        title: 'Individual Stock Item History',
        headers: ['Date', 'Movement Type', 'Change (Base)', 'Balance After', 'Weighted Rate (Rs)', 'Value (Rs)', 'Details'],
        rows: [],
        totalsSummary: ['No stock items selected.'],
      };
    }
    const hist = buildStockItemHistory(targetItem, purchases, usages, adjustments);
    const filteredTimeline = hist.valueTimeline.filter(
      (ev) => ev.kind === 'opening' || inDate(ev.date)
    );
    const rows = filteredTimeline.map((ev) => ({
      Date: ev.date,
      'Movement Type': ev.kind.toUpperCase(),
      'Change (Base)': `${ev.deltaBase >= 0 ? '+' : ''}${DISPLAY_STOCK_QTY(ev.deltaBase)} ${targetItem.base_unit}`,
      'Balance After': `${DISPLAY_STOCK_QTY(ev.balanceQty)} ${targetItem.base_unit}`,
      'Weighted Rate (Rs)': ev.weightedRate.toFixed(2),
      'Value (Rs)': ev.stockValue.toFixed(2),
      Details: ev.detail,
    }));
    return {
      title: `Stock Item History — ${targetItem.name} (${targetItem.stock_code})`,
      headers: [
        'Date',
        'Movement Type',
        'Change (Base)',
        'Balance After',
        'Weighted Rate (Rs)',
        'Value (Rs)',
        'Details',
      ],
      rows,
      totalsSummary: [
        `Current Available Stock: ${DISPLAY_STOCK_QTY(hist.metrics.availableQty)} ${targetItem.base_unit}`,
        `Weighted Average Rate: Rs. ${ROUND_MONEY(hist.metrics.weightedAvgRate).toFixed(2)} / ${targetItem.base_unit}`,
        `Total Purchase Cost: Rs. ${hist.metrics.totalPurchaseCost.toFixed(2)} | Consumption Cost: Rs. ${hist.metrics.consumptionCost.toFixed(2)} | Current Value: Rs. ${hist.metrics.currentStockValue.toFixed(2)}`,
      ],
    };
  }

  // Monthly Stock Statement (default / fallback)
  const active = items.filter((i) => i.is_active !== false && matchCat(i));
  let grandOpeningValue = 0;
  let grandClosingValue = 0;
  let grandPurchasePeriod = 0;
  let grandConsumeCostPeriod = 0;

  const rows = active.map((it) => {
    const beforeStartPurchases = purchases.filter(
      (p) => p.stock_item_id === it.id && startDate && p.purchase_date < startDate
    );
    const beforeStartUsages = usages.filter(
      (u) => u.stock_item_id === it.id && startDate && u.usage_date < startDate
    );
    const beforeStartAdj = adjustments.filter(
      (a) => a.stock_item_id === it.id && startDate && a.transaction_date < startDate
    );

    const openM = startDate
      ? computeStockItemMetrics(it, beforeStartPurchases, beforeStartUsages, beforeStartAdj)
      : { availableQty: Number(it.opening_quantity || 0), currentStockValue: 0 };

    const periodP = purchases.filter((p) => p.stock_item_id === it.id && inDate(p.purchase_date));
    const periodU = usages.filter((u) => u.stock_item_id === it.id && inDate(u.usage_date));
    const periodA = adjustments.filter((a) => a.stock_item_id === it.id && inDate(a.transaction_date));

    const pQty = periodP.reduce((s, x) => s + Number(x.quantity_base || 0), 0);
    const pCost = periodP.reduce((s, x) => s + Number(x.total_cost || 0), 0);
    const uQty = periodU.reduce((s, x) => s + Number(x.quantity_base || 0), 0);
    const wQty = periodA
      .filter((a) => isWastageType(a.transaction_type))
      .reduce((s, x) => s + Number(x.quantity_base || 0), 0);
    const netAdj = periodA
      .filter((a) => !isWastageType(a.transaction_type))
      .reduce((s, x) => s + getMovementSign(x.transaction_type) * Number(x.quantity_base || 0), 0);

    const uptoEndPurchases = purchases.filter(
      (p) => p.stock_item_id === it.id && (!endDate || p.purchase_date <= endDate)
    );
    const uptoEndUsages = usages.filter(
      (u) => u.stock_item_id === it.id && (!endDate || u.usage_date <= endDate)
    );
    const uptoEndAdj = adjustments.filter(
      (a) => a.stock_item_id === it.id && (!endDate || a.transaction_date <= endDate)
    );
    const closeM = computeStockItemMetrics(it, uptoEndPurchases, uptoEndUsages, uptoEndAdj);

    const periodConsumeCost = ROUND_MONEY(uQty * closeM.weightedAvgRate);
    grandOpeningValue += openM.currentStockValue;
    grandClosingValue += closeM.currentStockValue;
    grandPurchasePeriod += pCost;
    grandConsumeCostPeriod += periodConsumeCost;

    return {
      Code: it.stock_code,
      'Stock Item': it.name,
      Unit: it.base_unit,
      Opening: DISPLAY_STOCK_QTY(openM.availableQty),
      Purchased: DISPLAY_STOCK_QTY(pQty),
      Used: DISPLAY_STOCK_QTY(uQty),
      Wastage: DISPLAY_STOCK_QTY(wQty),
      'Net Adj': DISPLAY_STOCK_QTY(netAdj),
      Closing: DISPLAY_STOCK_QTY(closeM.availableQty),
      'Closing Value (Rs)': closeM.currentStockValue.toFixed(2),
    };
  });

  return {
    title: 'Monthly Stock Statement',
    headers: [
      'Code',
      'Stock Item',
      'Unit',
      'Opening',
      'Purchased',
      'Used',
      'Wastage',
      'Net Adj',
      'Closing',
      'Closing Value (Rs)',
    ],
    rows,
    totalsSummary: [
      `Total Items: ${rows.length}`,
      `Period Purchase Spend: Rs. ${ROUND_MONEY(grandPurchasePeriod).toFixed(2)}`,
      `Period Consumption Cost: Rs. ${ROUND_MONEY(grandConsumeCostPeriod).toFixed(2)}`,
      `Closing Stock Valuation: Rs. ${ROUND_MONEY(grandClosingValue).toFixed(2)} (Opening Est.: Rs. ${ROUND_MONEY(grandOpeningValue).toFixed(2)})`,
    ],
  };
}

/**
 * Self-contained browser CSV export for Stock Inventory (with UTF-8 BOM and return metadata),
 * keeping core formatters.js unmodified.
 */
export function exportStockRowsToCsv(filename, headers, rows) {
  if (!Array.isArray(headers) || headers.length === 0) {
    throw new Error('Cannot export CSV: report headers are missing.');
  }
  if (!Array.isArray(rows)) {
    throw new Error('Cannot export CSV: report rows must be an array.');
  }
  const normalizedRows = rows.map((row) =>
    Array.isArray(row)
      ? row
      : row && typeof row === 'object'
      ? headers.map((h) => row[h] ?? '')
      : []
  );
  const escapeCell = (val) => {
    const str = val === null || val === undefined ? '' : String(val);
    return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const csvContent = [
    headers.map(escapeCell).join(','),
    ...normalizedRows.map((r) => r.map(escapeCell).join(',')),
  ].join('\r\n');

  const rawName = String(filename || 'stock-report').trim() || 'stock-report';
  const safeFilename = rawName.toLowerCase().endsWith('.csv') ? rawName : `${rawName}.csv`;
  if (typeof Blob === 'undefined') {
    throw new Error('Browser Blob API is unavailable for CSV export.');
  }
  const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
  if (typeof navigator !== 'undefined' && typeof navigator.msSaveOrOpenBlob === 'function') {
    navigator.msSaveOrOpenBlob(blob, safeFilename);
    return { filename: safeFilename, size: blob.size, mimeType: blob.type, csvContent };
  }
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('File download is not supported in this browser environment.');
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', safeFilename);
  link.setAttribute('rel', 'noopener');
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    if (link.parentNode) link.parentNode.removeChild(link);
    if (typeof URL.revokeObjectURL === 'function') {
      setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revocation failures
        }
      }, 4000);
    }
  }
  return { filename: safeFilename, size: blob.size, mimeType: blob.type, csvContent };
}
