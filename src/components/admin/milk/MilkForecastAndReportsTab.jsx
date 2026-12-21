import { useMemo, useState } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { AlertTriangle, Cpu, Download, FileSpreadsheet, TrendingDown, TrendingUp } from 'lucide-react';
import { addDaysIST, getTodayIST } from '../../../utils/istDate';
import { exportRowsToCsv, formatDbError } from '../../../utils/formatters';
import { generateTableReportPdf } from '../../../utils/invoicePdf';
import {
  DISPLAY_LITRES,
  buildMilkInventoryReportData,
  computeMilkProductionForecast,
} from '../../../utils/milkInventoryHelpers';

const REPORT_TYPES = [
  ['daily_collection', 'Daily Milk Collection'],
  ['morning_collection', 'Morning Collection'],
  ['evening_collection', 'Evening Collection'],
  ['weekly_production', 'Weekly Production'],
  ['monthly_production', 'Monthly Production'],
  ['batch_production', 'Batch-Wise Production'],
  ['buffalo_production', 'Buffalo-Wise Production'],
  ['milk_distribution', 'Milk Distribution'],
  ['remaining_milk', 'Remaining Milk'],
  ['vaccination_due', 'Vaccination Due List'],
];

export function MilkForecastAndReportsTab({
  buffaloes,
  batches,
  collections,
  distributions,
  vaccinations,
  settings,
  toast,
}) {
  const todayStr = getTodayIST();
  const [startDate, setStartDate] = useState(addDaysIST(todayStr, -29));
  const [endDate, setEndDate] = useState(todayStr);
  const [reportType, setReportType] = useState('daily_collection');

  const forecast = useMemo(
    () => computeMilkProductionForecast(collections, buffaloes, batches, todayStr, 7),
    [collections, buffaloes, batches, todayStr]
  );

  // Combine actual 7-day history + statistical next-7-day predictions clearly separated by key
  const forecastChartData = useMemo(() => {
    const actualPoints = forecast.actualSevenDayHistory.map((d) => ({
      date: d.date,
      actualLitres: DISPLAY_LITRES(d.actualLitres),
      predictedLitres: null,
    }));
    const predPoints = forecast.predictedDailySeries.map((p) => ({
      date: p.date,
      actualLitres: null,
      predictedLitres: DISPLAY_LITRES(p.predictedLitres),
    }));
    return [...actualPoints, ...predPoints];
  }, [forecast]);

  const activeReport = useMemo(
    () =>
      buildMilkInventoryReportData(reportType, {
        collections,
        distributions,
        buffaloes,
        batches,
        vaccinations,
        todayStr,
        startDate,
        endDate,
      }),
    [reportType, collections, distributions, buffaloes, batches, vaccinations, todayStr, startDate, endDate]
  );

  const handleExportCsv = () => {
    if (activeReport.rows.length === 0) {
      toast.info('No rows available in this report range to export.');
      return;
    }
    exportRowsToCsv(`${reportType}-${startDate}-to-${endDate}.csv`, activeReport.rows);
    toast.success('CSV exported.');
  };

  const handleDownloadPdf = async () => {
    if (activeReport.rows.length === 0) {
      toast.info('No rows available in this report range to export.');
      return;
    }
    try {
      await generateTableReportPdf({
        title: activeReport.title,
        subtitle: `Period: ${startDate} to ${endDate}`,
        headers: activeReport.headers,
        rows: activeReport.rows.map((row) => activeReport.headers.map((h) => row[h] ?? '')),
        filename: `${reportType}-${startDate}-to-${endDate}.pdf`,
        settings,
      });
    } catch (err) {
      toast.error(formatDbError(err, 'Could not build PDF report.'));
    }
  };

  return (
    <div className="space-y-8">
      {/* Statistical Production Analytics & Prediction */}
      <div className="rounded-3xl bg-white border border-[#173D32]/12 p-5 sm:p-6 space-y-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#B8754B]">
              Statistical Analytics (Non-ML Baseline)
            </span>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#102B24] mt-0.5 flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-[#173D32]" />
              Milk Production Analytics &amp; Prediction
            </h2>
            <p className="text-xs text-[#4A554E] mt-1">
              Calculated strictly from saved historical records ({forecast.historicalPeriod.startDate} to{' '}
              {forecast.historicalPeriod.endDate}, {forecast.historicalPeriod.recordedDaysCount} recorded day(s)). Missing days are excluded rather than treated as zero. Estimates are statistical projections, not guarantees.
            </p>
          </div>

          <div className="rounded-xl border border-[#173D32]/15 bg-[#F8F5EC] px-3 py-2 text-[11px] text-[#4A554E] flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[#173D32] shrink-0" />
            <span>Statistical model active; structured adapter ready for future Python forecasting API.</span>
          </div>
        </div>

        {forecast.insufficientData ? (
          <div className="rounded-2xl border border-[#B8754B]/45 bg-[#F5E7DC]/75 p-4 flex items-start gap-2.5 text-xs sm:text-sm text-[#102B24]">
            <AlertTriangle className="h-4 w-4 text-[#8F5430] shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Insufficient Historical Data for Forecasting</p>
              <p className="text-xs text-[#292D29] mt-0.5">
                At least 3 days of actual milk collection records within the last 30 days are required before displaying expected 7-day projections ({forecast.historicalPeriod.recordedDaysCount} recorded day(s) available).
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl bg-[#F8F5EC] p-4">
                <p className="text-xs font-semibold text-[#4A554E]">Avg / Buffalo (Recent 7 Recorded Days)</p>
                <p className="font-display text-xl font-bold text-[#102B24] mt-1">
                  {DISPLAY_LITRES(forecast.avgDailyPerBuffalo)} L / day
                </p>
              </div>
              <div className="rounded-2xl bg-[#F8F5EC] p-4">
                <p className="text-xs font-semibold text-[#4A554E]">Actual 7-Day Daily Avg</p>
                <p className="font-display text-xl font-bold text-[#173D32] mt-1">
                  {DISPLAY_LITRES(forecast.recent7AvgDailyLitres)} L / day
                </p>
              </div>
              <div className="rounded-2xl bg-[#102B24] text-white p-4">
                <p className="text-xs font-semibold text-[#DCE7D9]">Expected Next 7 Days (Estimate)</p>
                <p className="font-display text-xl font-bold text-[#E8B890] mt-1">
                  {DISPLAY_LITRES(forecast.expectedNext7DaysTotal)} L total
                </p>
              </div>
              <div className="rounded-2xl bg-white border border-[#173D32]/15 p-4">
                <p className="text-xs font-semibold text-[#4A554E]">Declining Yield Alerts</p>
                <p className="font-display text-xl font-bold text-red-700 mt-1">
                  {forecast.decliningBuffaloes.length} buffalo(es)
                </p>
              </div>
            </div>

            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={forecastChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="actualLitres" name="Actual Collected (L)" stroke="#173D32" strokeWidth={2.5} />
                  <Line
                    type="monotone"
                    dataKey="predictedLitres"
                    name="Statistical Estimate (L)"
                    stroke="#B8754B"
                    strokeWidth={2.5}
                    strokeDasharray="6 4"
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </>
        )}

        {forecast.decliningBuffaloes.length > 0 && (
          <div className="rounded-2xl border border-red-200 bg-red-50/70 p-4 space-y-2">
            <h3 className="font-display text-sm font-bold text-red-900 flex items-center gap-1.5">
              <TrendingDown className="h-4 w-4 text-red-700" /> Buffaloes Showing Declining Production (Last 7d vs Prior 7d)
            </h3>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {forecast.decliningBuffaloes.map((b) => (
                <div key={b.buffaloId} className="rounded-xl bg-white p-2.5 text-xs border border-red-200">
                  <p className="font-bold text-[#102B24]">
                    {b.buffalo_number} {b.buffalo_name ? `- ${b.buffalo_name}` : ''}
                  </p>
                  <p className="text-red-700 font-semibold">
                    {DISPLAY_LITRES(b.priorDailyAvg)} L → {DISPLAY_LITRES(b.recentDailyAvg)} L ({b.deltaPct}%)
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Reports & Exports */}
      <div className="rounded-3xl bg-white border border-[#173D32]/12 p-5 sm:p-6 space-y-5 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-[#102B24]">
              Milk Inventory Reports &amp; Exports
            </h2>
            <p className="text-xs text-[#4A554E]">
              Includes archived buffaloes &amp; historical batches for full historical accuracy.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-xl border border-[#173D32]/20 px-3 py-2 text-xs font-semibold"
            />
            <span className="text-xs text-[#4A554E]">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="rounded-xl border border-[#173D32]/20 px-3 py-2 text-xs font-semibold"
            />
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#B8754B] px-4 py-2 text-xs font-bold text-white cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Export CSV
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" /> Download PDF
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {REPORT_TYPES.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setReportType(key)}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold transition cursor-pointer ${
                reportType === key
                  ? 'bg-[#173D32] text-white'
                  : 'bg-[#F8F5EC] text-[#102B24] border border-[#173D32]/15 hover:bg-[#DCE7D9]/50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto border border-[#173D32]/10 rounded-2xl">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-[#F8F5EC] text-[#102B24] text-xs">
              <tr>
                {activeReport.headers.map((h) => (
                  <th key={h} className="px-4 py-3 font-bold whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {activeReport.rows.slice(0, 50).map((row, idx) => (
                <tr key={idx}>
                  {activeReport.headers.map((h) => (
                    <td key={h} className="px-4 py-2.5 text-[#292D29]">
                      {row[h] ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
              {activeReport.rows.length === 0 && (
                <tr>
                  <td
                    colSpan={Math.max(1, activeReport.headers.length)}
                    className="px-4 py-8 text-center text-xs text-[#4A554E]"
                  >
                    No records match this report filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
