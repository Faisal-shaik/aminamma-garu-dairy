import { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Paperclip,
  RotateCcw,
  ShoppingBag,
} from 'lucide-react';
import { formatCurrency, formatDate, formatDbError } from '../../../utils/formatters';
import { addDaysIST, getTodayIST } from '../../../utils/istDate';
import {
  DISPLAY_STOCK_QTY,
  PAYMENT_STATUS_OPTIONS,
  calculatePurchaseTotals,
  computeStockItemMetrics,
  convertToBaseQuantity,
  resolveUnitConversionFactor,
} from '../../../utils/stockInventoryHelpers';
import {
  getStockInvoiceSignedUrl,
  recordStockPurchase,
  recordStockWastageOrAdjustment,
  uploadStockInvoiceAttachment,
} from '../../../services/stockInventoryService';

const PAGE_SIZE = 10;

export function StockPurchasesTab({
  items,
  conversions,
  purchases,
  usages,
  adjustments,
  profileId,
  profileName,
  onRefresh,
  toast,
  t,
}) {
  const todayStr = getTodayIST();
  const activeItems = useMemo(() => (items || []).filter((i) => i.is_active !== false), [items]);
  const itemMap = useMemo(() => new Map((items || []).map((i) => [i.id, i])), [items]);

  const [form, setForm] = useState({
    stock_item_id: activeItems[0]?.id || '',
    purchase_date: todayStr,
    supplier_name: activeItems[0]?.supplier_name || '',
    invoice_number: '',
    quantity_entered: '',
    unit_entered: activeItems[0]?.base_unit || 'kg',
    price_per_entered_unit: '',
    additional_expenses: '0',
    payment_status: 'paid',
    amount_paid: '',
    invoice_attachment_url: '',
    invoice_attachment_name: '',
    notes: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);

  // History filters & pagination
  const [startDate, setStartDate] = useState(addDaysIST(todayStr, -29));
  const [endDate, setEndDate] = useState(todayStr);
  const [supplierFilter, setSupplierFilter] = useState('');
  const [itemFilter, setItemFilter] = useState('all');
  const [page, setPage] = useState(1);

  const selectedItem = itemMap.get(form.stock_item_id) || activeItems[0] || null;
  const itemUnitChoices = useMemo(() => {
    if (!selectedItem) return ['kg'];
    const set = new Set([selectedItem.base_unit]);
    for (const c of conversions || []) {
      if (c.stock_item_id === selectedItem.id && c.is_active !== false) {
        set.add(c.from_unit);
      }
    }
    return Array.from(set);
  }, [selectedItem, conversions]);

  const effectiveUnit = useMemo(() => {
    if (!selectedItem) return form.unit_entered || 'kg';
    const match = itemUnitChoices.find(
      (u) => u.toLowerCase() === String(form.unit_entered || '').toLowerCase()
    );
    return match || selectedItem.base_unit;
  }, [selectedItem, itemUnitChoices, form.unit_entered]);

  const convCheck = useMemo(() => {
    if (!selectedItem) return { valid: false, factor: 1, reason: '' };
    return resolveUnitConversionFactor(selectedItem, effectiveUnit, conversions);
  }, [selectedItem, effectiveUnit, conversions]);

  const qtyConv = useMemo(
    () => (convCheck.valid ? convertToBaseQuantity(form.quantity_entered, convCheck.factor) : { valid: false }),
    [form.quantity_entered, convCheck]
  );

  const costCalc = useMemo(
    () =>
      calculatePurchaseTotals({
        quantityEntered: form.quantity_entered,
        pricePerUnit: form.price_per_entered_unit,
        additionalExpenses: form.additional_expenses,
      }),
    [form.quantity_entered, form.price_per_entered_unit, form.additional_expenses]
  );

  const handleSelectItem = (newId) => {
    const it = itemMap.get(newId);
    setForm((f) => ({
      ...f,
      stock_item_id: newId,
      unit_entered: it?.base_unit || f.unit_entered,
      supplier_name: f.supplier_name || it?.supplier_name || '',
    }));
  };

  const handleUploadAttachment = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    try {
      const uploaded = await uploadStockInvoiceAttachment(file);
      setForm((f) => ({
        ...f,
        invoice_attachment_url: uploaded.path,
        invoice_attachment_name: uploaded.originalName,
      }));
      toast.success(
        `${t?.('stockModule.purchases.errors.attachedPrefix') || 'Invoice attached'} (${uploaded.originalName}).`
      );
    } catch (err) {
      toast.error(err?.message || formatDbError(err, t?.('stockModule.purchases.errors.uploadFailed') || 'Could not upload invoice file.'));
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !selectedItem) return;
    if (!form.supplier_name.trim()) {
      toast.error(t?.('stockModule.purchases.errors.supplierRequired') || 'Supplier name is required.');
      return;
    }
    if (!convCheck.valid) {
      toast.error(convCheck.reason);
      return;
    }
    if (!qtyConv.valid) {
      toast.error(qtyConv.reason);
      return;
    }
    if (!costCalc.valid) {
      toast.error(costCalc.reason);
      return;
    }

    const paidAmt =
      form.payment_status === 'paid'
        ? costCalc.totalCost
        : form.payment_status === 'pending'
        ? 0
        : Number(form.amount_paid || 0);

    if (!Number.isFinite(paidAmt) || paidAmt < 0) {
      toast.error(t?.('stockModule.purchases.errors.paidNegative') || 'Paid amount cannot be negative.');
      return;
    }

    setSubmitting(true);
    try {
      await recordStockPurchase(
        {
          ...form,
          stock_item_id: selectedItem.id,
          stock_item_name_snapshot: selectedItem.name,
          unit_entered: convCheck.enteredUnit,
          conversion_factor_used: convCheck.factor,
          quantity_entered: qtyConv.quantityEntered,
          quantity_base: qtyConv.quantityBase,
          base_unit_snapshot: selectedItem.base_unit,
          amount_paid: paidAmt,
        },
        profileId
      );
      toast.success(
        `${t?.('stockModule.purchases.errors.recordedPrefix') || 'Purchase recorded'} (${DISPLAY_STOCK_QTY(qtyConv.quantityBase)} ${selectedItem.base_unit}).`
      );
      setForm((f) => ({
        ...f,
        invoice_number: '',
        quantity_entered: '',
        price_per_entered_unit: '',
        additional_expenses: '0',
        amount_paid: '',
        invoice_attachment_url: '',
        invoice_attachment_name: '',
        notes: '',
      }));
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.purchases.errors.saveFailed') || 'Could not save purchase entry.'));
    } finally {
      setSubmitting(false);
    }
  };

  // Non-destructive reversal entry instead of deleting historical purchase
  const handleReversePurchase = async (purchase) => {
    const item = itemMap.get(purchase.stock_item_id);
    if (!item) return;
    const m = computeStockItemMetrics(item, purchases, usages, adjustments);
    if (m.availableQty - Number(purchase.quantity_base) < 0) {
      toast.error(
        `${t?.('stockModule.purchases.errors.cannotReversePrefix') || 'Cannot reverse purchase directly: only'} ${DISPLAY_STOCK_QTY(m.availableQty)} ${item.base_unit} ${t?.('stockModule.purchases.errors.cannotReverseMid') || 'remaining, but reversal requires'} ${DISPLAY_STOCK_QTY(purchase.quantity_base)} ${item.base_unit}.`
      );
      return;
    }
    const reason = window.prompt(
      `${t?.('stockModule.purchases.errors.reversePromptPrefix') || 'Enter reason to record a non-destructive reversal for'} ${purchase.stock_item_name_snapshot} (${DISPLAY_STOCK_QTY(purchase.quantity_base)} ${purchase.base_unit_snapshot}):`,
      t?.('stockModule.purchases.errors.reverseDefaultReason') || 'Purchase entry entered in error'
    );
    if (!reason || !reason.trim()) return;
    try {
      await recordStockWastageOrAdjustment(
        {
          stock_item_id: purchase.stock_item_id,
          stock_item_name_snapshot: purchase.stock_item_name_snapshot,
          transaction_date: todayStr,
          transaction_type: 'negative_adjustment',
          quantity_entered: purchase.quantity_entered,
          unit_entered: purchase.unit_entered,
          conversion_factor_used: purchase.conversion_factor_used,
          quantity_base: purchase.quantity_base,
          base_unit_snapshot: purchase.base_unit_snapshot,
          reason: `${t?.('stockModule.purchases.errors.reversalPrefix') || 'Reversal of purchase'} ${purchase.invoice_number || purchase.purchase_date}: ${reason.trim()}`,
          related_transaction_id: purchase.id,
          recorded_by_name: profileName || 'Admin',
        },
        profileId
      );
      toast.success(
        t?.('stockModule.purchases.errors.reversalSuccess') ||
          'Reversal adjustment recorded (original purchase history preserved).'
      );
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.purchases.errors.reversalFailed') || 'Could not record purchase reversal.'));
    }
  };

  const handleOpenAttachment = async (pathOrUrl) => {
    try {
      const signed = await getStockInvoiceSignedUrl(pathOrUrl);
      if (signed) window.open(signed, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast.error(formatDbError(err, t?.('stockModule.purchases.errors.attachmentOpenFailed') || 'Could not open invoice attachment.'));
    }
  };

  const filteredPurchases = useMemo(() => {
    const q = supplierFilter.trim().toLowerCase();
    return (purchases || []).filter((p) => {
      if (startDate && p.purchase_date < startDate) return false;
      if (endDate && p.purchase_date > endDate) return false;
      if (itemFilter !== 'all' && p.stock_item_id !== itemFilter) return false;
      if (q && !String(p.supplier_name || '').toLowerCase().includes(q) && !String(p.invoice_number || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [purchases, startDate, endDate, itemFilter, supplierFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredPurchases.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedPurchases = filteredPurchases.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="space-y-6">
      {/* Purchase Entry Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
              <ShoppingBag className="h-5 w-5 text-[#173D32]" />
              {t?.('stockModule.purchases.title') || 'Record Stock Purchase'}
            </h2>
            <p className="text-xs text-[#4A554E]">
              {t?.('stockModule.purchases.subtitle') ||
                'Enter quantity in base unit or any configured conversion unit; totals and weighted-average cost update automatically.'}
            </p>
          </div>
          {costCalc.valid && (
            <div className="rounded-2xl bg-[#102B24] text-white px-4 py-2 text-right">
              <span className="text-[10px] uppercase tracking-wider text-[#DCE7D9] block">
                {t?.('stockModule.purchases.totalPurchaseCost') || 'Total Purchase Cost'}
              </span>
              <span className="font-display text-lg font-bold text-[#E8B890]">
                {formatCurrency(costCalc.totalCost)}
              </span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.purchases.fields.stockItem') || 'Stock Item *'}
            </label>
            <select
              required
              value={form.stock_item_id}
              onChange={(e) => handleSelectItem(e.target.value)}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
            >
              <option value="">{t?.('stockModule.purchases.selectItem') || 'Select item...'}</option>
              {activeItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} ({it.stock_code}) [{it.base_unit}]
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.purchases.fields.purchaseDate') || 'Purchase Date *'}
            </label>
            <input
              type="date"
              required
              value={form.purchase_date}
              onChange={(e) => setForm((f) => ({ ...f, purchase_date: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.purchases.fields.supplierName') || 'Supplier Name *'}
            </label>
            <input
              required
              value={form.supplier_name}
              onChange={(e) => setForm((f) => ({ ...f, supplier_name: e.target.value }))}
              placeholder={t?.('stockModule.purchases.fields.supplierPlaceholder') || 'e.g. Sri Venkateswara Agro Feeds'}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.purchases.fields.invoiceNo') || 'Invoice / Bill #'}
            </label>
            <input
              value={form.invoice_number}
              onChange={(e) => setForm((f) => ({ ...f, invoice_number: e.target.value }))}
              placeholder={t?.('stockModule.common.optional') || 'Optional'}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.purchases.fields.quantity') || 'Quantity *'}
            </label>
            <input
              type="number"
              step="0.0001"
              min="0.0001"
              required
              value={form.quantity_entered}
              onChange={(e) => setForm((f) => ({ ...f, quantity_entered: e.target.value }))}
              placeholder={t?.('stockModule.purchases.fields.qtyPlaceholder') || 'e.g. 100'}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.purchases.fields.unit') || 'Unit *'}
            </label>
            <select
              value={effectiveUnit}
              onChange={(e) => setForm((f) => ({ ...f, unit_entered: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
            >
              {itemUnitChoices.map((u) => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
            {convCheck.valid && qtyConv.valid && selectedItem && convCheck.factor !== 1 && (
              <span className="text-[11px] font-semibold text-[#173D32] mt-1 block">
                = {DISPLAY_STOCK_QTY(qtyConv.quantityBase)} {selectedItem.base_unit}
              </span>
            )}
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.purchases.fields.pricePerPrefix') || 'Price per'}{' '}
              {effectiveUnit || t?.('stockModule.purchases.fields.priceUnitFallback') || 'unit'}{' '}
              {t?.('stockModule.purchases.fields.pricePerSuffix') || '(Rs) *'}
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              required
              value={form.price_per_entered_unit}
              onChange={(e) => setForm((f) => ({ ...f, price_per_entered_unit: e.target.value }))}
              placeholder={t?.('stockModule.purchases.fields.pricePlaceholder') || 'e.g. 40'}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.purchases.fields.additionalExpenses') || 'Additional Expenses (Rs)'}
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={form.additional_expenses}
              onChange={(e) => setForm((f) => ({ ...f, additional_expenses: e.target.value }))}
              placeholder={t?.('stockModule.purchases.fields.extraExpensesPlaceholder') || 'Transport / loading'}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.purchases.fields.paymentStatus') || 'Payment Status *'}
            </label>
            <select
              value={form.payment_status}
              onChange={(e) => setForm((f) => ({ ...f, payment_status: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
            >
              {PAYMENT_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t?.(`stockModule.paymentStatuses.${opt.value}`) || opt.label}
                </option>
              ))}
            </select>
          </div>

          {form.payment_status === 'partially_paid' && (
            <div>
              <label className="font-bold text-[#102B24] block mb-1">
                {t?.('stockModule.purchases.fields.amountPaid') || 'Amount Paid (Rs)'}
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.amount_paid}
                onChange={(e) => setForm((f) => ({ ...f, amount_paid: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 px-3 py-2"
              />
            </div>
          )}

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.purchases.fields.invoiceAttachment') || 'Invoice Attachment (PDF/Image, optional)'}
            </label>
            <label className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-[#173D32]/30 bg-[#F8F5EC] px-3 py-2 w-full cursor-pointer">
              <Paperclip className="h-3.5 w-3.5 text-[#173D32]" />
              <span className="truncate">
                {uploadingFile
                  ? t?.('stockModule.purchases.fields.uploading') || 'Uploading...'
                  : form.invoice_attachment_name || t?.('stockModule.purchases.fields.chooseFile') || 'Choose PDF / JPG / PNG'}
              </span>
              <input
                type="file"
                accept=".pdf,image/jpeg,image/png,image/webp"
                onChange={handleUploadAttachment}
                className="hidden"
              />
            </label>
          </div>

          <div className="sm:col-span-2">
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.purchases.fields.notes') || 'Notes'}
            </label>
            <input
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder={t?.('stockModule.purchases.fields.notesPlaceholder') || 'Optional purchase notes'}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs text-[#4A554E]">
            {t?.('stockModule.purchases.subtotal') || 'Subtotal:'} <strong>{formatCurrency(costCalc.subtotalCost)}</strong> + {t?.('stockModule.purchases.extraExpenses') || 'Extra Expenses:'}{' '}
            <strong>{formatCurrency(form.additional_expenses || 0)}</strong> ={' '}
            <strong className="text-[#173D32]">{formatCurrency(costCalc.totalCost)}</strong>
          </p>
          <button
            type="submit"
            disabled={submitting || !selectedItem}
            className="rounded-xl bg-[#173D32] px-5 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
          >
            {submitting
              ? t?.('stockModule.common.saving') || 'Saving...'
              : t?.('stockModule.purchases.saveBtn') || 'Save Purchase Entry'}
          </button>
        </div>
      </form>

      {/* Purchase History */}
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-lg font-bold text-[#102B24]">
            {t?.('stockModule.purchases.historyTitle') || 'Purchase History'}
          </h3>
          <div className="flex flex-wrap gap-2 text-xs">
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-gray-200 px-2.5 py-1.5"
            />
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-gray-200 px-2.5 py-1.5"
            />
            <select
              value={itemFilter}
              onChange={(e) => {
                setItemFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-gray-200 bg-white px-2.5 py-1.5"
            >
              <option value="all">{t?.('stockModule.purchases.allItems') || 'All Items'}</option>
              {(items || []).map((i) => (
                <option key={i.id} value={i.id}>{i.name}</option>
              ))}
            </select>
            <input
              value={supplierFilter}
              onChange={(e) => {
                setSupplierFilter(e.target.value);
                setPage(1);
              }}
              placeholder={t?.('stockModule.purchases.filterPlaceholder') || 'Filter supplier or bill #...'}
              className="rounded-xl border border-gray-200 px-3 py-1.5"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-2 pr-3">{t?.('stockModule.purchases.cols.date') || 'Date'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.purchases.cols.item') || 'Item'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.purchases.cols.supplierBill') || 'Supplier / Bill'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.purchases.cols.quantity') || 'Quantity'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.purchases.cols.baseEq') || 'Base Eq.'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.purchases.cols.totalCost') || 'Total Cost'}</th>
                <th className="py-2 pr-3">{t?.('stockModule.purchases.cols.payment') || 'Payment'}</th>
                <th className="py-2 text-right">{t?.('stockModule.purchases.cols.actions') || 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {pagedPurchases.map((p) => (
                <tr key={p.id} className="hover:bg-[#F8F5EC]/60">
                  <td className="py-2.5 pr-3">{formatDate(p.purchase_date)}</td>
                  <td className="py-2.5 pr-3 font-bold text-[#102B24]">{p.stock_item_name_snapshot}</td>
                  <td className="py-2.5 pr-3">
                    {p.supplier_name}
                    {p.invoice_number && (
                      <span className="block text-[11px] text-[#4A554E]">
                        {t?.('stockModule.purchases.billPrefix') || 'Bill:'} {p.invoice_number}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    {DISPLAY_STOCK_QTY(p.quantity_entered)} {p.unit_entered} @{' '}
                    {formatCurrency(p.price_per_entered_unit)}
                  </td>
                  <td className="py-2.5 pr-3 font-semibold">
                    {DISPLAY_STOCK_QTY(p.quantity_base)} {p.base_unit_snapshot}
                  </td>
                  <td className="py-2.5 pr-3 font-bold">{formatCurrency(p.total_cost)}</td>
                  <td className="py-2.5 pr-3 uppercase text-[11px] font-bold">
                    {t?.(`stockModule.paymentStatuses.${p.payment_status}`) || String(p.payment_status).replace(/_/g, ' ')}
                  </td>
                  <td className="py-2.5 text-right space-x-2">
                    {p.invoice_attachment_url && (
                      <button
                        type="button"
                        onClick={() => handleOpenAttachment(p.invoice_attachment_url)}
                        className="inline-flex items-center gap-1 text-[#173D32] font-bold hover:underline cursor-pointer"
                      >
                        <ExternalLink className="h-3 w-3" /> {t?.('stockModule.purchases.viewBill') || 'Bill'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleReversePurchase(p)}
                      className="inline-flex items-center gap-1 text-[#B8754B] font-bold hover:underline cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" /> {t?.('stockModule.purchases.reverse') || 'Reverse'}
                    </button>
                  </td>
                </tr>
              ))}
              {pagedPurchases.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[#4A554E]">
                    {t?.('stockModule.purchases.empty') || 'No purchases match the selected filters.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between text-xs text-[#4A554E]">
            <span>{t?.('stockModule.common.page') || 'Page'} {safePage} {t?.('stockModule.common.of') || 'of'} {totalPages}</span>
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
