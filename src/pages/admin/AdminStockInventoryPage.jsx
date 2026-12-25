import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  BarChart3,
  Boxes,
  ClipboardCheck,
  FileText,
  RefreshCw,
  ShoppingBag,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useLanguage } from '../../context/LanguageContext';
import { useDairySettings } from '../../context/DairySettingsContext';
import { LoadingSpinner } from '../../components/common/LoadingSpinner';
import { formatDbError } from '../../utils/formatters';
import {
  getStockCategories,
  getStockConversions,
  getStockDailyUsage,
  getStockItems,
  getStockPurchases,
  getStockTransactionAudits,
  getStockUnits,
  getStockWastageAdjustments,
  isStockMigrationPendingError,
} from '../../services/stockInventoryService';
import { StockDashboardTab } from '../../components/admin/stock/StockDashboardTab';
import { StockItemsTab } from '../../components/admin/stock/StockItemsTab';
import { StockItemDetailPanel } from '../../components/admin/stock/StockItemDetailPanel';
import { StockPurchasesTab } from '../../components/admin/stock/StockPurchasesTab';
import { StockUsageTab } from '../../components/admin/stock/StockUsageTab';
import { StockWastageTab } from '../../components/admin/stock/StockWastageTab';
import { StockReportsTab } from '../../components/admin/stock/StockReportsTab';

export function AdminStockInventoryPage() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const { t } = useLanguage();
  const { settings } = useDairySettings();

  const [activeTab, setActiveTab] = useState('dashboard');
  const [selectedItemId, setSelectedItemId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [migrationPending, setMigrationPending] = useState(false);

  const [categories, setCategories] = useState([]);
  const [units, setUnits] = useState([]);
  const [items, setItems] = useState([]);
  const [conversions, setConversions] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [usages, setUsages] = useState([]);
  const [adjustments, setAdjustments] = useState([]);
  const [audits, setAudits] = useState([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [
        catData,
        unitData,
        itemData,
        convData,
        purchaseData,
        usageData,
        adjData,
        auditData,
      ] = await Promise.all([
        getStockCategories(),
        getStockUnits(),
        getStockItems(),
        getStockConversions(),
        getStockPurchases(),
        getStockDailyUsage(),
        getStockWastageAdjustments(),
        getStockTransactionAudits(),
      ]);

      setCategories(catData);
      setUnits(unitData);
      setItems(itemData);
      setConversions(convData);
      setPurchases(purchaseData);
      setUsages(usageData);
      setAdjustments(adjData);
      setAudits(auditData);
      setMigrationPending(false);
    } catch (err) {
      if (isStockMigrationPendingError(err)) {
        setMigrationPending(true);
      } else {
        toast.error(formatDbError(err, 'Could not load stock inventory module data.'));
      }
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedItemId) || null,
    [items, selectedItemId]
  );

  const handleOpenItemDetails = (itemId) => {
    setSelectedItemId(itemId);
    setActiveTab('items');
  };

  const tabs = [
    { id: 'dashboard', label: t('stockModule.tabs.dashboard'), icon: BarChart3 },
    { id: 'items', label: t('stockModule.tabs.items'), icon: Boxes },
    { id: 'purchases', label: t('stockModule.tabs.purchases'), icon: ShoppingBag },
    { id: 'usage', label: t('stockModule.tabs.usage'), icon: ClipboardCheck },
    { id: 'wastage', label: t('stockModule.tabs.wastage'), icon: AlertOctagon },
    { id: 'reports', label: t('stockModule.tabs.reports'), icon: FileText },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#B8754B]">
            Farm Supplies, Feed &amp; Consumables
          </span>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24] mt-0.5">
            {t('stockModule.title')}
          </h1>
          <p className="text-xs sm:text-sm text-[#4A554E] mt-1">{t('stockModule.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#102B24] hover:bg-[#F8F5EC] cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      </div>

      {migrationPending && (
        <div className="rounded-3xl border border-[#B8754B]/50 bg-[#F5E7DC] p-5 space-y-2 text-[#102B24]">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 text-[#8F5430] shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs sm:text-sm">
              <p className="font-bold">Database Setup Required for Stock Inventory Module</p>
              <p className="text-xs text-[#292D29]">
                The Stock Inventory tables (<code className="font-mono">stock_items</code>,{' '}
                <code className="font-mono">stock_unit_conversions</code>,{' '}
                <code className="font-mono">stock_purchases</code>,{' '}
                <code className="font-mono">stock_daily_usage</code>,{' '}
                <code className="font-mono">stock_wastage_adjustments</code>, etc.) have not been applied in Supabase yet.
                Please review and execute{' '}
                <code className="font-mono">supabase/migrations/017_stock_inventory_module.sql</code> in Supabase, then click Refresh.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex overflow-x-auto gap-2 pb-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                if (tab.id !== 'items') setSelectedItemId(null);
              }}
              className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                active
                  ? 'bg-[#173D32] text-white shadow-xs'
                  : 'bg-white border border-[#173D32]/15 text-[#4A554E] hover:bg-[#F8F5EC]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <LoadingSpinner label="Loading stock inventory..." />
      ) : (
        <>
          {activeTab === 'dashboard' && (
            <StockDashboardTab
              items={items}
              purchases={purchases}
              usages={usages}
              adjustments={adjustments}
              onOpenItemDetails={handleOpenItemDetails}
              onRefresh={loadAll}
              toast={toast}
              t={t}
            />
          )}

          {activeTab === 'items' && !selectedItem && (
            <StockItemsTab
              items={items}
              categories={categories}
              units={units}
              conversions={conversions}
              purchases={purchases}
              usages={usages}
              adjustments={adjustments}
              profileId={profile?.id}
              onOpenItemDetails={handleOpenItemDetails}
              onRefresh={loadAll}
              toast={toast}
              t={t}
            />
          )}

          {activeTab === 'items' && selectedItem && (
            <StockItemDetailPanel
              item={selectedItem}
              conversions={conversions}
              purchases={purchases}
              usages={usages}
              adjustments={adjustments}
              settings={settings}
              onBack={() => setSelectedItemId(null)}
              toast={toast}
            />
          )}

          {activeTab === 'purchases' && (
            <StockPurchasesTab
              items={items}
              conversions={conversions}
              purchases={purchases}
              usages={usages}
              adjustments={adjustments}
              profileId={profile?.id}
              profileName={profile?.full_name}
              onRefresh={loadAll}
              toast={toast}
              t={t}
            />
          )}

          {activeTab === 'usage' && (
            <StockUsageTab
              items={items}
              conversions={conversions}
              purchases={purchases}
              usages={usages}
              adjustments={adjustments}
              profileId={profile?.id}
              profileName={profile?.full_name}
              onRefresh={loadAll}
              toast={toast}
              t={t}
            />
          )}

          {activeTab === 'wastage' && (
            <StockWastageTab
              items={items}
              conversions={conversions}
              purchases={purchases}
              usages={usages}
              adjustments={adjustments}
              audits={audits}
              profileId={profile?.id}
              profileName={profile?.full_name}
              onRefresh={loadAll}
              toast={toast}
              t={t}
            />
          )}

          {activeTab === 'reports' && (
            <StockReportsTab
              items={items}
              purchases={purchases}
              usages={usages}
              adjustments={adjustments}
              settings={settings}
              toast={toast}
              t={t}
            />
          )}
        </>
      )}
    </div>
  );
}
