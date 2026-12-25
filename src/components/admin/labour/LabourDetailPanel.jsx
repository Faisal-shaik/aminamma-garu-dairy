import { useMemo, useState } from 'react';
import { ArrowLeft, Download } from 'lucide-react';
import { formatCurrency, formatDate, formatDateTime, formatDbError } from '../../../utils/formatters';
import { getTodayIST } from '../../../utils/istDate';
import { computeLabourPayrollSummary } from '../../../utils/labourHelpers';
import { generateLabourPaymentReceiptPdf } from '../../../services/labourService';

export function LabourDetailPanel({ labourer, attendance, adjustments, payments, audits, settings, onBack, toast, t }) {
  const [periodMonth, setPeriodMonth] = useState(getTodayIST().slice(0, 7));

  const payroll = useMemo(
    () => computeLabourPayrollSummary(labourer, { attendance, adjustments, payments, periodMonth }),
    [labourer, attendance, adjustments, payments, periodMonth]
  );

  const myAtt = useMemo(
    () => (attendance || []).filter((a) => a.labourer_id === labourer.id && a.attendance_date.startsWith(periodMonth)),
    [attendance, labourer.id, periodMonth]
  );
  const myPay = useMemo(
    () => (payments || []).filter((p) => p.labourer_id === labourer.id),
    [payments, labourer.id]
  );
  const myAudits = useMemo(
    () => (audits || []).filter((a) => a.labourer_id === labourer.id),
    [audits, labourer.id]
  );

  const handleDownloadReceipt = async (p) => {
    try {
      const pdfLabels = {
        title: t?.('labourModule.pdfReceipt.title'),
        receiptNumber: t?.('labourModule.pdfReceipt.receiptNumber'),
        paymentDate: t?.('labourModule.pdfReceipt.paymentDate'),
        salaryMonth: t?.('labourModule.pdfReceipt.salaryMonth'),
        labourer: t?.('labourModule.pdfReceipt.labourer'),
        jobRole: t?.('labourModule.pdfReceipt.jobRole'),
        mobile: t?.('labourModule.pdfReceipt.mobile'),
        paymentMethod: t?.('labourModule.pdfReceipt.paymentMethod'),
        referenceNo: t?.('labourModule.pdfReceipt.referenceNo'),
        amountPaid: t?.('labourModule.pdfReceipt.amountPaid'),
        status: t?.('labourModule.pdfReceipt.status'),
        remarks: t?.('labourModule.pdfReceipt.remarks'),
      };
      const res = await generateLabourPaymentReceiptPdf(p, labourer, settings, pdfLabels);
      toast.success(
        `${t?.('labourModule.detail.receiptDownloadedPrefix') || 'Downloaded receipt'} ${res?.filename || `${p.receipt_number}.pdf`}`
      );
    } catch (err) {
      toast.error(err?.message || formatDbError(err, t?.('labourModule.detail.receiptFailed') || 'Could not generate receipt PDF.'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#102B24] cursor-pointer">
          <ArrowLeft className="h-4 w-4" /> {t?.('labourModule.actions.backToRegistry') || 'Back to Labour Registry'}
        </button>
        <input type="month" value={periodMonth} onChange={(e) => setPeriodMonth(e.target.value)} className="rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold" />
      </div>

      <div className="rounded-3xl bg-white border border-[#173D32]/12 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap justify-between gap-4">
          <div>
            <span className="font-mono text-xs font-bold text-[#B8754B]">{labourer.labour_code}</span>
            <h2 className="font-display text-2xl font-bold text-[#102B24]">{labourer.full_name}</h2>
            <p className="text-xs text-[#4A554E]">
              {labourer.job_role} • {t?.('labourModule.detail.mobilePrefix') || 'Mobile:'} {labourer.mobile} • {t?.('labourModule.detail.joinedPrefix') || 'Joined:'} {formatDate(labourer.joining_date)}
            </p>
            {labourer.address && (
              <p className="text-xs text-[#4A554E] mt-1">
                {t?.('labourModule.detail.addressPrefix') || 'Address:'} {labourer.address}
              </p>
            )}
          </div>
          <div className="rounded-2xl bg-[#102B24] text-white px-5 py-4 text-right">
            <p className="text-[11px] uppercase tracking-wider text-[#DCE7D9]">
              {t?.('labourModule.detail.pendingSalaryLabel') || 'Pending Salary'} ({periodMonth})
            </p>
            <p className="font-display text-2xl font-bold text-[#E8B890]">{formatCurrency(payroll.pendingBalance)}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          {[
            [t?.('labourModule.detail.cards.presentHalf') || 'Present / Half', `${payroll.presentDays} / ${payroll.halfDays}`],
            [t?.('labourModule.detail.cards.paidUnpaidLeave') || 'Paid / Unpaid Leave', `${payroll.paidLeaveDays} / ${payroll.unpaidLeaveDays}`],
            [t?.('labourModule.detail.cards.absentEffective') || 'Absent / Effective', `${payroll.absentDays} / ${payroll.effectivePaidDays}${t?.('labourModule.detail.dayUnit') || 'd'}`],
            [t?.('labourModule.detail.cards.baseOt') || 'Base + OT', formatCurrency(payroll.baseWagesEarned + payroll.overtimeEarned)],
            [t?.('labourModule.detail.cards.advancesDed') || 'Advances + Ded.', formatCurrency(payroll.advancesTotal + payroll.deductionsTotal)],
            [t?.('labourModule.detail.cards.paid') || 'Paid', formatCurrency(payroll.paidTotal)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-2xl bg-[#F8F5EC] p-3">
              <p className="text-[11px] text-[#4A554E] font-semibold">{k}</p>
              <p className="font-bold text-[#102B24] mt-1">{v}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="min-w-0 rounded-3xl bg-white border border-[#173D32]/10 p-4 sm:p-5 overflow-x-auto">
          <h3 className="font-display text-base font-bold text-[#102B24] mb-3">
            {t?.('labourModule.detail.attendanceTitle') || 'Attendance'} ({periodMonth})
          </h3>
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-1.5 pr-2">{t?.('labourModule.detail.attendanceCols.date') || 'Date'}</th>
                <th className="py-1.5 pr-2">{t?.('labourModule.detail.attendanceCols.status') || 'Status'}</th>
                <th className="py-1.5 pr-2">{t?.('labourModule.detail.attendanceCols.otHours') || 'OT (h)'}</th>
                <th className="py-1.5 text-right">{t?.('labourModule.detail.attendanceCols.earned') || 'Earned'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {myAtt.map((a) => (
                <tr key={a.id}>
                  <td className="py-2 pr-2">{formatDate(a.attendance_date)}</td>
                  <td className="py-2 pr-2 uppercase font-bold">
                    {t?.(`labourModule.attendanceStatuses.${a.status}`) || a.status.replace(/_/g, ' ')}
                  </td>
                  <td className="py-2 pr-2">{Number(a.overtime_hours || 0).toFixed(2)}</td>
                  <td className="py-2 text-right font-semibold">{formatCurrency(Number(a.calculated_base_wage || 0) + Number(a.calculated_overtime_pay || 0))}</td>
                </tr>
              ))}
              {myAtt.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-5 text-center text-[#4A554E]">
                    {t?.('labourModule.detail.noAttendance') || 'No attendance recorded for this month.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="min-w-0 rounded-3xl bg-white border border-[#173D32]/10 p-4 sm:p-5 overflow-x-auto">
          <h3 className="font-display text-base font-bold text-[#102B24] mb-3">
            {t?.('labourModule.detail.paymentsAuditTitle') || 'Payment Receipts & Audit'} ({myAudits.length} {t?.('labourModule.detail.logsSuffix') || 'logs'})
          </h3>
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-gray-200 text-[#4A554E]">
                <th className="py-1.5 pr-2">{t?.('labourModule.detail.paymentCols.receipt') || 'Receipt'}</th>
                <th className="py-1.5 pr-2">{t?.('labourModule.detail.paymentCols.date') || 'Date'}</th>
                <th className="py-1.5 pr-2">{t?.('labourModule.detail.paymentCols.amount') || 'Amount'}</th>
                <th className="py-1.5 text-right">{t?.('labourModule.detail.paymentCols.pdf') || 'PDF'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {myPay.map((p) => (
                <tr key={p.id}>
                  <td className="py-2 pr-2 font-mono">{p.receipt_number}</td>
                  <td className="py-2 pr-2">{formatDate(p.payment_date)}</td>
                  <td className="py-2 pr-2 font-bold">{formatCurrency(p.amount)}</td>
                  <td className="py-2 text-right">
                    <button type="button" onClick={() => handleDownloadReceipt(p)} className="inline-flex items-center gap-1 rounded-lg bg-[#F8F5EC] px-2 py-1 font-bold text-[#173D32] cursor-pointer">
                      <Download className="h-3 w-3" /> {t?.('labourModule.detail.receiptBtn') || 'Receipt'}
                    </button>
                  </td>
                </tr>
              ))}
              {myPay.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-5 text-center text-[#4A554E]">
                    {t?.('labourModule.detail.noPayments') || 'No payments recorded yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {myAudits[0] && (
            <p className="mt-3 text-[11px] text-[#4A554E]">
              {t?.('labourModule.detail.latestAudit') || 'Latest audit:'} {myAudits[0].action_type} {t?.('labourModule.detail.onWord') || 'on'} {myAudits[0].table_name} ({formatDateTime(myAudits[0].edited_at)}) — {myAudits[0].reason}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
