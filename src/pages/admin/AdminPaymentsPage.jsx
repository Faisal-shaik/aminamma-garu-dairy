import { useEffect, useState, useMemo, useRef } from 'react';
import { CreditCard, Download, PlusCircle } from 'lucide-react';
import { getTodayIST, getMonthStartIST, getMonthEndIST } from '../../utils/istDate';
import {
  getInvoices,
  getUnpaidDeliveredOrders,
  getPayments,
  recordCustomerPayment,
} from '../../services/financeService';
import { CustomerSearchSelect } from '../../components/admin/CustomerSearchSelect';
import { useToast } from '../../context/ToastContext';
import { useDairySettings } from '../../context/DairySettingsContext';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { generatePaymentReceiptPdf } from '../../utils/invoicePdf';
import { formatCurrency, formatDate, formatDbError } from '../../utils/formatters';

export function AdminPaymentsPage() {
  const { toast } = useToast();
  const { settings } = useDairySettings();
  const [invoices, setInvoices] = useState([]);
  const [unpaidOrders, setUnpaidOrders] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterCustomer, setFilterCustomer] = useState('all');
  const [submitting, setSubmitting] = useState(false);
  const idempRef = useRef(`pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);

  const [form, setForm] = useState({
    customerId: '',
    invoiceId: '',
    orderId: '',
    amount: '',
    paymentMethod: 'cash',
    paymentDate: getTodayIST(),
    referenceNumber: '',
    notes: '',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [invs, ords, pays] = await Promise.all([
        getInvoices(),
        getUnpaidDeliveredOrders(),
        getPayments(),
      ]);
      setInvoices(
        invs.filter(
          (i) => i.status !== 'voided' && i.status !== 'draft' && Number(i.outstanding_balance) > 0
        )
      );
      setUnpaidOrders(ords);
      setPayments(pays);
    } catch (err) {
      toast.error(formatDbError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const monthStart = getMonthStartIST();
  const monthEnd = getMonthEndIST();
  const monthlyCollection = useMemo(
    () =>
      payments
        .filter((p) => p.payment_date >= monthStart && p.payment_date <= monthEnd)
        .reduce((s, p) => s + Number(p.amount), 0),
    [payments, monthStart, monthEnd]
  );

  const filteredPayments = useMemo(() => {
    if (filterCustomer === 'all') return payments;
    return payments.filter((p) => p.customer_id === filterCustomer);
  }, [payments, filterCustomer]);

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await recordCustomerPayment({
        ...form,
        idempotencyKey: idempRef.current,
      });
      idempRef.current = `pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      toast.success(`Payment ${res.receipt_number} recorded! Ledger updated.`);
      setForm((f) => ({ ...f, amount: '', invoiceId: '', orderId: '', referenceNumber: '', notes: '' }));
      loadData();
    } catch (err) {
      toast.error(formatDbError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const customerOpenInvoices = invoices.filter((i) => i.customer_id === form.customerId);
  const customerUnpaidOrders = unpaidOrders.filter((o) => o.customer_id === form.customerId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24]">Payment Management</h1>
          <p className="text-xs sm:text-sm text-[#4A554E]">
            Record full or partial payments via Cash, UPI, or Bank Transfer. Updates customer ledger automatically.
          </p>
        </div>
        <div className="rounded-2xl bg-[#102B24] px-5 py-3 text-white">
          <p className="text-[11px] text-emerald-100">Monthly Collections</p>
          <p className="font-display text-xl font-bold text-[#E8B890]">{formatCurrency(monthlyCollection)}</p>
        </div>
      </div>

      {/* Record Payment Form */}
      <form onSubmit={handleRecordPayment} className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-6 space-y-4">
        <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
          <PlusCircle className="h-5 w-5 text-[#173D32]" />
          Record Customer Payment
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="sm:col-span-2">
            <CustomerSearchSelect
              label="Customer *"
              required
              onlySelectable
              autoSelectFirst
              value={form.customerId}
              onChange={(custId) => setForm((f) => ({ ...f, customerId: custId, invoiceId: '', orderId: '' }))}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Link Invoice (Optional)</label>
            <select
              value={form.invoiceId}
              onChange={(e) => {
                const inv = customerOpenInvoices.find((i) => i.id === e.target.value);
                setForm((f) => ({
                  ...f,
                  invoiceId: e.target.value,
                  orderId: '',
                  amount: inv ? String(inv.outstanding_balance) : f.amount,
                }));
              }}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            >
              <option value="">On-account / FIFO</option>
              {customerOpenInvoices.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.invoice_number} (Due {formatCurrency(i.outstanding_balance)})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Link Delivered Order (Optional)</label>
            <select
              value={form.orderId}
              onChange={(e) => {
                const ord = customerUnpaidOrders.find((o) => o.id === e.target.value);
                setForm((f) => ({
                  ...f,
                  orderId: e.target.value,
                  invoiceId: '',
                  amount: ord ? String(ord.remaining_amount ?? ord.total_amount) : f.amount,
                }));
              }}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            >
              <option value="">None</option>
              {customerUnpaidOrders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.order_number} (Due {formatCurrency(o.remaining_amount ?? o.total_amount)})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Amount (₹) *</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={form.amount}
              onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Method *</label>
            <select
              value={form.paymentMethod}
              onChange={(e) => setForm((f) => ({ ...f, paymentMethod: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            >
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="bank_transfer">Bank Transfer</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Date *</label>
            <input
              type="date"
              required
              value={form.paymentDate}
              onChange={(e) => setForm((f) => ({ ...f, paymentDate: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <input
            type="text"
            placeholder="Transaction / UPI Reference # (optional)"
            value={form.referenceNumber}
            onChange={(e) => setForm((f) => ({ ...f, referenceNumber: e.target.value }))}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
          <input
            type="text"
            placeholder="Payment notes"
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="rounded-xl bg-[#173D32] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#102B24] cursor-pointer"
        >
          {submitting ? 'Recording...' : 'Record Payment & Generate Receipt'}
        </button>
      </form>

      {/* Payments Table */}
      <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-[#102B24]">Payment History</h2>
          <div className="w-full sm:w-72">
            <CustomerSearchSelect
              allowAll
              allValue="all"
              allLabel="All Customers"
              includeDeleted
              placeholder="Filter payments by customer..."
              value={filterCustomer}
              onChange={(custId) => setFilterCustomer(custId || 'all')}
            />
          </div>
        </div>

        {loading ? (
          <LoadingSpinner />
        ) : filteredPayments.length === 0 ? (
          <EmptyState icon={CreditCard} title="No payments recorded" description="Record customer payments above." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-gray-200 text-[#4A554E]">
                <tr>
                  <th className="py-2 pr-4">Receipt #</th>
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Customer</th>
                  <th className="py-2 pr-4">Method</th>
                  <th className="py-2 pr-4">Amount</th>
                  <th className="py-2 text-right">Receipt PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredPayments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-4 font-mono text-xs font-bold text-[#102B24]">{p.receipt_number}</td>
                    <td className="py-2.5 pr-4">{formatDate(p.payment_date)}</td>
                    <td className="py-2.5 pr-4 font-semibold">{p.profiles?.full_name}</td>
                    <td className="py-2.5 pr-4 uppercase text-xs">{p.payment_method}</td>
                    <td className="py-2.5 pr-4 font-bold text-[#173D32]">{formatCurrency(p.amount)}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => generatePaymentReceiptPdf(p, settings)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#173D32]/20 px-3 py-1.5 text-xs font-bold text-[#102B24] cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" /> Receipt
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
