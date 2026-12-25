import { useMemo, useState } from 'react';
import { CreditCard, Download, RotateCcw } from 'lucide-react';
import { formatCurrency, formatDate, formatDbError } from '../../../utils/formatters';
import { getTodayIST } from '../../../utils/istDate';
import { LABOUR_PAYMENT_METHODS, computeLabourPayrollSummary } from '../../../utils/labourHelpers';
import {
  generateLabourPaymentReceiptPdf,
  recordLabourPayment,
  reverseLabourPayment,
} from '../../../services/labourService';

export function LabourPaymentsTab({ labourers, attendance, adjustments, payments, settings, profileId, onRefresh, toast, t }) {
  const today = getTodayIST();
  const activeLabourers = useMemo(() => (labourers || []).filter((l) => l.is_active !== false), [labourers]);

  const [form, setForm] = useState({
    labourer_id: '',
    payment_date: today,
    period_month: today.slice(0, 7),
    amount: '',
    payment_method: '',
    reference_number: '',
    remarks: '',
  });
  const [saving, setSaving] = useState(false);
  const [reversingPayment, setReversingPayment] = useState(null);
  const [reversalReason, setReversalReason] = useState('');
  const [reversing, setReversing] = useState(false);

  const effectiveLabourerId = useMemo(
    () => (activeLabourers.some((l) => l.id === form.labourer_id) ? form.labourer_id : activeLabourers[0]?.id || ''),
    [activeLabourers, form.labourer_id]
  );

  const selectedLabourer = useMemo(
    () => (labourers || []).find((l) => l.id === effectiveLabourerId) || null,
    [labourers, effectiveLabourerId]
  );

  const effectivePaymentMethod = form.payment_method || selectedLabourer?.preferred_payment_method || 'cash';

  const selectedPayroll = useMemo(
    () =>
      selectedLabourer
        ? computeLabourPayrollSummary(selectedLabourer, {
            attendance,
            adjustments,
            payments,
            periodMonth: form.period_month,
          })
        : null,
    [selectedLabourer, attendance, adjustments, payments, form.period_month]
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving || !selectedLabourer) return;
    setSaving(true);
    try {
      await recordLabourPayment(
        {
          ...form,
          labourer_id: selectedLabourer.id,
          labourer_name_snapshot: selectedLabourer.full_name,
          payment_method: effectivePaymentMethod,
        },
        profileId,
        t
      );
      toast.success(t?.('labourModule.payments.recordedToast') || 'Salary payment recorded.');
      setForm((f) => ({ ...f, amount: '', reference_number: '', remarks: '' }));
      onRefresh();
    } catch (err) {
      toast.error(err?.message || formatDbError(err, t?.('labourModule.payments.recordFailed') || 'Could not record labour payment.'));
    } finally {
      setSaving(false);
    }
  };

  const openReverseConfirm = (p) => {
    setReversingPayment(p);
    setReversalReason(t?.('labourModule.payments.reverseDefaultReason') || 'Entered incorrect payout amount');
  };

  const handleConfirmReverse = async (e) => {
    e.preventDefault();
    if (!reversingPayment || reversing) return;
    if (!reversalReason.trim()) {
      toast.error(t?.('labourModule.payments.reverseReasonRequired') || 'Please enter an audit reason to reverse this payment.');
      return;
    }
    setReversing(true);
    try {
      await reverseLabourPayment(reversingPayment.id, reversalReason, t);
      toast.success(t?.('labourModule.payments.reversedToast') || 'Payment marked as reversed (audit log preserved).');
      setReversingPayment(null);
      setReversalReason('');
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('labourModule.payments.reverseFailed') || 'Could not reverse payment.'));
    } finally {
      setReversing(false);
    }
  };

  const handleReceiptPdf = async (p) => {
    const lab = (labourers || []).find((l) => l.id === p.labourer_id);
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
      const res = await generateLabourPaymentReceiptPdf(p, lab, settings, pdfLabels);
      const fname = res?.filename || `${p.receipt_number}.pdf`;
      toast.success(`${t?.('labourModule.payments.receiptDownloadedPrefix') || 'Receipt downloaded:'} ${fname}`);
    } catch (err) {
      toast.error(err?.message || formatDbError(err, t?.('labourModule.payments.receiptFailed') || 'Could not generate receipt PDF.'));
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-[#173D32]" />
            {t?.('labourModule.payments.formTitle') || 'Record Wage / Salary Payment'}
          </h2>
          {selectedPayroll && (
            <span className="rounded-full bg-[#F8F5EC] px-3 py-1.5 text-xs font-bold text-[#173D32]">
              {t?.('labourModule.payments.pendingBalance') || 'Pending Balance'} ({form.period_month}): {formatCurrency(selectedPayroll.pendingBalance)}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="font-bold block mb-1">{t?.('labourModule.payments.fields.labourer') || 'Labourer *'}</label>
            <select
              value={effectiveLabourerId}
              onChange={(e) => {
                const lab = (labourers || []).find((l) => l.id === e.target.value);
                setForm((f) => ({
                  ...f,
                  labourer_id: e.target.value,
                  payment_method: lab?.preferred_payment_method || f.payment_method,
                }));
              }}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2"
            >
              {activeLabourers.map((l) => <option key={l.id} value={l.id}>{l.full_name} ({l.labour_code})</option>)}
            </select>
          </div>
          <div>
            <label className="font-bold block mb-1">{t?.('labourModule.payments.fields.paymentDate') || 'Payment Date *'}</label>
            <input type="date" required value={form.payment_date} onChange={(e) => setForm((f) => ({ ...f, payment_date: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
          </div>
          <div>
            <label className="font-bold block mb-1">{t?.('labourModule.payments.fields.salaryMonth') || 'Salary Month *'}</label>
            <input type="month" required value={form.period_month} onChange={(e) => setForm((f) => ({ ...f, period_month: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
          </div>
          <div>
            <label className="font-bold block mb-1">{t?.('labourModule.payments.fields.amountPaid') || 'Amount Paid (Rs) *'}</label>
            <input type="number" step="0.01" min="0.01" required value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
          </div>
          <div>
            <label className="font-bold block mb-1">{t?.('labourModule.payments.fields.paymentMethod') || 'Payment Method *'}</label>
            <select value={effectivePaymentMethod} onChange={(e) => setForm((f) => ({ ...f, payment_method: e.target.value }))} className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2">
              {LABOUR_PAYMENT_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {t?.(`labourModule.paymentMethods.${m.value}`) || m.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="font-bold block mb-1">{t?.('labourModule.payments.fields.referenceNo') || 'Reference # (optional)'}</label>
            <input value={form.reference_number} onChange={(e) => setForm((f) => ({ ...f, reference_number: e.target.value }))} placeholder={t?.('labourModule.payments.fields.referencePlaceholder') || 'UPI / Bank ref'} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
          </div>
          <div className="sm:col-span-2">
            <label className="font-bold block mb-1">{t?.('labourModule.payments.fields.remarks') || 'Remarks'}</label>
            <input value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} placeholder={t?.('labourModule.payments.fields.remarksPlaceholder') || 'Optional payment note'} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
          </div>
        </div>
        <div className="flex justify-end">
          <button type="submit" disabled={saving || !selectedLabourer} className="rounded-xl bg-[#173D32] px-5 py-2.5 text-xs font-bold text-white cursor-pointer">
            {saving ? (t?.('labourModule.common.recording') || 'Recording...') : t?.('labourModule.actions.recordPayment') || 'Record Payment'}
          </button>
        </div>
      </form>

      {reversingPayment && (
        <form onSubmit={handleConfirmReverse} className="rounded-3xl border border-red-200 bg-red-50/70 p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs sm:text-sm font-bold text-red-900">
              {t?.('labourModule.payments.reverseConfirmTitle') || 'Confirm Reversal for Receipt'} {reversingPayment.receipt_number} ({formatCurrency(reversingPayment.amount)})
            </p>
            <button type="button" onClick={() => setReversingPayment(null)} className="text-xs font-semibold text-red-700 hover:underline cursor-pointer">
              {t?.('labourModule.common.cancel') || 'Cancel'}
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              required
              value={reversalReason}
              onChange={(e) => setReversalReason(e.target.value)}
              placeholder={t?.('labourModule.payments.reverseReasonPlaceholder') || 'Audit reason for reversing payment...'}
              className="flex-1 rounded-xl border border-red-300 bg-white px-3 py-2 text-xs"
            />
            <button type="submit" disabled={reversing} className="rounded-xl bg-red-700 px-4 py-2 text-xs font-bold text-white cursor-pointer">
              {reversing
                ? t?.('labourModule.payments.reversing') || 'Reversing...'
                : t?.('labourModule.payments.confirmReverseBtn') || 'Confirm Reversal'}
            </button>
          </div>
        </form>
      )}

      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 shadow-xs overflow-x-auto">
        <h3 className="font-display text-lg font-bold text-[#102B24] mb-3">{t?.('labourModule.payments.historyTitle') || 'Payment History & Receipts'}</h3>
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-gray-200 text-[#4A554E]">
              <th className="py-2 pr-3">{t?.('labourModule.payments.cols.receiptNo') || 'Receipt #'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.payments.cols.dateMonth') || 'Date / Month'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.payments.cols.labourer') || 'Labourer'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.payments.cols.methodRef') || 'Method / Ref'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.payments.cols.amount') || 'Amount'}</th>
              <th className="py-2 text-right">{t?.('labourModule.payments.cols.actions') || 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {(payments || []).map((p) => (
              <tr key={p.id} className={p.is_reversed ? 'opacity-60 line-through' : ''}>
                <td className="py-2.5 pr-3 font-mono font-bold text-[#173D32]">{p.receipt_number}</td>
                <td className="py-2.5 pr-3">{formatDate(p.payment_date)} ({p.period_month})</td>
                <td className="py-2.5 pr-3 font-semibold">{p.labourer_name_snapshot}</td>
                <td className="py-2.5 pr-3 uppercase">
                  {t?.(`labourModule.paymentMethods.${p.payment_method}`) || p.payment_method.replace(/_/g, ' ')}
                  {p.reference_number ? ` • ${p.reference_number}` : ''}
                </td>
                <td className="py-2.5 pr-3 font-bold">{formatCurrency(p.amount)}</td>
                <td className="py-2.5 text-right">
                  <div className="inline-flex gap-1.5">
                    <button type="button" onClick={() => handleReceiptPdf(p)} className="inline-flex items-center gap-1 rounded-lg bg-[#F8F5EC] px-2.5 py-1 font-bold text-[#173D32] cursor-pointer">
                      <Download className="h-3 w-3" /> {t?.('labourModule.common.pdf') || 'PDF'}
                    </button>
                    {!p.is_reversed && (
                      <button type="button" onClick={() => openReverseConfirm(p)} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 text-red-700 cursor-pointer">
                        <RotateCcw className="h-3 w-3" /> {t?.('labourModule.actions.reverse') || 'Reverse'}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {(payments || []).length === 0 && (
              <tr><td colSpan={6} className="py-6 text-center text-[#4A554E]">{t?.('labourModule.payments.empty') || 'No labour payments recorded yet.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
