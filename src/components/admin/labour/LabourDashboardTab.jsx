import { useMemo } from 'react';
import {
  CalendarCheck2,
  CreditCard,
  IndianRupee,
  UserCheck,
  Users,
  UserX,
  Wallet,
} from 'lucide-react';
import { formatCurrency } from '../../../utils/formatters';
import { getTodayIST } from '../../../utils/istDate';
import { computeLabourDashboardSummary } from '../../../utils/labourHelpers';

export function LabourDashboardTab({ labourers, attendance, adjustments, payments, onOpenDetails, onSwitchTab, t }) {
  const today = getTodayIST();
  const summary = useMemo(
    () => computeLabourDashboardSummary(labourers, attendance, adjustments, payments, today),
    [labourers, attendance, adjustments, payments, today]
  );

  const cards = [
    { label: t?.('labourModule.kpis.totalActive') || 'Total Active Labourers', value: summary.kpis.totalActiveLabourers, icon: Users, tone: 'bg-[#DCE7D9] text-[#173D32]' },
    { label: t?.('labourModule.kpis.presentToday') || 'Present Today', value: summary.kpis.presentToday, icon: UserCheck, tone: 'bg-emerald-50 text-emerald-800' },
    { label: t?.('labourModule.kpis.absentToday') || 'Absent Today', value: summary.kpis.absentToday, icon: UserX, tone: summary.kpis.absentToday > 0 ? 'bg-red-50 text-red-700' : 'bg-[#F8F5EC] text-[#102B24]' },
    { label: t?.('labourModule.kpis.todayCost') || "Today's Labour Cost", value: formatCurrency(summary.kpis.todayLabourCost), icon: IndianRupee, tone: 'bg-[#F5E7DC] text-[#8F5430]' },
    { label: t?.('labourModule.kpis.monthPayable') || 'Current Month Salary Payable', value: formatCurrency(summary.kpis.currentMonthSalaryPayable), icon: Wallet, tone: 'bg-[#173D32] text-white' },
    { label: t?.('labourModule.kpis.monthAdvances') || 'Total Advances (Month)', value: formatCurrency(summary.kpis.totalAdvances), icon: CreditCard, tone: 'bg-[#F8F5EC] text-[#173D32] border border-[#173D32]/15' },
    { label: t?.('labourModule.kpis.pendingPayments') || 'Pending Salary Payments', value: formatCurrency(summary.kpis.pendingSalaryPayments), icon: CalendarCheck2, tone: summary.kpis.pendingSalaryPayments > 0 ? 'bg-amber-100 text-amber-900' : 'bg-[#F8F5EC] text-[#102B24]' },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((c) => {
          const Icon = c.icon;
          const dark = c.tone.includes('bg-[#173D32]');
          return (
            <div key={c.label} className={`rounded-3xl p-5 shadow-xs ${c.tone}`}>
              <div className="flex items-center justify-between gap-2">
                <p className={`text-xs font-bold ${dark ? 'text-[#DCE7D9]' : 'opacity-80'}`}>{c.label}</p>
                <Icon className="h-4 w-4 shrink-0 opacity-85" />
              </div>
              <p className="font-display text-xl font-bold mt-2">{c.value}</p>
            </div>
          );
        })}
      </div>

      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold text-[#102B24]">{t?.('labourModule.dashboard.snapshotTitle') || 'Current Month Staff Payroll Snapshot'}</h2>
          <div className="flex gap-2">
            <button type="button" onClick={() => onSwitchTab('attendance')} className="rounded-xl bg-[#F8F5EC] px-3 py-1.5 text-xs font-bold text-[#173D32] cursor-pointer">
              {t?.('labourModule.actions.markAttendance') || 'Mark Attendance'}
            </button>
            <button type="button" onClick={() => onSwitchTab('payments')} className="rounded-xl bg-[#173D32] px-3 py-1.5 text-xs font-bold text-white cursor-pointer">
              {t?.('labourModule.actions.recordPayout') || 'Record Payout'}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-2 pr-3">{t?.('labourModule.dashboard.cols.labourer') || 'Labourer'}</th>
                <th className="py-2 pr-3">{t?.('labourModule.dashboard.cols.presentHalf') || 'Present / Half'}</th>
                <th className="py-2 pr-3">{t?.('labourModule.dashboard.cols.grossEarned') || 'Gross Earned'}</th>
                <th className="py-2 pr-3">{t?.('labourModule.dashboard.cols.advancesDeductions') || 'Advances & Deductions'}</th>
                <th className="py-2 pr-3">{t?.('labourModule.dashboard.cols.paid') || 'Paid'}</th>
                <th className="py-2 pr-3">{t?.('labourModule.dashboard.cols.pendingDue') || 'Pending Due'}</th>
                <th className="py-2 text-right">{t?.('labourModule.dashboard.cols.status') || 'Status'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {summary.payrollByLabourer.map(({ labourer, summary: s }) => (
                <tr key={labourer.id} className="hover:bg-[#F8F5EC]/60">
                  <td className="py-2.5 pr-3">
                    <button type="button" onClick={() => onOpenDetails(labourer.id)} className="font-bold text-[#173D32] hover:underline cursor-pointer text-left">
                      {labourer.full_name}
                    </button>
                    <p className="text-[11px] text-[#4A554E]">{labourer.labour_code} • {labourer.job_role}</p>
                  </td>
                  <td className="py-2.5 pr-3">{s.presentDays} / {s.halfDays}</td>
                  <td className="py-2.5 pr-3 font-semibold">{formatCurrency(s.grossEarned)}</td>
                  <td className="py-2.5 pr-3">{formatCurrency(s.advancesTotal + s.deductionsTotal)}</td>
                  <td className="py-2.5 pr-3">{formatCurrency(s.paidTotal)}</td>
                  <td className="py-2.5 pr-3 font-bold text-[#102B24]">{formatCurrency(s.pendingBalance)}</td>
                  <td className="py-2.5 text-right font-bold uppercase text-[11px]">
                    {t?.(`labourModule.paymentStatuses.${s.paymentStatus}`) || s.paymentStatus.replace(/_/g, ' ')}
                  </td>
                </tr>
              ))}
              {summary.payrollByLabourer.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-[#4A554E]">
                    {t?.('labourModule.dashboard.empty') || 'No active labourers registered yet.'}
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
