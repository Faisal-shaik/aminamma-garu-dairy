import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Download,
  ExternalLink,
  FileSpreadsheet,
  History,
  Package,
  Truck,
} from 'lucide-react';
import { formatCurrency, formatDate, formatDbError } from '../../../utils/formatters';
import { generateTableReportPdf } from '../../../utils/invoicePdf';
import {
  DISPLAY_STOCK_QTY,
  ROUND_MONEY,
  buildStockItemHistory,
  buildStockReportData,
  exportStockRowsToCsv,
} from '../../../utils/stockInventoryHelpers';
import { getStockInvoiceSignedUrl } from '../../../services/stockInventoryService';

export function StockItemDetailPanel({
  item,
  conversions,
  purchases,
  usages,
  adjustments,
  settings,
  onBack,
  toast,
}) {
  const [activeSection, setActiveSection] = useState('purchases');
  const [downloading, setDownloading] = useState(false);

  const history = useMemo(
    () => buildStockItemHistory(item, purchases, usages, adjustments),
    [item, purchases, usages, adjustments]
  );

  const itemConversions = useMemo(
    () => (conversions || []).filter((c) => c.stock_item_id === item.id),
    [conversions, item.id]
  );

  const m = history.metrics;

  const handleExportItemCsv = () => {
    const report = buildStockReportData('item_history', {
      items: [item],
      purchases,
      usages,
      adjustments,
      selectedItemId: item.id,
    });
    if (report.rows.length === 0) {
      toast.info('No history entries to export.');
      return;
    }
    const res = exportStockRowsToCsv(
      `stock-item-${item.stock_code}-history.csv`,
      report.headers,
      report.rows.map((r) => report.headers.map((h) => r[h] ?? ''))
    );
    toast.success(`CSV downloaded (${res.filename}).`);
  };

  const handleExportItemPdf = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const report = buildStockReportData('item_history', {
        items: [item],
        purchases,
        usages,
        adjustments,
        selectedItemId: item.id,
      });
      const res = await generateTableReportPdf({
        title: report.title,
        businessName: settings?.business_name || 'Aminamma Gari Dairy',
        dateRange: 'Complete Item Ledger',
        totalsSummary: report.totalsSummary,
        headers: report.headers,
        rows: report.rows.map((r) => report.headers.map((h) => r[h] ?? '')),
        filename: `stock-item-${item.stock_code}-history.pdf`,
      });
      toast.success(`PDF downloaded (${res.filename}).`);
    } catch (err) {
      toast.error(err?.message || formatDbError(err, 'Could not export PDF.'));
    } finally {
      setDownloading(false);
    }
  };

  const handleOpenInvoice = async (urlOrPath) => {
    try {
      const signed = await getStockInvoiceSignedUrl(urlOrPath);
      if (signed) window.open(signed, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast.error(formatDbError(err, 'Could not open invoice attachment.'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#102B24] hover:bg-[#F8F5EC] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Stock Items
        </button>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleExportItemCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#102B24] cursor-pointer"
          >
            <FileSpreadsheet className="h-4 w-4 text-[#173D32]" /> Export Item CSV
          </button>
          <button
            type="button"
            disabled={downloading}
            onClick={handleExportItemPdf}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-3.5 py-2 text-xs font-bold text-white cursor-pointer"
          >
            <Download className="h-4 w-4" /> {downloading ? 'Generating...' : 'Download Item PDF'}
          </button>
        </div>
      </div>

      {/* Item Header & Balance Formula */}
      <div className="rounded-3xl bg-white border border-[#173D32]/12 p-5 sm:p-6 space-y-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <span className="font-mono text-xs font-bold text-[#B8754B]">{item.stock_code}</span>
            <h2 className="font-display text-2xl font-bold text-[#102B24] mt-0.5">{item.name}</h2>
            <p className="text-xs text-[#4A554E] mt-1">
              Category: <strong>{item.category_name}</strong> • Base Unit:{' '}
              <strong>{item.base_unit}</strong>
              {item.storage_location ? ` • Location: ${item.storage_location}` : ''}
              {item.supplier_name ? ` • Default Supplier: ${item.supplier_name}` : ''}
            </p>
            {item.description && (
              <p className="text-xs text-[#292D29] mt-2">{item.description}</p>
            )}
          </div>

          <div className="rounded-2xl bg-[#102B24] text-white px-5 py-4 text-right">
            <p className="text-[11px] uppercase tracking-wider text-[#DCE7D9]">Available Stock</p>
            <p className="font-display text-2xl font-bold text-[#E8B890]">
              {DISPLAY_STOCK_QTY(m.availableQty)} {item.base_unit}
            </p>
            <p className="text-[11px] text-[#DCE7D9] mt-0.5">
              Min Alert: {DISPLAY_STOCK_QTY(item.min_alert_quantity)} {item.base_unit}
            </p>
          </div>
        </div>

        {/* Formula Breakdown + Valuation */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
          {[
            ['Opening', `${DISPLAY_STOCK_QTY(m.openingQty)} ${item.base_unit}`],
            ['+ Purchased', `${DISPLAY_STOCK_QTY(m.purchasedQty)} ${item.base_unit}`],
            ['+ Pos. Adj', `${DISPLAY_STOCK_QTY(m.positiveAdjustmentsQty)} ${item.base_unit}`],
            ['- Usage', `${DISPLAY_STOCK_QTY(m.usedQty)} ${item.base_unit}`],
            ['- Wastage', `${DISPLAY_STOCK_QTY(m.wastageQty)} ${item.base_unit}`],
            ['- Neg. Adj', `${DISPLAY_STOCK_QTY(m.negativeAdjustmentsQty)} ${item.base_unit}`],
            ['Weighted Rate', `${formatCurrency(ROUND_MONEY(m.weightedAvgRate))} / ${item.base_unit}`],
          ].map(([lbl, val]) => (
            <div key={lbl} className="rounded-2xl bg-[#F8F5EC] p-3">
              <p className="text-[11px] font-semibold text-[#4A554E]">{lbl}</p>
              <p className="font-bold text-[#102B24] mt-1">{val}</p>
            </div>
          ))}
        </div>

        <div className="grid sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-2xl bg-[#F5E7DC]/70 p-3.5">
            <p className="text-[#8F5430] font-semibold">Total Purchase Cost</p>
            <p className="font-display text-lg font-bold text-[#102B24] mt-0.5">
              {formatCurrency(m.totalPurchaseCost)}
            </p>
          </div>
          <div className="rounded-2xl bg-[#DCE7D9]/70 p-3.5">
            <p className="text-[#173D32] font-semibold">Total Consumption Cost</p>
            <p className="font-display text-lg font-bold text-[#102B24] mt-0.5">
              {formatCurrency(m.consumptionCost)}
            </p>
          </div>
          <div className="rounded-2xl bg-[#173D32] text-white p-3.5">
            <p className="text-[#DCE7D9] font-semibold">Current Remaining Stock Value</p>
            <p className="font-display text-lg font-bold text-[#E8B890] mt-0.5">
              {formatCurrency(m.currentStockValue)}
            </p>
          </div>
        </div>

        {itemConversions.length > 0 && (
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="font-bold text-[#4A554E]">Configured Unit Conversions:</span>
            {itemConversions.map((c) => (
              <span key={c.id} className="rounded-full bg-[#F8F5EC] px-3 py-1 font-semibold text-[#102B24]">
                1 {c.from_unit} = {Number(c.conversion_factor)} {c.to_unit}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* History Sub-tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          ['purchases', `Purchases (${history.purchases.length})`],
          ['usages', `Daily Usage (${history.usages.length})`],
          ['wastages', `Wastage (${history.wastages.length})`],
          ['adjustments', `Adjustments (${history.adjustments.length})`],
          ['suppliers', `Supplier History (${history.supplierHistory.length})`],
          ['costs', `Cost History (${history.costHistory.length})`],
          ['valuation', `Stock Value History (${history.valueTimeline.length})`],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveSection(id)}
            className={`rounded-xl px-3.5 py-2 text-xs font-bold cursor-pointer ${
              activeSection === id
                ? 'bg-[#173D32] text-white'
                : 'bg-white border border-[#173D32]/15 text-[#4A554E] hover:bg-[#F8F5EC]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* History Content */}
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 shadow-xs overflow-x-auto">
        {activeSection === 'purchases' && (
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Supplier</th>
                <th className="py-2 pr-3">Invoice #</th>
                <th className="py-2 pr-3">Qty Entered</th>
                <th className="py-2 pr-3">Base Qty</th>
                <th className="py-2 pr-3">Total Cost</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 text-right">Attachment</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {history.purchases.map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5 pr-3">{formatDate(p.purchase_date)}</td>
                  <td className="py-2.5 pr-3 font-semibold">{p.supplier_name}</td>
                  <td className="py-2.5 pr-3">{p.invoice_number || '—'}</td>
                  <td className="py-2.5 pr-3">{DISPLAY_STOCK_QTY(p.quantity_entered)} {p.unit_entered}</td>
                  <td className="py-2.5 pr-3 font-semibold">{DISPLAY_STOCK_QTY(p.quantity_base)} {p.base_unit_snapshot}</td>
                  <td className="py-2.5 pr-3 font-bold">{formatCurrency(p.total_cost)}</td>
                  <td className="py-2.5 pr-3 uppercase text-[11px] font-bold">{String(p.payment_status).replace(/_/g, ' ')}</td>
                  <td className="py-2.5 text-right">
                    {p.invoice_attachment_url ? (
                      <button
                        type="button"
                        onClick={() => handleOpenInvoice(p.invoice_attachment_url)}
                        className="inline-flex items-center gap-1 text-[#173D32] font-bold hover:underline cursor-pointer"
                      >
                        <ExternalLink className="h-3 w-3" /> View
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
              {history.purchases.length === 0 && (
                <tr><td colSpan={8} className="py-6 text-center text-[#4A554E]">No purchase records yet.</td></tr>
              )}
            </tbody>
          </table>
        )}

        {activeSection === 'usages' && (
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Qty Entered</th>
                <th className="py-2 pr-3">Base Qty</th>
                <th className="py-2 pr-3">Purpose</th>
                <th className="py-2 pr-3">Where Used</th>
                <th className="py-2 pr-3">Recorded By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {history.usages.map((u) => (
                <tr key={u.id}>
                  <td className="py-2.5 pr-3">{formatDate(u.usage_date)}</td>
                  <td className="py-2.5 pr-3">{DISPLAY_STOCK_QTY(u.quantity_entered)} {u.unit_entered}</td>
                  <td className="py-2.5 pr-3 font-bold">{DISPLAY_STOCK_QTY(u.quantity_base)} {u.base_unit_snapshot}</td>
                  <td className="py-2.5 pr-3">{u.purpose}</td>
                  <td className="py-2.5 pr-3">{u.used_where}</td>
                  <td className="py-2.5 pr-3">{u.recorded_by_name || 'Admin'}</td>
                </tr>
              ))}
              {history.usages.length === 0 && (
                <tr><td colSpan={6} className="py-6 text-center text-[#4A554E]">No daily usage records yet.</td></tr>
              )}
            </tbody>
          </table>
        )}

        {(activeSection === 'wastages' || activeSection === 'adjustments') && (
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Type</th>
                <th className="py-2 pr-3">Qty</th>
                <th className="py-2 pr-3">Reason</th>
                <th className="py-2 pr-3">Recorded By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {(activeSection === 'wastages' ? history.wastages : history.adjustments).map((a) => (
                <tr key={a.id}>
                  <td className="py-2.5 pr-3">{formatDate(a.transaction_date)}</td>
                  <td className="py-2.5 pr-3 uppercase font-bold text-[11px]">{a.transaction_type.replace(/_/g, ' ')}</td>
                  <td className="py-2.5 pr-3 font-bold">{DISPLAY_STOCK_QTY(a.quantity_base)} {a.base_unit_snapshot}</td>
                  <td className="py-2.5 pr-3">{a.reason}</td>
                  <td className="py-2.5 pr-3">{a.recorded_by_name || 'Admin'}</td>
                </tr>
              ))}
              {(activeSection === 'wastages' ? history.wastages : history.adjustments).length === 0 && (
                <tr><td colSpan={5} className="py-6 text-center text-[#4A554E]">No records found.</td></tr>
              )}
            </tbody>
          </table>
        )}

        {activeSection === 'suppliers' && (
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-2 pr-3"><Truck className="h-3.5 w-3.5 inline mr-1" />Supplier</th>
                <th className="py-2 pr-3">Purchases</th>
                <th className="py-2 pr-3">Total Supplied ({item.base_unit})</th>
                <th className="py-2 pr-3">Total Spend</th>
                <th className="py-2 pr-3">Last Purchase</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {history.supplierHistory.map((s) => (
                <tr key={s.supplierName}>
                  <td className="py-2.5 pr-3 font-bold text-[#102B24]">{s.supplierName}</td>
                  <td className="py-2.5 pr-3">{s.purchasesCount}</td>
                  <td className="py-2.5 pr-3">{DISPLAY_STOCK_QTY(s.totalQtyBase)} {item.base_unit}</td>
                  <td className="py-2.5 pr-3 font-bold">{formatCurrency(s.totalSpend)}</td>
                  <td className="py-2.5 pr-3">{formatDate(s.lastPurchaseDate)}</td>
                </tr>
              ))}
              {history.supplierHistory.length === 0 && (
                <tr><td colSpan={5} className="py-6 text-center text-[#4A554E]">No supplier history yet.</td></tr>
              )}
            </tbody>
          </table>
        )}

        {activeSection === 'costs' && (
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Purchase Detail</th>
                <th className="py-2 pr-3">Batch Rate / {item.base_unit}</th>
                <th className="py-2 pr-3">Weighted Avg Rate After</th>
                <th className="py-2 pr-3">Purchase Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {history.costHistory.map((c, idx) => (
                <tr key={`${c.date}-${idx}`}>
                  <td className="py-2.5 pr-3">{formatDate(c.date)}</td>
                  <td className="py-2.5 pr-3">{c.supplier}</td>
                  <td className="py-2.5 pr-3">{formatCurrency(c.purchaseRatePerBase)}</td>
                  <td className="py-2.5 pr-3 font-bold text-[#173D32]">{formatCurrency(c.weightedAvgRateAfter)}</td>
                  <td className="py-2.5 pr-3 font-semibold">{formatCurrency(c.purchaseTotalCost)}</td>
                </tr>
              ))}
              {history.costHistory.length === 0 && (
                <tr><td colSpan={5} className="py-6 text-center text-[#4A554E]">No cost changes recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        )}

        {activeSection === 'valuation' && (
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-2 pr-3"><History className="h-3.5 w-3.5 inline mr-1" />Date</th>
                <th className="py-2 pr-3"><Package className="h-3.5 w-3.5 inline mr-1" />Movement</th>
                <th className="py-2 pr-3">Change ({item.base_unit})</th>
                <th className="py-2 pr-3">Balance After</th>
                <th className="py-2 pr-3">Weighted Rate</th>
                <th className="py-2 pr-3">Stock Value After</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {history.valueTimeline.map((ev) => (
                <tr key={ev.id}>
                  <td className="py-2.5 pr-3">{ev.date === 'Opening' ? 'Opening' : formatDate(ev.date)}</td>
                  <td className="py-2.5 pr-3">{ev.detail}</td>
                  <td className={`py-2.5 pr-3 font-bold ${ev.deltaBase >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                    {ev.deltaBase >= 0 ? '+' : ''}
                    {DISPLAY_STOCK_QTY(ev.deltaBase)}
                  </td>
                  <td className="py-2.5 pr-3 font-semibold">{DISPLAY_STOCK_QTY(ev.balanceQty)} {item.base_unit}</td>
                  <td className="py-2.5 pr-3">{formatCurrency(ev.weightedRate)}</td>
                  <td className="py-2.5 pr-3 font-bold text-[#102B24]">{formatCurrency(ev.stockValue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
