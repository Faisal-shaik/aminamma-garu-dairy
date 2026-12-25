import { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Coins,
  Flame,
  IndianRupee,
  PackageCheck,
  PackageX,
  SlidersHorizontal,
  TrendingDown,
  Wallet,
} from 'lucide-react';
import { formatCurrency, formatDbError } from '../../../utils/formatters';
import { getTodayIST } from '../../../utils/istDate';
import {
  DISPLAY_STOCK_QTY,
  computeStockDashboardSummary,
  resolveStockDateRange,
} from '../../../utils/stockInventoryHelpers';
import { saveStockItem } from '../../../services/stockInventoryService';

const CHART_COLORS = ['#173D32', '#B8754B', '#2F6B55', '#D99B66', '#4A7C66', '#8F5430'];

export function StockDashboardTab({
  items,
  purchases,
  usages,
  adjustments,
  onOpenItemDetails,
  onRefresh,
  toast,
  t,
}) {
  const todayStr = getTodayIST();
  const [preset, setPreset] = useState('30days');
  const [customStart, setCustomStart] = useState(todayStr);
  const [customEnd, setCustomEnd] = useState(todayStr);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [editingThresholdId, setEditingThresholdId] = useState(null);
  const [thresholdDraft, setThresholdDraft] = useState('');
  const [savingThreshold, setSavingThreshold] = useState(false);

  const range = useMemo(
    () => resolveStockDateRange(preset, customStart, customEnd),
    [preset, customStart, customEnd]
  );

  const summary = useMemo(
    () =>
      computeStockDashboardSummary(items, purchases, usages, adjustments, {
        startDate: range.startDate,
        endDate: range.endDate,
        categoryFilter,
        supplierFilter,
        todayStr,
      }),
    [items, purchases, usages, adjustments, range, categoryFilter, supplierFilter, todayStr]
  );

  const kpiCards = [
    {
      label: t('stockModule.kpis.totalItems'),
      value: summary.kpis.totalItems,
      icon: Boxes,
      tone: 'bg-[#DCE7D9] text-[#173D32]',
    },
    {
      label: t('stockModule.kpis.availableItems'),
      value: summary.kpis.availableItems,
      icon: PackageCheck,
      tone: 'bg-emerald-50 text-emerald-800',
    },
    {
      label: t('stockModule.kpis.lowStockItems'),
      value: summary.kpis.lowStockItems,
      icon: AlertTriangle,
      tone: summary.kpis.lowStockItems > 0 ? 'bg-amber-100 text-amber-900' : 'bg-[#F8F5EC] text-[#102B24]',
    },
    {
      label: t('stockModule.kpis.outOfStockItems'),
      value: summary.kpis.outOfStockItems,
      icon: PackageX,
      tone: summary.kpis.outOfStockItems > 0 ? 'bg-red-100 text-red-800' : 'bg-[#F8F5EC] text-[#102B24]',
    },
    {
      label: t('stockModule.kpis.totalPurchaseValue'),
      value: formatCurrency(summary.kpis.totalPurchaseValue),
      icon: Wallet,
      tone: 'bg-[#F5E7DC] text-[#8F5430]',
    },
    {
      label: t('stockModule.kpis.remainingStockValue'),
      value: formatCurrency(summary.kpis.currentRemainingStockValue),
      icon: IndianRupee,
      tone: 'bg-[#173D32] text-white',
    },
    {
      label: t('stockModule.kpis.todayUsage'),
      value: `${summary.kpis.todayUsageCount} entr. (${DISPLAY_STOCK_QTY(summary.kpis.todayUsageBaseTotal)} units)`,
      icon: CheckCircle2,
      tone: 'bg-[#F8F5EC] text-[#173D32] border border-[#173D32]/15',
    },
    {
      label: t('stockModule.kpis.todayWastage'),
      value: `${summary.kpis.todayWastageCount} entr. (${DISPLAY_STOCK_QTY(summary.kpis.todayWastageBaseTotal)} units)`,
      icon: Flame,
      tone: summary.kpis.todayWastageCount > 0 ? 'bg-red-50 text-red-700' : 'bg-[#F8F5EC] text-[#4A554E]',
    },
  ];

  const handleSaveThreshold = async (item) => {
    const val = Number(thresholdDraft);
    if (!Number.isFinite(val) || val < 0) {
      toast.error('Threshold must be zero or positive.');
      return;
    }
    setSavingThreshold(true);
    try {
      await saveStockItem({ ...item, min_alert_quantity: val });
      toast.success(`Updated minimum stock alert threshold for ${item.name}.`);
      setEditingThresholdId(null);
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not update threshold.'));
    } finally {
      setSavingThreshold(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Filters */}
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-4 flex flex-wrap items-center gap-3 shadow-xs">
        <div className="flex flex-wrap gap-1.5">
          {[
            ['today', 'Today'],
            ['week', 'Last 7 Days'],
            ['month', 'This Month'],
            ['30days', 'Last 30 Days'],
            ['custom', 'Custom'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setPreset(key)}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                preset === key
                  ? 'bg-[#173D32] text-white'
                  : 'bg-[#F8F5EC] text-[#4A554E] hover:bg-[#DCE7D9]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="rounded-xl border border-[#173D32]/20 px-2.5 py-1.5 text-xs font-semibold"
            />
            <span className="text-xs text-[#4A554E]">to</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="rounded-xl border border-[#173D32]/20 px-2.5 py-1.5 text-xs font-semibold"
            />
          </div>
        )}

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-xl border border-[#173D32]/20 bg-white px-3 py-1.5 text-xs font-semibold"
        >
          <option value="all">All Categories</option>
          {summary.uniqueCategories.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>

        <select
          value={supplierFilter}
          onChange={(e) => setSupplierFilter(e.target.value)}
          className="rounded-xl border border-[#173D32]/20 bg-white px-3 py-1.5 text-xs font-semibold"
        >
          <option value="all">All Suppliers</option>
          {summary.uniqueSuppliers.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>

      {/* 8 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          const isDark = card.tone.includes('bg-[#173D32]');
          return (
            <div key={card.label} className={`rounded-3xl p-5 shadow-xs ${card.tone}`}>
              <div className="flex items-center justify-between gap-2">
                <p className={`text-xs font-bold ${isDark ? 'text-[#DCE7D9]' : 'opacity-80'}`}>
                  {card.label}
                </p>
                <Icon className="h-4 w-4 shrink-0 opacity-85" />
              </div>
              <p className="font-display text-lg sm:text-xl font-bold mt-2 break-words">
                {card.value}
              </p>
            </div>
          );
        })}
      </div>

      {/* Distinct Cost Breakdown Strip */}
      <div className="rounded-2xl bg-[#F8F5EC] border border-[#173D32]/12 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 font-bold text-[#102B24]">
          <Coins className="h-4 w-4 text-[#B8754B]" />
          <span>Distinct Costing Breakdown:</span>
        </div>
        <div className="flex flex-wrap gap-5 text-[#292D29]">
          <span>
            Purchase Cost: <strong>{formatCurrency(summary.kpis.totalPurchaseValue)}</strong>
          </span>
          <span>
            Consumption Cost (Weighted Avg):{' '}
            <strong>{formatCurrency(summary.kpis.totalConsumptionCost)}</strong>
          </span>
          <span>
            Remaining Stock Valuation:{' '}
            <strong className="text-[#173D32]">
              {formatCurrency(summary.kpis.currentRemainingStockValue)}
            </strong>
          </span>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid lg:grid-cols-2 gap-6">
        {/* 1. Daily Consumption */}
        <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 space-y-3 shadow-xs">
          <h3 className="font-display text-base font-bold text-[#102B24]">
            Daily Consumption Cost (Weighted Avg)
          </h3>
          {summary.dailyConsumptionSeries.length === 0 ? (
            <p className="text-xs text-[#4A554E] py-12 text-center">No daily usage records in this range.</p>
          ) : (
            <div className="h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={summary.dailyConsumptionSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v, n) => (n === 'consumptionCost' ? formatCurrency(v) : v)} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="consumptionCost" name="Consumption Cost (Rs)" fill="#173D32" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* 2. Monthly Consumption */}
        <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 space-y-3 shadow-xs">
          <h3 className="font-display text-base font-bold text-[#102B24]">
            Monthly Consumption Trend
          </h3>
          {summary.monthlyConsumptionSeries.length === 0 ? (
            <p className="text-xs text-[#4A554E] py-12 text-center">No monthly usage history recorded yet.</p>
          ) : (
            <div className="h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={summary.monthlyConsumptionSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v) => formatCurrency(v)} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line type="monotone" dataKey="consumptionCost" name="Monthly Cost (Rs)" stroke="#B8754B" strokeWidth={2.5} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* 3. Purchase Expenditure */}
        <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 space-y-3 shadow-xs">
          <h3 className="font-display text-base font-bold text-[#102B24]">
            Purchase Expenditure
          </h3>
          {summary.purchaseExpenditureSeries.length === 0 ? (
            <p className="text-xs text-[#4A554E] py-12 text-center">No purchases recorded in this period.</p>
          ) : (
            <div className="h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={summary.purchaseExpenditureSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v) => formatCurrency(v)} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="purchaseCost" name="Purchase Spend (Rs)" fill="#B8754B" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* 4. Stock Category Distribution */}
        <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 space-y-3 shadow-xs">
          <h3 className="font-display text-base font-bold text-[#102B24]">
            Stock Category Valuation Distribution
          </h3>
          {summary.categoryDistributionSeries.length === 0 ? (
            <p className="text-xs text-[#4A554E] py-12 text-center">No active categories available.</p>
          ) : (
            <div className="h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={summary.categoryDistributionSeries}
                    dataKey="stockValue"
                    nameKey="category"
                    cx="50%"
                    cy="48%"
                    outerRadius={76}
                    isAnimationActive={false}
                  >
                    {summary.categoryDistributionSeries.map((entry, idx) => (
                      <Cell key={entry.category} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Tooltip formatter={(v) => formatCurrency(v)} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* 5. Low-Stock Trends Chart */}
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 space-y-3 shadow-xs">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-[#102B24] flex items-center gap-2">
            <TrendingDown className="h-4 w-4 text-amber-700" />
            Low-Stock &amp; Out-of-Stock 7-Day Trend
          </h3>
        </div>
        <div className="h-56 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={summary.lowStockTrendSeries}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Line type="monotone" dataKey="lowStockCount" name="Low Stock Items" stroke="#D97706" strokeWidth={2} isAnimationActive={false} />
              <Line type="monotone" dataKey="outOfStockCount" name="Out of Stock Items" stroke="#DC2626" strokeWidth={2} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Low-Stock Alert Section with Configurable Thresholds */}
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-700" />
              Low-Stock &amp; Out-of-Stock Alerts
            </h3>
            <p className="text-xs text-[#4A554E]">
              Items at or below their configured minimum stock alert threshold. Adjust alert levels directly below.
            </p>
          </div>
          <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
            {summary.lowStockAlerts.length} Alert(s)
          </span>
        </div>

        {summary.lowStockAlerts.length === 0 ? (
          <div className="rounded-2xl bg-emerald-50/70 p-4 text-xs text-emerald-900 font-semibold">
            All active stock items are currently above their configured alert thresholds.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-gray-200 text-[#4A554E]">
                  <th className="py-2 pr-3">Item</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">Available</th>
                  <th className="py-2 pr-3">Alert Threshold</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {summary.lowStockAlerts.map(({ item, metrics }) => {
                  const isEditing = editingThresholdId === item.id;
                  return (
                    <tr key={item.id} className="hover:bg-[#F8F5EC]/60">
                      <td className="py-2.5 pr-3 font-bold text-[#102B24]">
                        {item.name}
                        <span className="block text-[11px] font-normal text-[#4A554E]">{item.stock_code}</span>
                      </td>
                      <td className="py-2.5 pr-3">{item.category_name}</td>
                      <td className="py-2.5 pr-3 font-bold">
                        {DISPLAY_STOCK_QTY(metrics.availableQty)} {item.base_unit}
                      </td>
                      <td className="py-2.5 pr-3">
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={thresholdDraft}
                              onChange={(e) => setThresholdDraft(e.target.value)}
                              className="w-24 rounded-lg border border-[#173D32]/30 px-2 py-1 text-xs"
                            />
                            <button
                              type="button"
                              disabled={savingThreshold}
                              onClick={() => handleSaveThreshold(item)}
                              className="rounded-lg bg-[#173D32] px-2.5 py-1 text-[11px] font-bold text-white cursor-pointer"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingThresholdId(null)}
                              className="text-[11px] text-[#4A554E] hover:underline cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <span>
                            {DISPLAY_STOCK_QTY(item.min_alert_quantity)} {item.base_unit}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            metrics.stockStatus === 'out_of_stock'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {metrics.stockStatus === 'out_of_stock' ? 'OUT OF STOCK' : 'LOW STOCK'}
                        </span>
                      </td>
                      <td className="py-2.5 text-right space-x-2">
                        {!isEditing && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingThresholdId(item.id);
                              setThresholdDraft(String(item.min_alert_quantity ?? 0));
                            }}
                            className="inline-flex items-center gap-1 text-[#173D32] font-bold hover:underline cursor-pointer"
                          >
                            <SlidersHorizontal className="h-3 w-3" /> Set Threshold
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenItemDetails(item.id)}
                          className="font-bold text-[#B8754B] hover:underline cursor-pointer"
                        >
                          Inspect →
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
