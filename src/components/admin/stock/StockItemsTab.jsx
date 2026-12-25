import { useMemo, useState } from 'react';
import {
  Archive,
  ArrowRightLeft,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { formatCurrency, formatDbError } from '../../../utils/formatters';
import {
  DISPLAY_STOCK_QTY,
  PREDEFINED_STOCK_UNITS,
  computeStockItemMetrics,
} from '../../../utils/stockInventoryHelpers';
import {
  deleteStockConversion,
  saveStockCategory,
  saveStockConversion,
  saveStockItem,
  saveStockUnit,
  setStockItemArchiveStatus,
} from '../../../services/stockInventoryService';

const PAGE_SIZE = 10;

export function StockItemsTab({
  items,
  categories,
  units,
  conversions,
  purchases,
  usages,
  adjustments,
  profileId,
  onOpenItemDetails,
  onRefresh,
  toast,
  t,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('active');
  const [stockLevelFilter, setStockLevelFilter] = useState('all');
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [page, setPage] = useState(1);

  const [showItemForm, setShowItemForm] = useState(false);
  const [savingItem, setSavingItem] = useState(false);
  const [customCategoryName, setCustomCategoryName] = useState('');
  const [customUnitCode, setCustomUnitCode] = useState('');
  const [customUnitName, setCustomUnitName] = useState('');
  const [showCustomCatBox, setShowCustomCatBox] = useState(false);
  const [showCustomUnitBox, setShowCustomUnitBox] = useState(false);

  const [itemForm, setItemForm] = useState({
    id: null,
    name: '',
    stock_code: '',
    category_id: '',
    category_name: 'Cattle Feed & Fodder',
    description: '',
    base_unit: 'kg',
    opening_quantity: '0',
    opening_rate: '0',
    min_alert_quantity: '0',
    storage_location: '',
    supplier_name: '',
    supplier_contact: '',
    notes: '',
    is_active: true,
  });

  // Conversion manager state
  const [convItem, setConvItem] = useState(null);
  const [convForm, setConvForm] = useState({
    from_unit: 'bundle',
    conversion_factor: '',
    notes: '',
  });
  const [savingConv, setSavingConv] = useState(false);

  const allCategoryNames = useMemo(() => {
    const s = new Set([
      ...(categories || []).filter((c) => c.is_active !== false).map((c) => c.name),
      ...(items || []).map((i) => i.category_name),
    ]);
    return Array.from(s).filter(Boolean).sort();
  }, [categories, items]);

  const allUnitOptions = useMemo(() => {
    const map = new Map();
    for (const u of PREDEFINED_STOCK_UNITS) map.set(u.code.toLowerCase(), u);
    for (const u of units || []) {
      if (u.is_active !== false) map.set(String(u.code).toLowerCase(), { code: u.code, name: u.name });
    }
    return Array.from(map.values());
  }, [units]);

  const allSuppliers = useMemo(
    () =>
      Array.from(
        new Set(
          [
            ...(items || []).map((i) => i.supplier_name),
            ...(purchases || []).map((p) => p.supplier_name),
          ]
            .map((x) => String(x || '').trim())
            .filter(Boolean)
        )
      ).sort(),
    [items, purchases]
  );

  const enrichedItems = useMemo(() => {
    return (items || []).map((item) => ({
      item,
      metrics: computeStockItemMetrics(item, purchases, usages, adjustments),
      itemConversions: (conversions || []).filter((c) => c.stock_item_id === item.id),
    }));
  }, [items, purchases, usages, adjustments, conversions]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedItems.filter(({ item, metrics }) => {
      if (statusFilter === 'active' && item.is_active === false) return false;
      if (statusFilter === 'archived' && item.is_active !== false) return false;
      if (categoryFilter !== 'all' && item.category_name !== categoryFilter) return false;
      if (stockLevelFilter === 'low_stock' && metrics.stockStatus !== 'low_stock') return false;
      if (stockLevelFilter === 'out_of_stock' && metrics.stockStatus !== 'out_of_stock') return false;
      if (
        supplierFilter !== 'all' &&
        String(item.supplier_name || '').trim().toLowerCase() !== supplierFilter.toLowerCase()
      ) {
        return false;
      }
      if (q) {
        const hay = `${item.name} ${item.stock_code} ${item.category_name} ${item.supplier_name || ''} ${item.storage_location || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enrichedItems, searchQuery, statusFilter, categoryFilter, stockLevelFilter, supplierFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = filteredItems.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const openCreateModal = () => {
    setItemForm({
      id: null,
      name: '',
      stock_code: '',
      category_id: categories?.[0]?.id || '',
      category_name: allCategoryNames[0] || 'Cattle Feed & Fodder',
      description: '',
      base_unit: 'kg',
      opening_quantity: '0',
      opening_rate: '0',
      min_alert_quantity: '0',
      storage_location: '',
      supplier_name: '',
      supplier_contact: '',
      notes: '',
      is_active: true,
    });
    setShowItemForm(true);
  };

  const editingItemHasMovements = useMemo(() => {
    if (!itemForm.id) return false;
    return (
      (purchases || []).some((p) => p.stock_item_id === itemForm.id) ||
      (usages || []).some((u) => u.stock_item_id === itemForm.id) ||
      (adjustments || []).some((a) => a.stock_item_id === itemForm.id)
    );
  }, [itemForm.id, purchases, usages, adjustments]);

  const openConversionDrawer = (item) => {
    const firstAltUnit =
      allUnitOptions.find((u) => u.code.toLowerCase() !== String(item.base_unit).toLowerCase())?.code ||
      'bundle';
    setConvItem(item);
    setConvForm({ from_unit: firstAltUnit, conversion_factor: '', notes: '' });
  };

  const openEditModal = (item) => {
    setItemForm({
      id: item.id,
      name: item.name || '',
      stock_code: item.stock_code || '',
      category_id: item.category_id || '',
      category_name: item.category_name || 'Cattle Feed & Fodder',
      description: item.description || '',
      base_unit: item.base_unit || 'kg',
      opening_quantity: String(item.opening_quantity ?? 0),
      opening_rate: String(item.opening_rate ?? 0),
      min_alert_quantity: String(item.min_alert_quantity ?? 0),
      storage_location: item.storage_location || '',
      supplier_name: item.supplier_name || '',
      supplier_contact: item.supplier_contact || '',
      notes: item.notes || '',
      is_active: item.is_active !== false,
    });
    setShowItemForm(true);
  };

  const handleCreateCustomCategory = async () => {
    const clean = customCategoryName.trim();
    if (!clean) {
      toast.error(t?.('stockModule.items.errors.enterCatName') || 'Enter a category name.');
      return;
    }
    try {
      const saved = await saveStockCategory({ name: clean }, profileId);
      toast.success(
        `${t?.('stockModule.items.errors.catAddedPrefix') || 'Category'} "${saved.name}" ${t?.('stockModule.items.errors.catAddedSuffix') || 'added.'}`
      );
      setItemForm((f) => ({ ...f, category_id: saved.id, category_name: saved.name }));
      setCustomCategoryName('');
      setShowCustomCatBox(false);
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.items.errors.catAddFailed') || 'Could not add category.'));
    }
  };

  const handleCreateCustomUnit = async () => {
    const code = customUnitCode.trim();
    const name = customUnitName.trim() || code;
    if (!code) {
      toast.error(t?.('stockModule.items.errors.enterUnitLabel') || 'Enter a custom unit label (e.g. Tin, Sack).');
      return;
    }
    try {
      const saved = await saveStockUnit({ code, name }, profileId);
      toast.success(
        `${t?.('stockModule.items.errors.unitAddedPrefix') || 'Unit'} "${saved.name}" ${t?.('stockModule.items.errors.unitAddedSuffix') || 'added.'}`
      );
      setItemForm((f) => ({ ...f, base_unit: saved.code }));
      setCustomUnitCode('');
      setCustomUnitName('');
      setShowCustomUnitBox(false);
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.items.errors.unitAddFailed') || 'Could not add unit.'));
    }
  };

  const handleSaveItem = async (e) => {
    e.preventDefault();
    if (savingItem) return;
    if (!itemForm.name.trim()) {
      toast.error(t?.('stockModule.items.errors.nameRequired') || 'Stock name is required.');
      return;
    }
    if (!itemForm.category_name.trim()) {
      toast.error(t?.('stockModule.items.errors.catRequired') || 'Category is required.');
      return;
    }
    if (!itemForm.base_unit.trim()) {
      toast.error(t?.('stockModule.items.errors.baseUnitRequired') || 'Stock base unit is required.');
      return;
    }
    const openQty = Number(itemForm.opening_quantity || 0);
    const minQty = Number(itemForm.min_alert_quantity || 0);
    const openRate = Number(itemForm.opening_rate || 0);
    if (openQty < 0 || minQty < 0 || openRate < 0) {
      toast.error(
        t?.('stockModule.items.errors.nonNegativeRequired') ||
          'Opening quantity, rate, and alert quantity cannot be negative.'
      );
      return;
    }

    setSavingItem(true);
    try {
      const matchedCat = (categories || []).find(
        (c) => c.name.toLowerCase() === itemForm.category_name.trim().toLowerCase()
      );
      await saveStockItem(
        {
          ...itemForm,
          category_id: matchedCat?.id || itemForm.category_id || null,
        },
        profileId
      );
      toast.success(
        itemForm.id
          ? t?.('stockModule.items.errors.updatedToast') || 'Stock item updated.'
          : t?.('stockModule.items.errors.createdToast') || 'Stock item added.'
      );
      setShowItemForm(false);
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.items.errors.saveFailed') || 'Could not save stock item.'));
    } finally {
      setSavingItem(false);
    }
  };

  const handleToggleArchive = async (item) => {
    try {
      await setStockItemArchiveStatus(item.id, item.is_active === false);
      toast.success(
        item.is_active === false
          ? `${item.name} ${t?.('stockModule.items.errors.reactivatedSuffix') || 'reactivated.'}`
          : `${item.name} ${t?.('stockModule.items.errors.archivedSuffix') || 'archived.'}`
      );
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.items.errors.statusFailed') || 'Could not update archive status.'));
    }
  };

  const handleSaveConversion = async (e) => {
    e.preventDefault();
    if (!convItem || savingConv) return;
    const factor = Number(convForm.conversion_factor);
    if (!convForm.from_unit.trim()) {
      toast.error(t?.('stockModule.items.errors.selectSourceUnit') || 'Select or enter source unit.');
      return;
    }
    if (convForm.from_unit.trim().toLowerCase() === convItem.base_unit.trim().toLowerCase()) {
      toast.error(
        `${t?.('stockModule.items.errors.sourceUnitDiffPrefix') || 'Source unit must differ from item base unit'} (${convItem.base_unit}).`
      );
      return;
    }
    if (!Number.isFinite(factor) || factor <= 0) {
      toast.error(t?.('stockModule.items.errors.convFactorPositive') || 'Conversion quantity must be greater than zero.');
      return;
    }
    setSavingConv(true);
    try {
      await saveStockConversion(
        {
          stock_item_id: convItem.id,
          from_unit: convForm.from_unit.trim(),
          to_unit: convItem.base_unit,
          conversion_factor: factor,
          notes: convForm.notes,
        },
        profileId
      );
      toast.success(
        `${t?.('stockModule.items.errors.convSavedPrefix') || 'Saved:'} 1 ${convForm.from_unit} = ${factor} ${convItem.base_unit}`
      );
      setConvForm({ from_unit: 'bundle', conversion_factor: '', notes: '' });
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.items.errors.convSaveFailed') || 'Could not save conversion rule.'));
    } finally {
      setSavingConv(false);
    }
  };

  const handleDeleteConversion = async (convId) => {
    try {
      await deleteStockConversion(convId);
      toast.success(t?.('stockModule.items.errors.convDeleted') || 'Conversion rule removed.');
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.items.errors.convDeleteFailed') || 'Could not delete conversion rule.'));
    }
  };

  return (
    <div className="space-y-6">
      {/* Toolbar & Filters */}
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="h-4 w-4 text-[#4A554E] absolute left-3 top-2.5" />
            <input
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder={t?.('stockModule.items.searchPlaceholder') || 'Search stock name, code, supplier, location...'}
              className="w-full rounded-xl border border-[#173D32]/20 pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white hover:bg-[#102B24] cursor-pointer"
          >
            <Plus className="h-4 w-4" /> {t?.('stockModule.items.addItemBtn') || 'Add Stock Item'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-gray-200 bg-white px-3 py-1.5 font-semibold"
          >
            <option value="all">{t?.('stockModule.items.allCategories') || 'All Categories'}</option>
            {allCategoryNames.map((c) => (
              <option key={c} value={c}>{t?.(`stockModule.defaultCategories.${c}`) !== `stockModule.defaultCategories.${c}` ? (t?.(`stockModule.defaultCategories.${c}`) || c) : c}</option>
            ))}
          </select>

          <select
            value={stockLevelFilter}
            onChange={(e) => {
              setStockLevelFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-gray-200 bg-white px-3 py-1.5 font-semibold"
          >
            <option value="all">{t?.('stockModule.items.allStockLevels') || 'All Stock Levels'}</option>
            <option value="low_stock">{t?.('stockModule.items.lowStockOnly') || 'Low Stock Only'}</option>
            <option value="out_of_stock">{t?.('stockModule.items.outOfStockOnly') || 'Out of Stock Only'}</option>
          </select>

          <select
            value={supplierFilter}
            onChange={(e) => {
              setSupplierFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-gray-200 bg-white px-3 py-1.5 font-semibold"
          >
            <option value="all">{t?.('stockModule.items.allSuppliers') || 'All Suppliers'}</option>
            {allSuppliers.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <div className="flex gap-1 bg-[#F8F5EC] p-1 rounded-xl">
            {[
              ['active', t?.('stockModule.items.filterActive') || 'Active'],
              ['archived', t?.('stockModule.items.filterArchived') || 'Archived'],
              ['all', t?.('stockModule.items.filterAll') || 'All'],
            ].map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                onClick={() => {
                  setStatusFilter(val);
                  setPage(1);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold cursor-pointer ${
                  statusFilter === val ? 'bg-[#173D32] text-white' : 'text-[#4A554E]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Add / Edit Item Form Panel */}
      {showItemForm && (
        <form
          onSubmit={handleSaveItem}
          className="rounded-3xl bg-white border border-[#B8754B]/40 p-5 sm:p-6 space-y-4 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-bold text-[#102B24]">
              {itemForm.id
                ? `${t?.('stockModule.items.editTitle') || 'Edit Stock Item'} (${itemForm.stock_code})`
                : t?.('stockModule.items.createTitle') || 'Create New Stock Item'}
            </h3>
            <button
              type="button"
              onClick={() => setShowItemForm(false)}
              className="text-xs font-bold text-[#4A554E] hover:underline cursor-pointer"
            >
              {t?.('stockModule.common.close') || 'Close'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="font-bold text-[#102B24] block mb-1">
                {t?.('stockModule.items.stockNameLabel') || 'Stock Name *'}
              </label>
              <input
                required
                value={itemForm.name}
                onChange={(e) => setItemForm((f) => ({ ...f, name: e.target.value }))}
                placeholder={t?.('stockModule.items.stockNamePlaceholder') || 'e.g. Dry Hay Bundles / Buffalo Milk Bottles'}
                className="w-full rounded-xl border border-gray-200 px-3 py-2"
              />
            </div>

            <div>
              <label className="font-bold text-[#102B24] block mb-1">
                {t?.('stockModule.items.stockCodeLabel') || 'Stock Code'}{' '}
                <span className="font-normal text-[#4A554E]">
                  {t?.('stockModule.items.stockCodeHint') || '(optional, auto-generated if blank)'}
                </span>
              </label>
              <input
                value={itemForm.stock_code}
                onChange={(e) => setItemForm((f) => ({ ...f, stock_code: e.target.value }))}
                placeholder={t?.('stockModule.items.stockCodePlaceholder') || 'e.g. STK-FEED-01'}
                className="w-full rounded-xl border border-gray-200 px-3 py-2 uppercase"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold text-[#102B24]">
                  {t?.('stockModule.items.categoryLabel') || 'Category *'}
                </label>
                <button
                  type="button"
                  onClick={() => setShowCustomCatBox((v) => !v)}
                  className="text-[11px] font-bold text-[#B8754B] hover:underline cursor-pointer"
                >
                  {t?.('stockModule.items.addCustomCatBtn') || '+ Custom Category'}
                </button>
              </div>
              <select
                value={itemForm.category_name}
                onChange={(e) => setItemForm((f) => ({ ...f, category_name: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
              >
                {allCategoryNames.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              {showCustomCatBox && (
                <div className="mt-1.5 flex gap-1.5">
                  <input
                    value={customCategoryName}
                    onChange={(e) => setCustomCategoryName(e.target.value)}
                    placeholder={t?.('stockModule.items.customCatPlaceholder') || 'New category name'}
                    className="flex-1 rounded-lg border border-gray-200 px-2 py-1"
                  />
                  <button
                    type="button"
                    onClick={handleCreateCustomCategory}
                    className="rounded-lg bg-[#173D32] px-2.5 py-1 font-bold text-white cursor-pointer"
                  >
                    {t?.('stockModule.common.add') || 'Add'}
                  </button>
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold text-[#102B24]">
                  {t?.('stockModule.items.baseUnitLabel') || 'Base Stock Unit *'}
                </label>
                <button
                  type="button"
                  onClick={() => setShowCustomUnitBox((v) => !v)}
                  className="text-[11px] font-bold text-[#B8754B] hover:underline cursor-pointer"
                >
                  {t?.('stockModule.items.addCustomUnitBtn') || '+ Custom Unit'}
                </button>
              </div>
              <select
                value={itemForm.base_unit}
                disabled={editingItemHasMovements}
                onChange={(e) => setItemForm((f) => ({ ...f, base_unit: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 disabled:bg-gray-100 disabled:text-[#4A554E]"
              >
                {allUnitOptions.map((u) => (
                  <option key={u.code} value={u.code}>
                    {t?.(`stockModule.unitNames.${u.code}`) !== `stockModule.unitNames.${u.code}`
                      ? t?.(`stockModule.unitNames.${u.code}`) || u.name
                      : u.name}
                  </option>
                ))}
              </select>
              {editingItemHasMovements && (
                <p className="mt-1 text-[11px] text-[#8F5430]">
                  {t?.('stockModule.items.baseUnitLockedHint') ||
                    'Base unit is locked once stock movements exist to preserve historical conversion integrity.'}
                </p>
              )}
              {showCustomUnitBox && (
                <div className="mt-1.5 flex gap-1.5">
                  <input
                    value={customUnitCode}
                    onChange={(e) => setCustomUnitCode(e.target.value)}
                    placeholder={t?.('stockModule.items.customUnitCodePlaceholder') || 'Code (e.g. tin)'}
                    className="w-24 rounded-lg border border-gray-200 px-2 py-1"
                  />
                  <input
                    value={customUnitName}
                    onChange={(e) => setCustomUnitName(e.target.value)}
                    placeholder={t?.('stockModule.items.customUnitLabelPlaceholder') || 'Label (e.g. Tin 15L)'}
                    className="flex-1 rounded-lg border border-gray-200 px-2 py-1"
                  />
                  <button
                    type="button"
                    onClick={handleCreateCustomUnit}
                    className="rounded-lg bg-[#173D32] px-2.5 py-1 font-bold text-white cursor-pointer"
                  >
                    {t?.('stockModule.common.add') || 'Add'}
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className="font-bold text-[#102B24] block mb-1">
                {t?.('stockModule.items.openingQtyLabel') || 'Opening Quantity'}
              </label>
              <input
                type="number"
                step="0.0001"
                min="0"
                value={itemForm.opening_quantity}
                onChange={(e) => setItemForm((f) => ({ ...f, opening_quantity: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 px-3 py-2"
              />
            </div>

            <div>
              <label className="font-bold text-[#102B24] block mb-1">
                {t?.('stockModule.items.minAlertQtyLabel') || 'Minimum Stock Alert Qty'}
              </label>
              <input
                type="number"
                step="0.0001"
                min="0"
                value={itemForm.min_alert_quantity}
                onChange={(e) => setItemForm((f) => ({ ...f, min_alert_quantity: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 px-3 py-2"
              />
            </div>

            <div>
              <label className="font-bold text-[#102B24] block mb-1">
                {t?.('stockModule.items.storageLocationLabel') || 'Storage Location (optional)'}
              </label>
              <input
                value={itemForm.storage_location}
                onChange={(e) => setItemForm((f) => ({ ...f, storage_location: e.target.value }))}
                placeholder={t?.('stockModule.items.storageLocationPlaceholder') || 'e.g. Main Feed Shed - Rack B'}
                className="w-full rounded-xl border border-gray-200 px-3 py-2"
              />
            </div>

            <div>
              <label className="font-bold text-[#102B24] block mb-1">
                {t?.('stockModule.items.supplierNameLabel') || 'Default Supplier Name (optional)'}
              </label>
              <input
                value={itemForm.supplier_name}
                onChange={(e) => setItemForm((f) => ({ ...f, supplier_name: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 px-3 py-2"
              />
            </div>

            <div>
              <label className="font-bold text-[#102B24] block mb-1">
                {t?.('stockModule.items.supplierContactLabel') || 'Supplier Contact (optional)'}
              </label>
              <input
                value={itemForm.supplier_contact}
                onChange={(e) => setItemForm((f) => ({ ...f, supplier_contact: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 px-3 py-2"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="font-bold text-[#102B24] block mb-1">
                {t?.('stockModule.items.descriptionLabel') || 'Description'}
              </label>
              <input
                value={itemForm.description}
                onChange={(e) => setItemForm((f) => ({ ...f, description: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 px-3 py-2"
              />
            </div>

            <div>
              <label className="font-bold text-[#102B24] block mb-1">
                {t?.('stockModule.items.notesLabel') || 'Notes'}
              </label>
              <input
                value={itemForm.notes}
                onChange={(e) => setItemForm((f) => ({ ...f, notes: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 px-3 py-2"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowItemForm(false)}
              className="rounded-xl border border-gray-200 px-4 py-2 text-xs font-bold cursor-pointer"
            >
              {t?.('stockModule.common.cancel') || 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={savingItem}
              className="rounded-xl bg-[#173D32] px-5 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
            >
              {savingItem
                ? t?.('stockModule.common.saving') || 'Saving...'
                : itemForm.id
                ? t?.('stockModule.items.updateBtn') || 'Update Item'
                : t?.('stockModule.items.createBtn') || 'Create Item'}
            </button>
          </div>
        </form>
      )}

      {/* Custom Unit Conversion Drawer */}
      {convItem && (
        <div className="rounded-3xl bg-[#F8F5EC] border border-[#173D32]/20 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-bold text-[#102B24] flex items-center gap-2">
                <ArrowRightLeft className="h-4 w-4 text-[#B8754B]" />
                {t?.('stockModule.items.convTitlePrefix') || 'Custom Unit Conversions for'} {convItem.name} ({t?.('stockModule.items.convBaseUnitPrefix') || 'Base unit:'} {convItem.base_unit})
              </h3>
              <p className="text-xs text-[#4A554E]">
                {t?.('stockModule.items.convSubtitle') || 'Define exact per-item equivalents (example: 1 bundle = 100'} {convItem.base_unit}).
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConvItem(null)}
              className="text-xs font-bold text-[#173D32] hover:underline cursor-pointer"
            >
              {t?.('stockModule.common.done') || 'Done'}
            </button>
          </div>

          <form onSubmit={handleSaveConversion} className="grid sm:grid-cols-4 gap-3 text-xs">
            <select
              value={convForm.from_unit}
              onChange={(e) => setConvForm((f) => ({ ...f, from_unit: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2"
            >
              {allUnitOptions
                .filter((u) => u.code.toLowerCase() !== String(convItem.base_unit).toLowerCase())
                .map((u) => (
                  <option key={u.code} value={u.code}>
                    {t?.(`stockModule.unitNames.${u.code}`) !== `stockModule.unitNames.${u.code}`
                      ? t?.(`stockModule.unitNames.${u.code}`) || u.name
                      : u.name}
                  </option>
                ))}
            </select>
            <input
              type="number"
              step="0.0001"
              min="0.0001"
              required
              value={convForm.conversion_factor}
              onChange={(e) => setConvForm((f) => ({ ...f, conversion_factor: e.target.value }))}
              placeholder={`${t?.('stockModule.items.convQtyPrefix') || 'Qty in'} ${convItem.base_unit} ${t?.('stockModule.items.convQtySuffix') || 'per 1 unit'}`}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2"
            />
            <input
              value={convForm.notes}
              onChange={(e) => setConvForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder={t?.('stockModule.items.convNotePlaceholder') || 'Optional note (e.g. Standard supplier bundle)'}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2"
            />
            <button
              type="submit"
              disabled={savingConv}
              className="rounded-xl bg-[#173D32] px-4 py-2 font-bold text-white cursor-pointer"
            >
              {savingConv ? t?.('stockModule.common.saving') || 'Saving...' : t?.('stockModule.items.saveConvBtn') || 'Save Conversion'}
            </button>
          </form>

          <div className="space-y-1.5">
            {(conversions || [])
              .filter((c) => c.stock_item_id === convItem.id)
              .map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-xl bg-white px-3 py-2 text-xs border border-[#173D32]/10"
                >
                  <span className="font-semibold text-[#102B24]">
                    1 <strong>{c.from_unit}</strong> = <strong>{Number(c.conversion_factor)}</strong>{' '}
                    {c.to_unit}
                    {c.notes ? ` — ${c.notes}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteConversion(c.id)}
                    className="inline-flex items-center gap-1 text-red-600 hover:underline cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> {t?.('stockModule.common.remove') || 'Remove'}
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Stock Items Table */}
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-4 sm:p-6 shadow-xs space-y-4">
        {pagedItems.length === 0 ? (
          <p className="text-sm text-[#4A554E] py-8 text-center">
            {t?.('stockModule.items.empty') || 'No matching stock items found.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-gray-200 text-[#4A554E]">
                  <th className="py-2 pr-3">{t?.('stockModule.items.cols.codeName') || 'Code / Name'}</th>
                  <th className="py-2 pr-3">{t?.('stockModule.items.cols.category') || 'Category'}</th>
                  <th className="py-2 pr-3">{t?.('stockModule.items.cols.available') || 'Available'}</th>
                  <th className="py-2 pr-3">{t?.('stockModule.items.cols.alert') || 'Alert'}</th>
                  <th className="py-2 pr-3">{t?.('stockModule.items.cols.weightedRate') || 'Weighted Rate'}</th>
                  <th className="py-2 pr-3">{t?.('stockModule.items.cols.stockValue') || 'Stock Value'}</th>
                  <th className="py-2 pr-3">{t?.('stockModule.items.cols.conversions') || 'Conversions'}</th>
                  <th className="py-2 text-right">{t?.('stockModule.items.cols.actions') || 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {pagedItems.map(({ item, metrics, itemConversions }) => (
                  <tr key={item.id} className={item.is_active === false ? 'opacity-60 bg-gray-50' : 'hover:bg-[#F8F5EC]/60'}>
                    <td className="py-3 pr-3">
                      <span className="font-mono text-[11px] font-bold text-[#B8754B]">{item.stock_code}</span>
                      <p className="font-bold text-[#102B24] text-sm">{item.name}</p>
                      {item.storage_location && (
                        <span className="text-[11px] text-[#4A554E]">{item.storage_location}</span>
                      )}
                    </td>
                    <td className="py-3 pr-3">{item.category_name}</td>
                    <td className="py-3 pr-3">
                      <span
                        className={`font-bold text-sm ${
                          metrics.stockStatus === 'out_of_stock'
                            ? 'text-red-700'
                            : metrics.stockStatus === 'low_stock'
                            ? 'text-amber-700'
                            : 'text-[#173D32]'
                        }`}
                      >
                        {DISPLAY_STOCK_QTY(metrics.availableQty)} {item.base_unit}
                      </span>
                      <span className="block text-[10px] uppercase font-bold text-[#4A554E]">
                        {item.is_active === false
                          ? t?.('stockModule.statusBadges.archived') || 'ARCHIVED'
                          : t?.(`stockModule.statusBadges.${metrics.stockStatus}`) || metrics.stockStatus.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-3 pr-3">
                      {DISPLAY_STOCK_QTY(item.min_alert_quantity)} {item.base_unit}
                    </td>
                    <td className="py-3 pr-3 font-semibold">
                      {formatCurrency(metrics.weightedAvgRate)} / {item.base_unit}
                    </td>
                    <td className="py-3 pr-3 font-bold text-[#102B24]">
                      {formatCurrency(metrics.currentStockValue)}
                    </td>
                    <td className="py-3 pr-3">
                      <button
                        type="button"
                        onClick={() => openConversionDrawer(item)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#F8F5EC] px-2.5 py-1 text-[11px] font-bold text-[#173D32] hover:bg-[#DCE7D9] cursor-pointer"
                      >
                        <ArrowRightLeft className="h-3 w-3" /> {itemConversions.length} {t?.('stockModule.items.ruleSuffix') || 'rule(s)'}
                      </button>
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenItemDetails(item.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#173D32] px-2.5 py-1 text-[11px] font-bold text-white cursor-pointer"
                        >
                          <Eye className="h-3 w-3" /> {t?.('stockModule.common.details') || 'Details'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 text-[11px] font-semibold cursor-pointer"
                        >
                          <Edit3 className="h-3 w-3" /> {t?.('stockModule.common.edit') || 'Edit'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(item)}
                          className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 text-[11px] font-semibold cursor-pointer"
                        >
                          {item.is_active === false ? (
                            <>
                              <RotateCcw className="h-3 w-3" /> {t?.('stockModule.common.reactivate') || 'Reactivate'}
                            </>
                          ) : (
                            <>
                              <Archive className="h-3 w-3" /> {t?.('stockModule.common.archive') || 'Archive'}
                            </>
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 text-xs text-[#4A554E]">
            <span>
              {t?.('stockModule.common.page') || 'Page'} {safePage} {t?.('stockModule.common.of') || 'of'} {totalPages} ({filteredItems.length} {t?.('stockModule.items.itemsCountSuffix') || 'items'})
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-gray-200 px-2.5 py-1 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded-lg border border-gray-200 px-2.5 py-1 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
