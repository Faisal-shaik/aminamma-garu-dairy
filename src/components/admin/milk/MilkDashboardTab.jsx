import { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Droplets,
  Gauge,
  Milk,
  Moon,
  Sun,
  TrendingUp,
} from 'lucide-react';
import { getTodayIST } from '../../../utils/istDate';
import {
  DISPLAY_LITRES,
  computeMilkCollectionSummary,
  resolveDatePresetRange,
} from '../../../utils/milkInventoryHelpers';

export function MilkDashboardTab({
  buffaloes,
  batches,
  collections,
  onQuickRecordMissing,
  onOpenBuffaloProfile,
}) {
  const todayStr = getTodayIST();
  const [preset, setPreset] = useState('today');
  const [customStart, setCustomStart] = useState(todayStr);
  const [customEnd, setCustomEnd] = useState(todayStr);
  const [shiftFilter, setShiftFilter] = useState('all');
  const [buffaloFilter, setBuffaloFilter] = useState('all');
  const [batchFilter, setBatchFilter] = useState('all');

  const range = useMemo(
    () => resolveDatePresetRange(preset, customStart, customEnd),
    [preset, customStart, customEnd]
  );

  const summary = useMemo(
    () =>
      computeMilkCollectionSummary(collections, buffaloes, batches, {
        startDate: range.startDate,
        endDate: range.endDate,
        shift: shiftFilter,
        buffaloId: buffaloFilter,
        batchId: batchFilter,
        todayStr,
      }),
    [collections, buffaloes, batches, range, shiftFilter, buffaloFilter, batchFilter, todayStr]
  );

  const kpiCards = [
    {
      label: 'Active Buffaloes',
      value: summary.totalActiveBuffaloes,
      icon: Milk,
      tone: 'text-[#173D32] bg-[#DCE7D9]',
    },
    {
      label: 'Morning Collection',
      value: `${DISPLAY_LITRES(summary.morningLitres)} L`,
      icon: Sun,
      tone: 'text-[#8F5430] bg-[#B8754B]/15',
    },
    {
      label: 'Evening Collection',
      value: `${DISPLAY_LITRES(summary.eveningLitres)} L`,
      icon: Moon,
      tone: 'text-[#102B24] bg-[#DCE7D9]/80',
    },
    {
      label: 'Total Milk Collected',
      value: `${DISPLAY_LITRES(summary.totalLitres)} L`,
      icon: Droplets,
      tone: 'text-white bg-[#173D32]',
    },
    {
      label: 'Avg / Recorded Buffalo',
      value:
        summary.recordedBuffaloCount > 0
          ? `${DISPLAY_LITRES(summary.averagePerBuffalo)} L`
          : 'No data',
      icon: Gauge,
      tone: 'text-[#173D32] bg-[#F8F5EC] border border-[#173D32]/15',
    },
    {
      label: 'Highest Producer',
      value: summary.highestBuffalo
        ? `${summary.highestBuffalo.buffalo_number} (${DISPLAY_LITRES(summary.highestBuffalo.totalLitres)} L)`
        : 'No data',
      icon: ArrowUpRight,
      tone: 'text-emerald-800 bg-emerald-50',
    },
    {
      label: 'Lowest Producer',
      value: summary.lowestBuffalo
        ? `${summary.lowestBuffalo.buffalo_number} (${DISPLAY_LITRES(summary.lowestBuffalo.totalLitres)} L)`
        : 'No data',
      icon: ArrowDownRight,
      tone: 'text-amber-800 bg-amber-50',
    },
    {
      label: `Missing Shifts (${summary.targetMissingDate})`,
      value: summary.missingShiftBuffaloes.length,
      icon: AlertTriangle,
      tone:
        summary.missingShiftBuffaloes.length > 0
          ? 'text-red-700 bg-red-50'
          : 'text-emerald-700 bg-emerald-50',
    },
  ];

  const morningVsEveningData = [
    { shift: 'Morning', litres: DISPLAY_LITRES(summary.morningLitres) },
    { shift: 'Evening', litres: DISPLAY_LITRES(summary.eveningLitres) },
  ];

  return (
    <div className="space-y-6">
      {/* Filters Bar */}
      <div className="rounded-3xl bg-white border border-[#173D32]/12 p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap gap-2">
          {[
            ['today', 'Today'],
            ['yesterday', 'Yesterday'],
            ['week', 'This Week'],
            ['month', 'This Month'],
            ['custom', 'Custom Range'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setPreset(key)}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold transition cursor-pointer ${
                preset === key
                  ? 'bg-[#173D32] text-white'
                  : 'bg-[#F8F5EC] text-[#102B24] border border-[#173D32]/15 hover:bg-[#DCE7D9]/60'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {preset === 'custom' && (
            <>
              <div>
                <label className="block text-[11px] font-bold text-[#4A554E] mb-1">From Date</label>
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="w-full rounded-xl border border-[#173D32]/20 bg-white px-3 py-2 text-base sm:text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#4A554E] mb-1">To Date</label>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="w-full rounded-xl border border-[#173D32]/20 bg-white px-3 py-2 text-base sm:text-sm"
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-[11px] font-bold text-[#4A554E] mb-1">Shift</label>
            <select
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value)}
              className="w-full rounded-xl border border-[#173D32]/20 bg-white px-3 py-2 text-base sm:text-sm"
            >
              <option value="all">All Shifts (Morning + Evening)</option>
              <option value="morning">Morning Shift Only</option>
              <option value="evening">Evening Shift Only</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-[#4A554E] mb-1">Batch</label>
            <select
              value={batchFilter}
              onChange={(e) => setBatchFilter(e.target.value)}
              className="w-full rounded-xl border border-[#173D32]/20 bg-white px-3 py-2 text-base sm:text-sm"
            >
              <option value="all">All Batches</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} {b.is_active === false ? '(Archived)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-[#4A554E] mb-1">Buffalo</label>
            <select
              value={buffaloFilter}
              onChange={(e) => setBuffaloFilter(e.target.value)}
              className="w-full rounded-xl border border-[#173D32]/20 bg-white px-3 py-2 text-base sm:text-sm"
            >
              <option value="all">All Buffaloes</option>
              {buffaloes.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.buffalo_number} {b.buffalo_name ? `- ${b.buffalo_name}` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 8 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-3xl bg-white border border-[#173D32]/12 p-4 flex items-start justify-between gap-3 shadow-xs min-w-0"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#4A554E] truncate">{card.label}</p>
                <p className="font-display text-lg sm:text-xl font-bold text-[#102B24] mt-1 break-words">
                  {card.value}
                </p>
              </div>
              <div className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${card.tone}`}>
                <Icon className="h-5 w-5" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Missing Shift Checklist */}
      {summary.missingShiftBuffaloes.length > 0 && (
        <div className="rounded-3xl border border-[#B8754B]/40 bg-[#F5E7DC]/70 p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base sm:text-lg font-bold text-[#102B24] flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[#8F5430]" />
                Buffaloes Missing Milk Entries ({summary.targetMissingDate})
              </h3>
              <p className="text-xs text-[#292D29]">
                Missing entries are flagged separately and never treated as zero yield.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {summary.missingShiftBuffaloes.map((item) => (
              <div
                key={item.buffaloId}
                className="flex flex-wrap items-center gap-2 rounded-xl bg-white border border-[#B8754B]/30 px-3 py-2 text-xs"
              >
                <button
                  type="button"
                  onClick={() => onOpenBuffaloProfile?.(item.buffaloId)}
                  className="font-bold text-[#102B24] hover:underline cursor-pointer"
                >
                  {item.buffalo_number}
                </button>
                {item.missingMorning && (
                  <button
                    type="button"
                    onClick={() =>
                      onQuickRecordMissing?.({
                        buffaloId: item.buffaloId,
                        date: summary.targetMissingDate,
                        shift: 'morning',
                      })
                    }
                    className="rounded-lg bg-[#B8754B] px-2 py-1 text-[11px] font-bold text-white hover:bg-[#9E603A] cursor-pointer"
                  >
                    + Morning
                  </button>
                )}
                {item.missingEvening && (
                  <button
                    type="button"
                    onClick={() =>
                      onQuickRecordMissing?.({
                        buffaloId: item.buffaloId,
                        date: summary.targetMissingDate,
                        shift: 'evening',
                      })
                    }
                    className="rounded-lg bg-[#173D32] px-2 py-1 text-[11px] font-bold text-white hover:bg-[#102B24] cursor-pointer"
                  >
                    + Evening
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6 Analytical Charts */}
      <div className="grid lg:grid-cols-2 gap-6">
        <ChartCard title="1. Morning vs Evening Production (Litres)">
          <BarChart data={morningVsEveningData}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
            <XAxis dataKey="shift" tick={{ fontSize: 12 }} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Bar dataKey="litres" name="Litres" fill="#173D32" radius={[8, 8, 0, 0]} />
          </BarChart>
        </ChartCard>

        <ChartCard title="2. Daily Milk Production Trend (Litres)">
          <LineChart data={summary.dailySeries}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
            <XAxis dataKey="date" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Legend />
            <Line type="monotone" dataKey="morning" name="Morning (L)" stroke="#B8754B" strokeWidth={2} />
            <Line type="monotone" dataKey="evening" name="Evening (L)" stroke="#102B24" strokeWidth={2} />
            <Line type="monotone" dataKey="total" name="Total (L)" stroke="#173D32" strokeWidth={2.5} />
          </LineChart>
        </ChartCard>

        <ChartCard title="3. Weekly Milk Production (Litres)">
          <BarChart data={summary.weeklySeries}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
            <XAxis dataKey="weekStart" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Legend />
            <Bar dataKey="morning" name="Morning (L)" fill="#B8754B" radius={[6, 6, 0, 0]} />
            <Bar dataKey="evening" name="Evening (L)" fill="#173D32" radius={[6, 6, 0, 0]} />
          </BarChart>
        </ChartCard>

        <ChartCard title="4. Monthly Milk Production (Litres)">
          <BarChart data={summary.monthlySeries}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
            <XAxis dataKey="month" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Legend />
            <Bar dataKey="total" name="Monthly Total (L)" fill="#173D32" radius={[6, 6, 0, 0]} />
          </BarChart>
        </ChartCard>

        <ChartCard title="5. Batch-Wise Milk Production (Litres)">
          <BarChart data={summary.batchBreakdown}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
            <XAxis dataKey="batchName" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Legend />
            <Bar dataKey="morningLitres" name="Morning (L)" fill="#B8754B" radius={[6, 6, 0, 0]} />
            <Bar dataKey="eveningLitres" name="Evening (L)" fill="#173D32" radius={[6, 6, 0, 0]} />
          </BarChart>
        </ChartCard>

        <ChartCard title="6. Buffalo-Wise Production Comparison (Litres)">
          <BarChart data={summary.buffaloBreakdown.slice(0, 20)}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
            <XAxis dataKey="buffalo_number" tick={{ fontSize: 10 }} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Legend />
            <Bar dataKey="morningLitres" name="Morning (L)" fill="#B8754B" radius={[4, 4, 0, 0]} />
            <Bar dataKey="eveningLitres" name="Evening (L)" fill="#173D32" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartCard>
      </div>
    </div>
  );
}

function ChartCard({ title, children }) {
  return (
    <div className="rounded-3xl bg-white border border-[#173D32]/12 p-4 sm:p-5 space-y-3 shadow-xs min-w-0">
      <h3 className="font-display text-base sm:text-lg font-bold text-[#102B24] flex items-center gap-2">
        <TrendingUp className="h-4 w-4 text-[#B8754B] shrink-0" />
        {title}
      </h3>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </div>
    </div>
  );
}
