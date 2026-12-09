import { useEffect, useMemo, useState } from 'react';
import { Receipt, Download, Printer, MessageCircle, PlusCircle, Search, X } from 'lucide-react';
import { getMonthStartIST, getMonthEndIST } from '../../utils/istDate';
import {
  getInvoices,
  generateCustomerInvoice,
} from '../../services/financeService';
import { CustomerSearchSelect } from '../../components/admin/CustomerSearchSelect';
import { normalizeCustomerSearchQuery } from '../../utils/customerSearch';
import { useToast } from '../../context/ToastContext';
import { useDairySettings } from '../../context/DairySettingsContext';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { StatusBadge } from '../../components/common/StatusBadge';
import { BrandLogo } from '../../components/common/BrandLogo';
import { generateInvoicePdf } from '../../utils/invoicePdf';
import { formatCurrency, formatDate, buildWhatsAppUrl, formatDbError } from '../../utils/formatters';

export function AdminBillingPage() {
  const { toast } = useToast();
  const { settings } = useDairySettings();
  const [invoices, setInvoices] = useState([]);
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [previewInvoice, setPreviewInvoice] = useState(null);

  const [form, setForm] = useState({
    customerId: '',
    periodStart: getMonthStartIST(),
    periodEnd: getMonthEndIST(),
    billingCycle: 'monthly',
    deliveryCharges: '0',
    adjustments: '0',
    notes: '',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const invs = await getInvoices();
      setInvoices(invs);
    } catch (err) {
      toast.error(formatDbError(err, 'Could not load billing data.'));
    } finally {
      setLoading(false);
    }
  };

  const filteredInvoices = useMemo(() => {
    const q = normalizeCustomerSearchQuery(invoiceSearch);
    if (!q) return invoices;
    return invoices.filter((inv) =>
      [
        inv.invoice_number,
        inv.customer_id,
        inv.profiles?.full_name,
        inv.profiles?.mobile,
        inv.profiles?.email,
        inv.profiles?.customer_code,
      ].some((v) => v && String(v).toLowerCase().includes(q))
    );
  }, [invoices, invoiceSearch]);

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGenerate = async (e) => {
    e.preventDefault();
    if (!form.customerId) return;
    setGenerating(true);
    try {
      const res = await generateCustomerInvoice(form);
      toast.success(
        `Invoice ${res.invoice_number} finalized (${res.items_billed} delivered items billed: ${formatCurrency(res.current_bill_total)})`
      );
      loadData();
    } catch (err) {
      toast.error(formatDbError(err, 'No unbilled delivered items found for this period.'));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className={previewInvoice ? 'space-y-6 no-print' : 'space-y-6'}>
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">
          Automatic Billing & Invoices
        </h1>
        <p className="text-xs sm:text-sm text-[#5A645A]">
          Generates immutable invoices strictly from actual delivered subscription deliveries & orders using historical unit rates.
        </p>
      </div>

      {/* Generate Invoice Form */}
      <form
        onSubmit={handleGenerate}
        className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-4 sm:p-6 space-y-4 shadow-xs"
      >
        <h2 className="font-display text-lg font-bold text-[#143D18] flex items-center gap-2">
          <PlusCircle className="h-5 w-5 text-[#1B5E20]" />
          Generate Customer Bill
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="sm:col-span-2">
            <CustomerSearchSelect
              label="Customer *"
              required
              onlySelectable
              autoSelectFirst
              value={form.customerId}
              onChange={(custId) => setForm((f) => ({ ...f, customerId: custId }))}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Period Start *</label>
            <input
              type="date"
              required
              value={form.periodStart}
              onChange={(e) => setForm((f) => ({ ...f, periodStart: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Period End *</label>
            <input
              type="date"
              required
              value={form.periodEnd}
              onChange={(e) => setForm((f) => ({ ...f, periodEnd: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Cycle</label>
            <select
              value={form.billingCycle}
              onChange={(e) => setForm((f) => ({ ...f, billingCycle: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            >
              <option value="monthly">Monthly</option>
              <option value="weekly">Weekly</option>
              <option value="daily">Daily</option>
              <option value="custom">Custom</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Delivery Fee (₹)</label>
            <input
              type="number"
              step="1"
              min="0"
              value={form.deliveryCharges}
              onChange={(e) => setForm((f) => ({ ...f, deliveryCharges: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <input
            type="number"
            step="1"
            placeholder="Adjustment (+/- ₹)"
            value={form.adjustments}
            onChange={(e) => setForm((f) => ({ ...f, adjustments: e.target.value }))}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
          <input
            type="text"
            placeholder="Invoice notes"
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            className="sm:col-span-2 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={generating}
          className="rounded-xl bg-[#1B5E20] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#143D18] cursor-pointer"
        >
          {generating ? 'Calculating & Finalizing...' : 'Generate Finalized Invoice'}
        </button>
      </form>

      {/* Invoices List */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-[#143D18]">Generated Invoices</h2>
          <div className="relative w-full sm:w-80">
            <Search className="h-4 w-4 text-[#5A645A] absolute left-3 top-2.5" />
            <input
              type="text"
              value={invoiceSearch}
              onChange={(e) => setInvoiceSearch(e.target.value)}
              placeholder="Search invoice # or customer name, mobile, email..."
              aria-label="Search invoices by customer"
              className="w-full rounded-xl border border-gray-200 bg-white pl-9 pr-8 py-2 text-xs sm:text-sm"
            />
            {invoiceSearch && (
              <button
                type="button"
                onClick={() => setInvoiceSearch('')}
                aria-label="Clear invoice search"
                className="absolute right-2.5 top-2.5 text-[#5A645A] hover:text-[#143D18] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        {loading ? (
          <LoadingSpinner />
        ) : filteredInvoices.length === 0 ? (
          <EmptyState icon={Receipt} title="No invoices found" description="Generate a monthly or weekly bill above or adjust your search." />
        ) : (
          filteredInvoices.map((inv) => (
            <div
              key={inv.id}
              className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-5 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-bold text-[#143D18]">{inv.invoice_number}</span>
                  <StatusBadge status={inv.status} />
                </div>
                <p className="font-bold text-[#143D18]">
                  {inv.profiles?.full_name} ({inv.profiles?.mobile})
                </p>
                <p className="text-xs text-[#5A645A]">
                  {formatDate(inv.billing_period_start)} – {formatDate(inv.billing_period_end)} · Items:{' '}
                  {inv.invoice_items?.length || 0}
                </p>
                <p className="text-xs text-[#5A645A]">
                  Prev Bal: {formatCurrency(inv.previous_balance)} · Current Bill:{' '}
                  <strong>{formatCurrency(inv.current_bill_total)}</strong> · Total Payable:{' '}
                  <strong>{formatCurrency(inv.total_payable)}</strong> · Paid:{' '}
                  {formatCurrency(inv.amount_paid)} · Current Bill Due:{' '}
                  <strong className="text-[#1B5E20]">{formatCurrency(inv.outstanding_balance)}</strong>
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => generateInvoicePdf(inv, settings)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B5E20] px-3.5 py-2 text-xs font-bold text-white cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> PDF Invoice
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewInvoice(inv)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-bold text-[#143D18] cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" /> View / Print
                </button>
                {inv.profiles?.mobile && inv.profiles.mobile !== 'DELETED' && (
                  <a
                    href={buildWhatsAppUrl(
                      inv.profiles.mobile,
                      `Namaste ${inv.profiles.full_name}, your Aminamma Gari Dairy bill ${inv.invoice_number} (${formatDate(inv.billing_period_start)} to ${formatDate(inv.billing_period_end)}) is ready.\nCurrent Bill: ${formatCurrency(inv.current_bill_total)}\nPrevious Balance: ${formatCurrency(inv.previous_balance)}\nTotal Payable: ${formatCurrency(inv.total_payable)}\nPaid: ${formatCurrency(inv.amount_paid)}\nCurrent Bill Due: ${formatCurrency(inv.outstanding_balance)}. Thank you!`
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] px-3.5 py-2 text-xs font-bold text-white"
                  >
                    <MessageCircle className="h-3.5 w-3.5" /> Share on WhatsApp
                  </a>
                )}
              </div>
            </div>
          ))
        )}
      </div>
      </div>

      {/* Printable Single-Invoice Modal */}
      {previewInvoice && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/55 flex items-start sm:items-center justify-center p-4 overflow-y-auto print:static print:inset-auto print:bg-white print:p-0"
        >
          <div className="bg-white rounded-3xl max-w-2xl w-full p-4 sm:p-8 space-y-5 shadow-2xl print:shadow-none print:rounded-none">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-200 pb-4">
              <BrandLogo size="sm" showTagline />
              <div className="flex items-center gap-2 no-print shrink-0">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B5E20] px-4 py-2 text-xs font-bold text-white cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" /> Print Invoice
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewInvoice(null)}
                  aria-label="Close invoice preview"
                  className="p-2 rounded-xl hover:bg-gray-100 cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4 text-xs">
              <div>
                <p className="font-bold text-[#143D18] text-sm">{previewInvoice.profiles?.full_name}</p>
                <p className="text-[#5A645A]">Mobile: {previewInvoice.profiles?.mobile}</p>
                <p className="text-[#5A645A]">
                  {[
                    previewInvoice.profiles?.house_no,
                    previewInvoice.profiles?.street,
                    previewInvoice.profiles?.village,
                    previewInvoice.profiles?.city,
                    previewInvoice.profiles?.pincode,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </p>
              </div>
              <div className="sm:text-right">
                <p className="font-mono font-bold text-sm text-[#143D18]">{previewInvoice.invoice_number}</p>
                <p className="text-[#5A645A]">
                  Period: {formatDate(previewInvoice.billing_period_start)} – {formatDate(previewInvoice.billing_period_end)}
                </p>
                <p className="text-[#5A645A] uppercase">Status: {previewInvoice.status}</p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-gray-200 bg-[#FAF6EE]">
                  <tr>
                    <th className="py-2 px-2">Date</th>
                    <th className="py-2 px-2">Description</th>
                    <th className="py-2 px-2 text-right">Qty</th>
                    <th className="py-2 px-2 text-right">Rate</th>
                    <th className="py-2 px-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(previewInvoice.invoice_items || []).map((item) => (
                    <tr key={item.id}>
                      <td className="py-2 px-2">{item.item_date ? formatDate(item.item_date) : '—'}</td>
                      <td className="py-2 px-2">{item.description}</td>
                      <td className="py-2 px-2 text-right">{Number(item.quantity).toFixed(2)}</td>
                      <td className="py-2 px-2 text-right">{formatCurrency(item.unit_price)}</td>
                      <td className="py-2 px-2 text-right font-semibold">{formatCurrency(item.line_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="border-t border-gray-200 pt-3 space-y-1 text-xs sm:text-sm text-right">
              <p>Current Bill Total: <strong>{formatCurrency(previewInvoice.current_bill_total)}</strong></p>
              <p>Previous Balance: {formatCurrency(previewInvoice.previous_balance)}</p>
              <p>Total Payable (Prev + Current): <strong>{formatCurrency(previewInvoice.total_payable)}</strong></p>
              <p>Payments Received: {formatCurrency(previewInvoice.amount_paid)}</p>
              <p className="text-base font-bold text-[#1B5E20]">
                Current Bill Due: {formatCurrency(previewInvoice.outstanding_balance)}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
