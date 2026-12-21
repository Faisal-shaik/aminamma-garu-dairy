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
import {
  Activity,
  ArrowLeft,
  Download,
  PlusCircle,
  ShieldAlert,
  ShieldCheck,
  Syringe,
} from 'lucide-react';
import { addDaysIST, getTodayIST } from '../../../utils/istDate';
import { formatDate, formatDbError } from '../../../utils/formatters';
import { generateTableReportPdf } from '../../../utils/invoicePdf';
import {
  DISPLAY_LITRES,
  computeBuffaloProfileStats,
  computeVaccinationStatus,
} from '../../../utils/milkInventoryHelpers';
import {
  saveBuffaloHealthRecord,
  saveBuffaloVaccination,
} from '../../../services/milkInventoryService';

const VACC_BADGE_MAP = {
  vaccinated: { label: 'Vaccinated', cls: 'bg-emerald-100 text-emerald-800', icon: ShieldCheck },
  due_soon: { label: 'Due Soon', cls: 'bg-amber-100 text-amber-800', icon: ShieldAlert },
  overdue: { label: 'Overdue', cls: 'bg-red-100 text-red-800', icon: ShieldAlert },
  not_vaccinated: { label: 'Not Vaccinated', cls: 'bg-gray-100 text-gray-700', icon: ShieldAlert },
};

export function BuffaloProfilePanel({
  buffalo,
  currentBatch,
  healthRecords,
  vaccinations,
  collections,
  profileId,
  settings,
  toast,
  onBack,
  onRefresh,
}) {
  const todayStr = getTodayIST();
  const [startDate, setStartDate] = useState(addDaysIST(todayStr, -29));
  const [endDate, setEndDate] = useState(todayStr);
  const [saving, setSaving] = useState(false);

  // Add Vaccination Form
  const [vaccForm, setVaccForm] = useState({
    vaccine_name: '',
    vaccination_date: todayStr,
    vaccination_time: '',
    next_due_date: '',
    veterinarian_name: '',
    veterinarian_contact: '',
    notes: '',
  });

  // Add Health/Treatment Form
  const [healthForm, setHealthForm] = useState({
    record_date: todayStr,
    record_type: 'checkup',
    title: '',
    symptoms: '',
    treatment_given: '',
    veterinarian_name: '',
    notes: '',
  });

  const buffaloVaccinations = useMemo(
    () => vaccinations.filter((v) => v.buffalo_id === buffalo.id),
    [vaccinations, buffalo.id]
  );

  const buffaloHealth = useMemo(
    () => healthRecords.filter((h) => h.buffalo_id === buffalo.id),
    [healthRecords, buffalo.id]
  );

  const vaccEval = useMemo(
    () => computeVaccinationStatus(buffaloVaccinations, todayStr),
    [buffaloVaccinations, todayStr]
  );

  const stats = useMemo(
    () => computeBuffaloProfileStats(buffalo.id, collections, todayStr, startDate, endDate),
    [buffalo.id, collections, todayStr, startDate, endDate]
  );

  const badge = VACC_BADGE_MAP[vaccEval.status] || VACC_BADGE_MAP.not_vaccinated;
  const BadgeIcon = badge.icon;

  const handleAddVaccination = async (e) => {
    e.preventDefault();
    if (saving || !vaccForm.vaccine_name.trim()) return;
    if (vaccForm.next_due_date && vaccForm.next_due_date < vaccForm.vaccination_date) {
      toast.error('Next vaccination due date cannot be before vaccination date.');
      return;
    }
    setSaving(true);
    try {
      await saveBuffaloVaccination({ ...vaccForm, buffalo_id: buffalo.id }, profileId);
      toast.success('Vaccination record added.');
      setVaccForm({
        vaccine_name: '',
        vaccination_date: todayStr,
        vaccination_time: '',
        next_due_date: '',
        veterinarian_name: '',
        veterinarian_contact: '',
        notes: '',
      });
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save vaccination record.'));
    } finally {
      setSaving(false);
    }
  };

  const handleAddHealth = async (e) => {
    e.preventDefault();
    if (saving || !healthForm.title.trim()) return;
    setSaving(true);
    try {
      await saveBuffaloHealthRecord({ ...healthForm, buffalo_id: buffalo.id }, profileId);
      toast.success('Health / treatment record saved.');
      setHealthForm({
        record_date: todayStr,
        record_type: 'checkup',
        title: '',
        symptoms: '',
        treatment_given: '',
        veterinarian_name: '',
        notes: '',
      });
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save health record.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadProfileReport = async () => {
    try {
      await generateTableReportPdf({
        title: `Buffalo Profile & Production Report — ${buffalo.buffalo_number}`,
        subtitle: `Period: ${startDate} to ${endDate} | Batch: ${currentBatch?.name || 'Unassigned'} | Status: ${badge.label}`,
        headers: ['Date', 'Morning (L)', 'Evening (L)', 'Daily Total (L)'],
        rows: stats.dailySeries.map((d) => [
          formatDate(d.date),
          d.morning !== null ? DISPLAY_LITRES(d.morning) : 'Missing',
          d.evening !== null ? DISPLAY_LITRES(d.evening) : 'Missing',
          DISPLAY_LITRES(d.total),
        ]),
        filename: `buffalo-${buffalo.buffalo_number.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-report.pdf`,
        settings,
      });
    } catch (err) {
      toast.error(formatDbError(err, 'Could not generate PDF report.'));
    }
  };

  const renderDelta = (cmp) => {
    if (!cmp || cmp.delta === null) return <span className="text-xs text-[#4A554E]">Insufficient baseline</span>;
    const sign = cmp.delta > 0 ? '+' : '';
    const pct = cmp.deltaPct !== null ? ` (${sign}${cmp.deltaPct}%)` : '';
    return (
      <span className={`text-xs font-bold ${cmp.delta >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
        {sign}
        {DISPLAY_LITRES(cmp.delta)} L{pct}
      </span>
    );
  };

  const fieldCls =
    'w-full min-w-0 rounded-xl border border-[#173D32]/20 bg-white px-3 py-2 text-base sm:text-sm focus:border-[#173D32] focus:outline-none';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#102B24] hover:bg-[#F8F5EC] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Buffalo List
        </button>

        <button
          type="button"
          onClick={handleDownloadProfileReport}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white hover:bg-[#102B24] cursor-pointer"
        >
          <Download className="h-4 w-4" /> Download Buffalo Report (PDF)
        </button>
      </div>

      {/* Header Card */}
      <div className="rounded-3xl bg-white border border-[#173D32]/12 p-5 sm:p-6 flex flex-col md:flex-row gap-5 justify-between shadow-xs">
        <div className="flex items-start gap-4 min-w-0">
          {buffalo.photo_url ? (
            <img
              src={buffalo.photo_url}
              alt={buffalo.buffalo_number}
              className="h-20 w-20 rounded-2xl object-cover border border-[#173D32]/15 shrink-0"
            />
          ) : (
            <div className="h-20 w-20 rounded-2xl bg-[#DCE7D9] text-[#102B24] flex items-center justify-center font-display text-xl font-bold shrink-0">
              {buffalo.buffalo_number.slice(0, 6)}
            </div>
          )}
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-bold text-[#102B24]">
                {buffalo.buffalo_number}
                {buffalo.buffalo_name ? ` — ${buffalo.buffalo_name}` : ''}
              </h2>
              <span className={`inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-xs font-bold ${badge.cls}`}>
                <BadgeIcon className="h-3.5 w-3.5" /> {badge.label}
              </span>
              {buffalo.is_active === false && (
                <span className="rounded-full bg-gray-200 px-2.5 py-0.5 text-xs font-bold text-gray-700">
                  Archived
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-[#4A554E]">
              Breed: <strong>{buffalo.breed}</strong> • Current Batch:{' '}
              <strong>{currentBatch?.name || 'Unassigned'}</strong> • Health:{' '}
              <strong className="capitalize">{String(buffalo.health_status).replace('_', ' ')}</strong>
            </p>
            <p className="text-xs text-[#4A554E]">
              {buffalo.date_of_birth ? `DOB: ${formatDate(buffalo.date_of_birth)} • ` : ''}
              {buffalo.approx_age_months ? `Approx Age: ${buffalo.approx_age_months} months • ` : ''}
              {buffalo.date_acquired ? `Acquired: ${formatDate(buffalo.date_acquired)}` : ''}
              {vaccEval.nextDueDate ? ` • Next Vaccine Due: ${formatDate(vaccEval.nextDueDate)}` : ''}
            </p>
            {buffalo.general_notes && (
              <p className="text-xs text-[#292D29] bg-[#F8F5EC] rounded-xl px-3 py-2 mt-1">
                {buffalo.general_notes}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Date Range + Stats Cards */}
      <div className="rounded-3xl bg-white border border-[#173D32]/12 p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-lg font-bold text-[#102B24]">Production Summary &amp; Comparisons</h3>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-xl border border-[#173D32]/20 px-3 py-1.5 text-xs font-semibold"
            />
            <span className="text-xs text-[#4A554E]">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="rounded-xl border border-[#173D32]/20 px-3 py-1.5 text-xs font-semibold"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <StatTile label="Morning Total" value={`${DISPLAY_LITRES(stats.morningTotal)} L`} />
          <StatTile label="Evening Total" value={`${DISPLAY_LITRES(stats.eveningTotal)} L`} />
          <StatTile label="Range Total" value={`${DISPLAY_LITRES(stats.rangeTotal)} L`} />
          <StatTile
            label="Weekly Avg / Day"
            value={stats.weeklyAvgPerRecordedDay !== null ? `${DISPLAY_LITRES(stats.weeklyAvgPerRecordedDay)} L` : 'No data'}
          />
          <StatTile
            label="Monthly Avg / Day"
            value={stats.monthlyAvgPerRecordedDay !== null ? `${DISPLAY_LITRES(stats.monthlyAvgPerRecordedDay)} L` : 'No data'}
          />
          <StatTile
            label="Best / Lowest Day"
            value={
              stats.highestDay
                ? `${DISPLAY_LITRES(stats.highestDay.total)} / ${DISPLAY_LITRES(stats.lowestDay.total)} L`
                : 'No data'
            }
          />
        </div>

        <div className="grid sm:grid-cols-3 gap-3 pt-1">
          <div className="rounded-2xl bg-[#F8F5EC] p-3">
            <p className="text-[11px] font-bold text-[#4A554E]">vs Previous Day</p>
            <div className="mt-1">{renderDelta(stats.dayComparison)}</div>
          </div>
          <div className="rounded-2xl bg-[#F8F5EC] p-3">
            <p className="text-[11px] font-bold text-[#4A554E]">7-Day Avg vs Previous 7 Days</p>
            <div className="mt-1">{renderDelta(stats.weekComparison)}</div>
          </div>
          <div className="rounded-2xl bg-[#F8F5EC] p-3">
            <p className="text-[11px] font-bold text-[#4A554E]">30-Day Avg vs Previous 30 Days</p>
            <div className="mt-1">{renderDelta(stats.monthComparison)}</div>
          </div>
        </div>

        <div className="h-64 pt-2">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={stats.dailySeries}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="date" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip />
              <Legend />
              <Line type="monotone" dataKey="morning" name="Morning (L)" stroke="#B8754B" strokeWidth={2} connectNulls={false} />
              <Line type="monotone" dataKey="evening" name="Evening (L)" stroke="#102B24" strokeWidth={2} connectNulls={false} />
              <Line type="monotone" dataKey="total" name="Daily Total (L)" stroke="#173D32" strokeWidth={2.5} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Vaccination & Health Management Side by Side */}
      <div className="grid lg:grid-cols-2 gap-6">
        {/* Vaccinations */}
        <div className="rounded-3xl bg-white border border-[#173D32]/12 p-5 space-y-4 shadow-xs">
          <h3 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
            <Syringe className="h-4 w-4 text-[#B8754B]" /> Vaccination History &amp; Reminders
          </h3>

          <form onSubmit={handleAddVaccination} className="space-y-3 bg-[#F8F5EC] rounded-2xl p-3.5">
            <p className="text-xs font-bold text-[#102B24]">Add Vaccination Record</p>
            <div className="grid sm:grid-cols-2 gap-2.5">
              <input
                placeholder="Vaccine Name * (e.g. FMD / HS)"
                value={vaccForm.vaccine_name}
                onChange={(e) => setVaccForm({ ...vaccForm, vaccine_name: e.target.value })}
                className={fieldCls}
                required
              />
              <input
                type="date"
                value={vaccForm.vaccination_date}
                onChange={(e) => setVaccForm({ ...vaccForm, vaccination_date: e.target.value })}
                className={fieldCls}
                required
              />
              <input
                type="time"
                value={vaccForm.vaccination_time}
                onChange={(e) => setVaccForm({ ...vaccForm, vaccination_time: e.target.value })}
                className={fieldCls}
                placeholder="Time (optional)"
              />
              <div>
                <input
                  type="date"
                  value={vaccForm.next_due_date}
                  onChange={(e) => setVaccForm({ ...vaccForm, next_due_date: e.target.value })}
                  className={fieldCls}
                  title="Next due date"
                />
              </div>
              <input
                placeholder="Vet Doctor Name (optional)"
                value={vaccForm.veterinarian_name}
                onChange={(e) => setVaccForm({ ...vaccForm, veterinarian_name: e.target.value })}
                className={fieldCls}
              />
              <input
                placeholder="Health / Vaccine Notes"
                value={vaccForm.notes}
                onChange={(e) => setVaccForm({ ...vaccForm, notes: e.target.value })}
                className={fieldCls}
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white cursor-pointer"
            >
              <PlusCircle className="h-3.5 w-3.5" /> Add Vaccination
            </button>
          </form>

          <div className="space-y-2 max-h-60 overflow-y-auto">
            {buffaloVaccinations.length === 0 ? (
              <p className="text-xs text-[#4A554E]">
                No vaccination records saved yet. Buffalo stays marked <strong>Not Vaccinated</strong> until an actual vaccination record is logged.
              </p>
            ) : (
              buffaloVaccinations.map((v) => (
                <div key={v.id} className="rounded-2xl border border-[#173D32]/12 p-3 text-xs space-y-1">
                  <div className="flex justify-between font-bold text-[#102B24]">
                    <span>{v.vaccine_name}</span>
                    <span>{formatDate(v.vaccination_date)}</span>
                  </div>
                  {v.next_due_date && (
                    <p className="text-[#8F5430] font-semibold">Next Due: {formatDate(v.next_due_date)}</p>
                  )}
                  {v.veterinarian_name && <p className="text-[#4A554E]">Vet: {v.veterinarian_name}</p>}
                  {v.notes && <p className="text-[#4A554E]">{v.notes}</p>}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Health & Treatment */}
        <div className="rounded-3xl bg-white border border-[#173D32]/12 p-5 space-y-4 shadow-xs">
          <h3 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#173D32]" /> Medical &amp; Treatment History
          </h3>

          <form onSubmit={handleAddHealth} className="space-y-3 bg-[#F8F5EC] rounded-2xl p-3.5">
            <p className="text-xs font-bold text-[#102B24]">Add Health / Treatment Note</p>
            <div className="grid sm:grid-cols-2 gap-2.5">
              <input
                placeholder="Title * (e.g. Fever checkup)"
                value={healthForm.title}
                onChange={(e) => setHealthForm({ ...healthForm, title: e.target.value })}
                className={fieldCls}
                required
              />
              <select
                value={healthForm.record_type}
                onChange={(e) => setHealthForm({ ...healthForm, record_type: e.target.value })}
                className={fieldCls}
              >
                <option value="checkup">Routine Checkup</option>
                <option value="treatment">Treatment</option>
                <option value="illness">Illness</option>
                <option value="recovery">Recovery</option>
                <option value="note">General Health Note</option>
              </select>
              <input
                type="date"
                value={healthForm.record_date}
                onChange={(e) => setHealthForm({ ...healthForm, record_date: e.target.value })}
                className={fieldCls}
              />
              <input
                placeholder="Vet Doctor Name (optional)"
                value={healthForm.veterinarian_name}
                onChange={(e) => setHealthForm({ ...healthForm, veterinarian_name: e.target.value })}
                className={fieldCls}
              />
              <input
                placeholder="Symptoms"
                value={healthForm.symptoms}
                onChange={(e) => setHealthForm({ ...healthForm, symptoms: e.target.value })}
                className={fieldCls}
              />
              <input
                placeholder="Treatment Given"
                value={healthForm.treatment_given}
                onChange={(e) => setHealthForm({ ...healthForm, treatment_given: e.target.value })}
                className={fieldCls}
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white cursor-pointer"
            >
              <PlusCircle className="h-3.5 w-3.5" /> Add Health Record
            </button>
          </form>

          <div className="space-y-2 max-h-60 overflow-y-auto">
            {buffaloHealth.length === 0 ? (
              <p className="text-xs text-[#4A554E]">No health or treatment records yet.</p>
            ) : (
              buffaloHealth.map((h) => (
                <div key={h.id} className="rounded-2xl border border-[#173D32]/12 p-3 text-xs space-y-1">
                  <div className="flex justify-between font-bold text-[#102B24]">
                    <span>
                      {h.title} <span className="capitalize text-[#B8754B]">({h.record_type})</span>
                    </span>
                    <span>{formatDate(h.record_date)}</span>
                  </div>
                  {h.symptoms && <p className="text-[#4A554E]">Symptoms: {h.symptoms}</p>}
                  {h.treatment_given && <p className="text-[#173D32]">Treatment: {h.treatment_given}</p>}
                  {h.veterinarian_name && <p className="text-[#4A554E]">Vet: {h.veterinarian_name}</p>}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Daily Yield Table */}
      <div className="rounded-3xl bg-white border border-[#173D32]/12 overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-gray-100">
          <h3 className="font-display text-base font-bold text-[#102B24]">
            Morning &amp; Evening Production History ({stats.dailySeries.length} recorded days)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-[#F8F5EC] text-[#102B24] text-xs">
              <tr>
                <th className="px-4 py-3 font-bold">Date</th>
                <th className="px-4 py-3 font-bold">Morning</th>
                <th className="px-4 py-3 font-bold">Evening</th>
                <th className="px-4 py-3 font-bold">Daily Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {[...stats.dailySeries].reverse().map((d) => (
                <tr key={d.date}>
                  <td className="px-4 py-2.5 font-medium">{formatDate(d.date)}</td>
                  <td className="px-4 py-2.5 text-[#8F5430]">
                    {d.morning !== null ? `${DISPLAY_LITRES(d.morning)} L` : '— (Not recorded)'}
                  </td>
                  <td className="px-4 py-2.5 text-[#102B24]">
                    {d.evening !== null ? `${DISPLAY_LITRES(d.evening)} L` : '— (Not recorded)'}
                  </td>
                  <td className="px-4 py-2.5 font-bold text-[#173D32]">{DISPLAY_LITRES(d.total)} L</td>
                </tr>
              ))}
              {stats.dailySeries.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-xs text-[#4A554E]">
                    No milk collection records for {buffalo.buffalo_number} in this date range.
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

function StatTile({ label, value }) {
  return (
    <div className="rounded-2xl bg-[#F8F5EC] border border-[#173D32]/10 p-3">
      <p className="text-[11px] font-semibold text-[#4A554E] truncate">{label}</p>
      <p className="font-display text-sm sm:text-base font-bold text-[#102B24] mt-0.5">{value}</p>
    </div>
  );
}
