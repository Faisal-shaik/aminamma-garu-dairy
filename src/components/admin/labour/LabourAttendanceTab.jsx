import { useEffect, useMemo, useState } from 'react';
import { CalendarCheck2, Save } from 'lucide-react';
import { formatCurrency, formatDate, formatDbError } from '../../../utils/formatters';
import { getTodayIST } from '../../../utils/istDate';
import { LABOUR_ATTENDANCE_STATUSES, calculateAttendanceEarnings } from '../../../utils/labourHelpers';
import { upsertDailyAttendanceEntries } from '../../../services/labourService';

export function LabourAttendanceTab({ labourers, attendance, profileId, onRefresh, toast, t }) {
  const today = getTodayIST();
  const [selectedDate, setSelectedDate] = useState(today);
  const [saving, setSaving] = useState(false);
  const [editReason, setEditReason] = useState('');

  const activeLabourers = useMemo(() => (labourers || []).filter((l) => l.is_active !== false), [labourers]);

  const existingMapForDate = useMemo(() => {
    const map = new Map();
    for (const a of attendance || []) {
      if (a.attendance_date === selectedDate) map.set(a.labourer_id, a);
    }
    return map;
  }, [attendance, selectedDate]);

  const [drafts, setDrafts] = useState({});

  useEffect(() => {
    const next = {};
    for (const l of activeLabourers) {
      const ex = existingMapForDate.get(l.id);
      next[l.id] = {
        id: ex?.id || null,
        status: ex?.status || 'present',
        check_in_time: ex?.check_in_time || '',
        check_out_time: ex?.check_out_time || '',
        overtime_hours: String(ex?.overtime_hours ?? 0),
        notes: ex?.notes || '',
      };
    }
    setDrafts(next);
  }, [activeLabourers, existingMapForDate, selectedDate]);

  const hasExistingForDate = existingMapForDate.size > 0;

  const updateDraft = (labourerId, field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [labourerId]: { ...(prev[labourerId] || {}), [field]: value },
    }));
  };

  const handleSaveAll = async (e) => {
    e.preventDefault();
    if (saving || activeLabourers.length === 0) return;
    if (hasExistingForDate && !editReason.trim()) {
      toast.error(t?.('labourModule.attendance.editReasonRequired') || 'Please enter an edit reason to update already-marked attendance.');
      return;
    }
    setSaving(true);
    try {
      const payload = activeLabourers.map((l) => {
        const d = drafts[l.id] || {};
        return {
          id: d.id || null,
          labourer_id: l.id,
          labourer_name_snapshot: l.full_name,
          attendance_date: selectedDate,
          status: d.status || 'present',
          check_in_time: d.check_in_time || null,
          check_out_time: d.check_out_time || null,
          overtime_hours: Number(d.overtime_hours || 0),
          wage_type_snapshot: l.wage_type,
          wage_rate_snapshot: l.wage_rate,
          overtime_rate_snapshot: l.overtime_hourly_rate || 0,
          notes: d.notes || null,
        };
      });
      await upsertDailyAttendanceEntries(payload, profileId, editReason, t);
      toast.success(`${t?.('labourModule.attendance.savedPrefix') || 'Saved attendance for'} ${selectedDate}.`);
      setEditReason('');
      onRefresh();
    } catch (err) {
      toast.error(err?.message || formatDbError(err, t?.('labourModule.attendance.saveFailed') || 'Could not save daily attendance.'));
    } finally {
      setSaving(false);
    }
  };

  const historyRows = useMemo(
    () => (attendance || []).slice(0, 30),
    [attendance]
  );

  return (
    <div className="space-y-6">
      <form onSubmit={handleSaveAll} className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
              <CalendarCheck2 className="h-5 w-5 text-[#173D32]" />
              {t?.('labourModule.attendance.title') || 'Mark Daily Attendance'}
            </h2>
            <p className="text-xs text-[#4A554E]">
              {t?.('labourModule.attendance.subtitle') || 'One attendance entry per labourer per date is enforced automatically. Check-in, check-out, and overtime hours are optional.'}
            </p>
          </div>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="rounded-xl border border-[#173D32]/20 px-3 py-2 text-xs font-bold"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-2 pr-3">{t?.('labourModule.attendance.cols.labourer') || 'Labourer'}</th>
                <th className="py-2 pr-3">{t?.('labourModule.attendance.cols.status') || 'Status'}</th>
                <th className="py-2 pr-3">{t?.('labourModule.attendance.cols.checkIn') || 'Check-In'}</th>
                <th className="py-2 pr-3">{t?.('labourModule.attendance.cols.checkOut') || 'Check-Out'}</th>
                <th className="py-2 pr-3">{t?.('labourModule.attendance.cols.overtime') || 'Overtime (h)'}</th>
                <th className="py-2 pr-3">{t?.('labourModule.attendance.cols.estDayPay') || 'Est. Day Pay'}</th>
                <th className="py-2">{t?.('labourModule.attendance.cols.notes') || 'Notes'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {activeLabourers.map((l) => {
                const d = drafts[l.id] || { status: 'present', overtime_hours: '0' };
                const est = calculateAttendanceEarnings({
                  wageType: l.wage_type,
                  wageRate: l.wage_rate,
                  overtimeRate: l.overtime_hourly_rate,
                  status: d.status,
                  attendanceDate: selectedDate,
                  overtimeHours: d.overtime_hours,
                });
                return (
                  <tr key={l.id}>
                    <td className="py-2.5 pr-3">
                      <p className="font-bold text-[#102B24]">{l.full_name}</p>
                      <span className="text-[11px] text-[#4A554E]">{l.labour_code} • {l.job_role}</span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <select
                        value={d.status || 'present'}
                        onChange={(e) => updateDraft(l.id, 'status', e.target.value)}
                        className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 font-semibold"
                      >
                        {LABOUR_ATTENDANCE_STATUSES.map((s) => (
                          <option key={s.value} value={s.value}>
                            {t?.(`labourModule.attendanceStatuses.${s.value}`) || s.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 pr-3">
                      <input type="time" value={d.check_in_time || ''} onChange={(e) => updateDraft(l.id, 'check_in_time', e.target.value)} className="rounded-lg border border-gray-200 px-2 py-1" />
                    </td>
                    <td className="py-2.5 pr-3">
                      <input type="time" value={d.check_out_time || ''} onChange={(e) => updateDraft(l.id, 'check_out_time', e.target.value)} className="rounded-lg border border-gray-200 px-2 py-1" />
                    </td>
                    <td className="py-2.5 pr-3">
                      <input type="number" step="0.25" min="0" max="24" value={d.overtime_hours ?? '0'} onChange={(e) => updateDraft(l.id, 'overtime_hours', e.target.value)} className="w-20 rounded-lg border border-gray-200 px-2 py-1" />
                    </td>
                    <td className="py-2.5 pr-3 font-bold text-[#173D32]">{formatCurrency(est.totalPay)}</td>
                    <td className="py-2.5">
                      <input value={d.notes || ''} onChange={(e) => updateDraft(l.id, 'notes', e.target.value)} placeholder={t?.('labourModule.common.optional') || 'Optional'} className="w-full min-w-[120px] rounded-lg border border-gray-200 px-2 py-1" />
                    </td>
                  </tr>
                );
              })}
              {activeLabourers.length === 0 && (
                <tr><td colSpan={7} className="py-6 text-center text-[#4A554E]">{t?.('labourModule.attendance.empty') || 'Register active labourers first.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          {hasExistingForDate ? (
            <input
              value={editReason}
              onChange={(e) => setEditReason(e.target.value)}
              placeholder={t?.('labourModule.attendance.editReasonPlaceholder') || 'Audit reason required to update attendance...'}
              className="w-full min-w-0 sm:flex-1 sm:min-w-[220px] rounded-xl border border-[#B8754B]/50 px-3 py-2 text-xs"
            />
          ) : (
            <span className="text-xs text-[#4A554E]">{t?.('labourModule.attendance.readyPrefix') || 'Ready to save attendance for'} {selectedDate}.</span>
          )}
          <button
            type="submit"
            disabled={saving || activeLabourers.length === 0}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-5 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
          >
            <Save className="h-4 w-4" /> {saving ? (t?.('labourModule.common.saving') || 'Saving...') : t?.('labourModule.actions.saveAttendance') || 'Save Daily Attendance'}
          </button>
        </div>
      </form>

      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 shadow-xs overflow-x-auto">
        <h3 className="font-display text-base font-bold text-[#102B24] mb-3">{t?.('labourModule.attendance.historyTitle') || 'Recent Attendance History'}</h3>
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-gray-200 text-[#4A554E]">
              <th className="py-2 pr-3">{t?.('labourModule.attendance.historyCols.date') || 'Date'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.attendance.historyCols.labourer') || 'Labourer'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.attendance.historyCols.status') || 'Status'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.attendance.historyCols.time') || 'Time'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.attendance.historyCols.overtime') || 'Overtime'}</th>
              <th className="py-2 text-right">{t?.('labourModule.attendance.historyCols.earnedWage') || 'Earned Wage'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {historyRows.map((a) => (
              <tr key={a.id}>
                <td className="py-2 pr-3">{formatDate(a.attendance_date)}</td>
                <td className="py-2 pr-3 font-semibold">{a.labourer_name_snapshot}</td>
                <td className="py-2 pr-3 uppercase font-bold">{t?.(`labourModule.attendanceStatuses.${a.status}`) || a.status.replace(/_/g, ' ')}</td>
                <td className="py-2 pr-3">{a.check_in_time || '—'} – {a.check_out_time || '—'}</td>
                <td className="py-2 pr-3">{Number(a.overtime_hours || 0).toFixed(2)}h</td>
                <td className="py-2 text-right font-bold">{formatCurrency(Number(a.calculated_base_wage || 0) + Number(a.calculated_overtime_pay || 0))}</td>
              </tr>
            ))}
            {historyRows.length === 0 && (
              <tr><td colSpan={6} className="py-5 text-center text-[#4A554E]">{t?.('labourModule.attendance.noHistory') || 'No attendance records yet.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
