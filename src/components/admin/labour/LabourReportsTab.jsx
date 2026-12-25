import { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { formatDbError } from '../../../utils/formatters';
import { generateTableReportPdf } from '../../../utils/invoicePdf';
import { getTodayIST } from '../../../utils/istDate';
import { buildLabourReportData, exportLabourRowsToCsv } from '../../../utils/labourHelpers';

const LABOUR_REPORT_TYPES = [
  ['daily_attendance', 'Daily Attendance Report'],
  ['monthly_salary', 'Monthly Labour Salary Report'],
  ['payment_history', 'Labour-Wise Payment History'],
  ['outstanding_salary', 'Outstanding Salary Report'],
  ['advance_report', 'Advance Payment Report'],
];

export function LabourReportsTab({ labourers, attendance, adjustments, payments, settings, toast, t }) {
  const today = getTodayIST();
  const [reportType, setReportType] = useState('monthly_salary');
  const [targetDate, setTargetDate] = useState(today);
  const [periodMonth, setPeriodMonth] = useState(today.slice(0, 7));
  const [selectedLabourerId, setSelectedLabourerId] = useState('');
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const report = useMemo(
    () =>
      buildLabourReportData(reportType, {
        labourers,
        attendance,
        adjustments,
        payments,
        targetDate,
        periodMonth,
        selectedLabourerId: selectedLabourerId || null,
        t,
      }),
    [reportType, labourers, attendance, adjustments, payments, targetDate, periodMonth, selectedLabourerId, t]
  );

  const handleCsv = () => {
    if (report.rows.length === 0) {
      toast.info(t?.('labourModule.reports.noRowsToast') || 'No rows available for selected filters.');
      return;
    }
    const res = exportLabourRowsToCsv(
      `labour-${reportType}-${periodMonth}.csv`,
      report.headers,
      report.rows.map((r) => report.headers.map((h) => r[h] ?? ''))
    );
    toast.success(`${t?.('labourModule.reports.csvSuccessPrefix') || 'CSV downloaded'} (${res.filename}).`);
  };

  const handlePdf = async () => {
    if (downloadingPdf) return;
    if (report.rows.length === 0) {
      toast.info(t?.('labourModule.reports.noRowsToast') || 'No rows available for selected filters.');
      return;
    }
    setDownloadingPdf(true);
    try {
      const res = await generateTableReportPdf({
        title: report.exportTitle || report.title,
        businessName: settings?.business_name || 'Aminamma Gari Dairy',
        dateRange: reportType === 'daily_attendance' ? targetDate : periodMonth,
        totalsSummary: report.exportTotalsSummary || report.totalsSummary,
        headers: report.headers,
        rows: report.rows.map((r) => report.headers.map((h) => r[h] ?? '')),
        filename: `labour-${reportType}-${periodMonth}.pdf`,
      });
      toast.success(`${t?.('labourModule.reports.pdfSuccessPrefix') || 'PDF downloaded'} (${res?.filename || 'report.pdf'}).`);
    } catch (err) {
      toast.error(err?.message || formatDbError(err, t?.('labourModule.reports.pdfFailed') || 'Could not generate PDF.'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
            <FileText className="h-5 w-5 text-[#173D32]" />
            {t?.('labourModule.reports.title') || 'Labour Reports & Exports'}
          </h2>
          <div className="flex gap-2">
            <button type="button" onClick={handleCsv} className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 px-4 py-2 text-xs font-bold cursor-pointer">
              <FileSpreadsheet className="h-4 w-4 text-[#173D32]" /> {t?.('labourModule.actions.exportCsv') || 'Export CSV'}
            </button>
            <button type="button" disabled={downloadingPdf} onClick={handlePdf} className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white cursor-pointer">
              <Download className="h-4 w-4" /> {downloadingPdf ? (t?.('labourModule.reports.generating') || 'Generating...') : t?.('labourModule.actions.downloadPdf') || 'Download PDF'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="font-bold block mb-1">{t?.('labourModule.reports.fields.reportType') || 'Report Type'}</label>
            <select value={reportType} onChange={(e) => setReportType(e.target.value)} className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2">
              {LABOUR_REPORT_TYPES.map(([v, l]) => (
                <option key={v} value={v}>
                  {t?.(`labourModule.reports.types.${v}`) || l}
                </option>
              ))}
            </select>
          </div>
          {reportType === 'daily_attendance' ? (
            <div>
              <label className="font-bold block mb-1">{t?.('labourModule.reports.fields.attendanceDate') || 'Attendance Date'}</label>
              <input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
            </div>
          ) : (
            <div>
              <label className="font-bold block mb-1">{t?.('labourModule.reports.fields.salaryMonth') || 'Salary Month'}</label>
              <input type="month" value={periodMonth} onChange={(e) => setPeriodMonth(e.target.value)} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
            </div>
          )}
          {reportType === 'payment_history' && (
            <div>
              <label className="font-bold block mb-1">{t?.('labourModule.reports.fields.filterLabourer') || 'Filter Labourer'}</label>
              <select value={selectedLabourerId} onChange={(e) => setSelectedLabourerId(e.target.value)} className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2">
                <option value="">{t?.('labourModule.reports.fields.allLabourers') || 'All Labourers'}</option>
                {(labourers || []).map((l) => <option key={l.id} value={l.id}>{l.full_name} ({l.labour_code})</option>)}
              </select>
            </div>
          )}
        </div>
      </div>

      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 shadow-xs space-y-3 overflow-x-auto">
        <div className="rounded-2xl bg-[#F8F5EC] px-4 py-3 text-xs font-semibold text-[#102B24] space-y-0.5">
          <p className="font-display text-sm font-bold text-[#173D32] mb-1">{report.title}</p>
          {report.totalsSummary.map((line) => <p key={line}>{line}</p>)}
        </div>
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-gray-200 text-[#4A554E]">
              {report.headers.map((h) => (
                <th key={h} className="py-2 pr-3 whitespace-nowrap">
                  {t?.(`labourModule.reports.columnLabels.${h}`, h) || h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {report.rows.map((r, i) => (
              <tr key={i}>
                {report.headers.map((h) => <td key={h} className="py-2 pr-3 whitespace-nowrap">{r[h]}</td>)}
              </tr>
            ))}
            {report.rows.length === 0 && (
              <tr><td colSpan={report.headers.length} className="py-6 text-center text-[#4A554E]">{t?.('labourModule.reports.empty') || 'No rows for selected filters.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
