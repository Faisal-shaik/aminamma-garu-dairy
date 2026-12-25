import { useMemo, useState } from 'react';
import { Wallet } from 'lucide-react';
import { formatCurrency, formatDate, formatDbError } from '../../../utils/formatters';
import { getTodayIST } from '../../../utils/istDate';
import {
  LABOUR_ADJUSTMENT_TYPES,
  LABOUR_PAYMENT_METHODS,
  computeLabourPayrollSummary,
} from '../../../utils/labourHelpers';
import { recordLabourAdjustment } from '../../../services/labourService';

export function LabourSalaryTab({ labourers, attendance, adjustments, payments, profileId, onRefresh, toast, t }) {
  const today = getTodayIST();
  const [periodMonth, setPeriodMonth] = useState(today.slice(0, 7));
  const [saving, setSaving] = useState(false);

  const activeLabourers = useMemo(() => (labourers || []).filter((l) => l.is_active !== false), [labourers]);

  const [form, setForm] = useState({
    labourer_id: '',
    adjustment_date: today,
    adjustment_type: 'advance',
    amount: '',
    payment_method: 'cash',
    reference_number: '',
    reason: '',
  });

  const effectiveLabourerId = useMemo(
    () => (activeLabourers.some((l) => l.id === form.labourer_id) ? form.labourer_id : activeLabourers[0]?.id || ''),
    [activeLabourers, form.labourer_id]
  );

  const ledger = useMemo(() => {
    return (labourers || []).map((l) => ({
      labourer: l,
      summary: computeLabourPayrollSummary(l, { attendance, adjustments, payments, periodMonth }),
    }));
  }, [labourers, attendance, adjustments, payments, periodMonth]);

  const handleRecordAdjustment = async (e) => {
    e.preventDefault();
    if (saving) return;
    const target = (labourers || []).find((l) => l.id === effectiveLabourerId);
    if (!target) {
      toast.error(t?.('labourModule.salary.selectLabourerFirst') || 'Select a labourer first.');
      return;
    }
    setSaving(true);
    try {
      await recordLabourAdjustment(
        {
          ...form,
          labourer_id: target.id,
          labourer_name_snapshot: target.full_name,
          period_month: String(form.adjustment_date || today).slice(0, 7),
        },
        profileId,
        t
      );
      toast.success(t?.('labourModule.salary.savedToast') || 'Advance / deduction entry recorded.');
      setForm((f) => ({ ...f, amount: '', reference_number: '', reason: '' }));
      onRefresh();
    } catch (err) {
      toast.error(err?.message || formatDbError(err, t?.('labourModule.salary.saveFailed') || 'Could not save salary adjustment.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleRecordAdjustment} className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
            <Wallet className="h-5 w-5 text-[#B8754B]" />
            {t?.('labourModule.salary.formTitle') || 'Record Advance, Deduction, or Bonus'}
          </h2>
          <input type="month" value={periodMonth} onChange={(e) => setPeriodMonth(e.target.value)} className="rounded-xl border border-gray-200 px-3 py-1.5 text-xs font-bold" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="font-bold block mb-1">{t?.('labourModule.salary.fields.labourer') || 'Labourer *'}</label>
            <select value={effectiveLabourerId} onChange={(e) => setForm((f) => ({ ...f, labourer_id: e.target.value }))} className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2">
              {activeLabourers.map((l) => <option key={l.id} value={l.id}>{l.full_name} ({l.labour_code})</option>)}
            </select>
          </div>
          <div>
            <label className="font-bold block mb-1">{t?.('labourModule.salary.fields.entryType') || 'Entry Type *'}</label>
            <select value={form.adjustment_type} onChange={(e) => setForm((f) => ({ ...f, adjustment_type: e.target.value }))} className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2">
              {LABOUR_ADJUSTMENT_TYPES.map((item) => (
                <option key={item.value} value={item.value}>
                  {t?.(`labourModule.adjustmentTypes.${item.value}`) || item.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="font-bold block mb-1">{t?.('labourModule.salary.fields.date') || 'Date *'}</label>
            <input type="date" required value={form.adjustment_date} onChange={(e) => setForm((f) => ({ ...f, adjustment_date: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
          </div>
          <div>
            <label className="font-bold block mb-1">{t?.('labourModule.salary.fields.amount') || 'Amount (Rs) *'}</label>
            <input type="number" step="0.01" min="0.01" required value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
          </div>
          {form.adjustment_type === 'advance' && (
            <>
              <div>
                <label className="font-bold block mb-1">{t?.('labourModule.salary.fields.advanceMode') || 'Advance Mode'}</label>
                <select value={form.payment_method} onChange={(e) => setForm((f) => ({ ...f, payment_method: e.target.value }))} className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2">
                  {LABOUR_PAYMENT_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {t?.(`labourModule.paymentMethods.${m.value}`) || m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">{t?.('labourModule.salary.fields.referenceNo') || 'Reference #'}</label>
                <input value={form.reference_number} onChange={(e) => setForm((f) => ({ ...f, reference_number: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
              </div>
            </>
          )}
          <div className="sm:col-span-2">
            <label className="font-bold block mb-1">{t?.('labourModule.salary.fields.reason') || 'Reason *'}</label>
            <input required value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} placeholder={t?.('labourModule.salary.fields.reasonPlaceholder') || 'Explain advance, deduction, or bonus...'} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
          </div>
        </div>
        <div className="flex justify-end">
          <button type="submit" disabled={saving || activeLabourers.length === 0} className="rounded-xl bg-[#173D32] px-5 py-2 text-xs font-bold text-white cursor-pointer">
            {saving ? (t?.('labourModule.common.saving') || 'Saving...') : t?.('labourModule.actions.saveAdjustment') || 'Save Salary Entry'}
          </button>
        </div>
      </form>

      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 shadow-xs overflow-x-auto">
        <h3 className="font-display text-lg font-bold text-[#102B24] mb-3">
          {t?.('labourModule.salary.ledgerTitle') || 'Monthly Salary & Balance Calculation'} ({periodMonth})
        </h3>
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-gray-200 text-[#4A554E]">
              <th className="py-2 pr-3">{t?.('labourModule.salary.ledgerCols.labourer') || 'Labourer'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.salary.ledgerCols.attendance') || 'Att. (P/PL/H/UL/A)'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.salary.ledgerCols.gross') || 'Base + OT + Bonus'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.salary.ledgerCols.advances') || 'Advances'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.salary.ledgerCols.deductions') || 'Deductions'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.salary.ledgerCols.paid') || 'Paid'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.salary.ledgerCols.pending') || 'Pending'}</th>
              <th className="py-2 text-right">{t?.('labourModule.salary.ledgerCols.status') || 'Status'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {ledger.map(({ labourer: l, summary: s }) => (
              <tr key={l.id}>
                <td className="py-2.5 pr-3 font-bold text-[#102B24]">
                  {l.full_name} <span className="font-normal text-[#4A554E]">({t?.(`labourModule.wageTypes.${l.wage_type}Short`) || l.wage_type})</span>
                </td>
                <td className="py-2.5 pr-3">{s.presentDays}/{s.paidLeaveDays}/{s.halfDays}/{s.unpaidLeaveDays}/{s.absentDays}</td>
                <td className="py-2.5 pr-3">{formatCurrency(s.grossEarned)}</td>
                <td className="py-2.5 pr-3 text-[#8F5430]">{formatCurrency(s.advancesTotal)}</td>
                <td className="py-2.5 pr-3">{formatCurrency(s.deductionsTotal)}</td>
                <td className="py-2.5 pr-3">{formatCurrency(s.paidTotal)}</td>
                <td className="py-2.5 pr-3 font-bold text-[#173D32]">{formatCurrency(s.pendingBalance)}</td>
                <td className="py-2.5 text-right font-bold uppercase text-[11px]">
                  {t?.(`labourModule.paymentStatuses.${s.paymentStatus}`) || s.paymentStatus.replace(/_/g, ' ')}
                </td>
              </tr>
            ))}
            {ledger.length === 0 && (
              <tr><td colSpan={8} className="py-5 text-center text-[#4A554E]">{t?.('labourModule.salary.noLedger') || 'No labourers registered yet.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 shadow-xs overflow-x-auto">
        <h3 className="font-display text-base font-bold text-[#102B24] mb-3">{t?.('labourModule.salary.logTitle') || 'Advances & Deductions Log'}</h3>
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-gray-200 text-[#4A554E]">
              <th className="py-2 pr-3">{t?.('labourModule.salary.logCols.date') || 'Date'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.salary.logCols.labourer') || 'Labourer'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.salary.logCols.type') || 'Type'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.salary.logCols.amount') || 'Amount'}</th>
              <th className="py-2">{t?.('labourModule.salary.logCols.reason') || 'Reason'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {(adjustments || []).slice(0, 25).map((a) => (
              <tr key={a.id}>
                <td className="py-2 pr-3">{formatDate(a.adjustment_date)}</td>
                <td className="py-2 pr-3 font-semibold">{a.labourer_name_snapshot}</td>
                <td className="py-2 pr-3 uppercase">{t?.(`labourModule.adjustmentTypes.${a.adjustment_type}`) || a.adjustment_type.replace(/_/g, ' ')}</td>
                <td className="py-2 pr-3 font-bold">{formatCurrency(a.amount)}</td>
                <td className="py-2">{a.reason}</td>
              </tr>
            ))}
            {(adjustments || []).length === 0 && (
              <tr><td colSpan={5} className="py-5 text-center text-[#4A554E]">{t?.('labourModule.salary.noLogs') || 'No advances, deductions, or bonuses recorded yet.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
