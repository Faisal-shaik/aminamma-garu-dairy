import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, FileText } from 'lucide-react';
import { formatDbError } from '../../../utils/formatters';
import { generateTableReportPdf } from '../../../utils/invoicePdf';
import { getMonthStartIST, getTodayIST } from '../../../utils/istDate';
import { buildStockReportData, exportStockRowsToCsv } from '../../../utils/stockInventoryHelpers';

const STOCK_REPORT_TYPES = [
  ['current_stock', 'Current Stock Report'],
  ['daily_usage', 'Daily Usage Report'],
  ['purchase_report', 'Purchase Report'],
  ['wastage_report', 'Wastage Report'],
  ['low_stock', 'Low-Stock Report'],
  ['monthly_statement', 'Monthly Stock Statement'],
  ['item_history', 'Individual Stock Item History'],
];

const PAGE_SIZE = 15;

export function StockReportsTab({ items, purchases, usages, adjustments, settings, toast, t }) {
  const todayStr = getTodayIST();
  const [reportType, setReportType] = useState('current_stock');
  const [startDate, setStartDate] = useState(getMonthStartIST());
  const [endDate, setEndDate] = useState(todayStr);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [selectedItemId, setSelectedItemId] = useState(items?.[0]?.id || '');
  const [page, setPage] = useState(1);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const uniqueCategories = useMemo(
    () => Array.from(new Set((items || []).map((i) => i.category_name).filter(Boolean))).sort(),
    [items]
  );

  const uniqueSuppliers = useMemo(
    () =>
      Array.from(
        new Set(
          [...(items || []).map((i) => i.supplier_name), ...(purchases || []).map((p) => p.supplier_name)]
            .map((s) => String(s || '').trim())
            .filter(Boolean)
        )
      ).sort(),
    [items, purchases]
  );

  const effectiveSelectedItemId = selectedItemId || items?.[0]?.id || '';

  const activeReport = useMemo(
    () =>
      buildStockReportData(reportType, {
        items,
        purchases,
        usages,
        adjustments,
        selectedItemId: effectiveSelectedItemId || null,
        startDate,
        endDate,
        categoryFilter,
        supplierFilter,
      }),
    [
      reportType,
      items,
      purchases,
      usages,
      adjustments,
      selectedItemId,
      startDate,
      endDate,
      categoryFilter,
      supplierFilter,
    ]
  );

  const totalPages = Math.max(1, Math.ceil(activeReport.rows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = activeReport.rows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleExportCsv = () => {
    if (activeReport.rows.length === 0) {
      toast.info(t?.('stockModule.reports.noRowsToast') || 'No rows available for the selected filters.');
      return;
    }
    try {
      const csvRows = activeReport.rows.map((r) => activeReport.headers.map((h) => r[h] ?? ''));
      const res = exportStockRowsToCsv(
        `stock-${reportType}-${startDate}-to-${endDate}.csv`,
        activeReport.headers,
        csvRows
      );
      toast.success(`${t?.('stockModule.reports.csvDownloadedPrefix') || 'CSV downloaded'} (${res.filename}).`);
    } catch (err) {
      toast.error(err?.message || formatDbError(err, t?.('stockModule.reports.csvFailed') || 'Could not download CSV.'));
    }
  };

  const handleDownloadPdf = async () => {
    if (downloadingPdf) return;
    if (activeReport.rows.length === 0) {
      toast.info(t?.('stockModule.reports.noRowsToast') || 'No rows available for the selected filters.');
      return;
    }
    setDownloadingPdf(true);
    try {
      const pdfRows = activeReport.rows.map((r) => activeReport.headers.map((h) => r[h] ?? ''));
      const res = await generateTableReportPdf({
        title: activeReport.title,
        businessName: settings?.business_name || 'Aminamma Gari Dairy',
        dateRange: `${startDate} to ${endDate}`,
        totalsSummary: activeReport.totalsSummary,
        headers: activeReport.headers,
        rows: pdfRows,
        filename: `stock-${reportType}-${startDate}-to-${endDate}.pdf`,
      });
      toast.success(`${t?.('stockModule.reports.pdfDownloadedPrefix') || 'PDF downloaded'} (${res.filename}).`);
    } catch (err) {
      toast.error(err?.message || formatDbError(err, t?.('stockModule.reports.pdfFailed') || 'Could not generate PDF.'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Controls & Export Actions */}
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
              <FileText className="h-5 w-5 text-[#173D32]" />
              {t?.('stockModule.reports.title') || 'Stock Inventory Reports & Exports'}
            </h2>
            <p className="text-xs text-[#4A554E]">
              {t?.('stockModule.reports.subtitle') ||
                'All PDF exports include dairy name, report heading, date range, report date, summary totals, and page numbers.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-4 py-2 text-xs font-bold text-[#102B24] hover:bg-[#F8F5EC] cursor-pointer"
            >
              <FileSpreadsheet className="h-4 w-4 text-[#173D32]" />{' '}
              {t?.('stockModule.reports.exportCsv') || 'Export CSV'}
            </button>
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
            >
              <Download className="h-4 w-4" />{' '}
              {downloadingPdf
                ? t?.('stockModule.reports.generating') || 'Generating...'
                : t?.('stockModule.reports.downloadPdf') || 'Download PDF'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.reports.fields.reportType') || 'Report Type'}
            </label>
            <select
              value={reportType}
              onChange={(e) => {
                setReportType(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
            >
              {STOCK_REPORT_TYPES.map(([val, lbl]) => (
                <option key={val} value={val}>
                  {t?.(`stockModule.reports.types.${val}`) || lbl}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.reports.fields.fromDate') || 'From Date'}
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.reports.fields.toDate') || 'To Date'}
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-gray-200 px-3 py-2"
            />
          </div>

          <div>
            <label className="font-bold text-[#102B24] block mb-1">
              {t?.('stockModule.reports.fields.category') || 'Category'}
            </label>
            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
            >
              <option value="all">{t?.('stockModule.reports.fields.allCategories') || 'All Categories'}</option>
              {uniqueCategories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          {reportType === 'item_history' ? (
            <div>
              <label className="font-bold text-[#102B24] block mb-1">
                {t?.('stockModule.reports.fields.stockItem') || 'Stock Item'}
              </label>
              <select
                value={effectiveSelectedItemId}
                onChange={(e) => {
                  setSelectedItemId(e.target.value);
                  setPage(1);
                }}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
              >
                {(items || []).map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.stock_code})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="font-bold text-[#102B24] block mb-1">
                {t?.('stockModule.reports.fields.supplierFilter') || 'Supplier Filter'}
              </label>
              <select
                value={supplierFilter}
                onChange={(e) => {
                  setSupplierFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
              >
                <option value="all">{t?.('stockModule.reports.fields.allSuppliers') || 'All Suppliers'}</option>
                {uniqueSuppliers.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Report Preview & Summary */}
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-base font-bold text-[#102B24]">
            {reportType === 'item_history'
              ? activeReport.title
              : t?.(`stockModule.reports.types.${reportType}`) || activeReport.title}
          </h3>
          <span className="text-xs font-semibold text-[#4A554E]">
            {activeReport.rows.length} {t?.('stockModule.reports.rowCountSuffix') || 'row(s)'}
          </span>
        </div>

        {activeReport.totalsSummary.length > 0 && (
          <div className="rounded-2xl bg-[#F8F5EC] px-4 py-3 text-xs text-[#102B24] space-y-1 font-semibold">
            {activeReport.totalsSummary.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                {activeReport.headers.map((h) => (
                  <th key={h} className="py-2 pr-3 whitespace-nowrap">
                    {t?.(`stockModule.reports.columnLabels.${h}`) !== `stockModule.reports.columnLabels.${h}`
                      ? t?.(`stockModule.reports.columnLabels.${h}`) || h
                      : h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {pagedRows.map((row, idx) => (
                <tr key={idx} className="hover:bg-[#F8F5EC]/50">
                  {activeReport.headers.map((h) => (
                    <td key={h} className="py-2.5 pr-3 whitespace-nowrap">{row[h]}</td>
                  ))}
                </tr>
              ))}
              {pagedRows.length === 0 && (
                <tr>
                  <td colSpan={activeReport.headers.length} className="py-8 text-center text-[#4A554E]">
                    {t?.('stockModule.reports.empty') || 'No report records match the selected filters.'}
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
