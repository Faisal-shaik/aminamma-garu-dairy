import { useEffect, useState } from 'react';
import { BookOpen, MessageCircle } from 'lucide-react';
import { getCustomers, getCustomerLedger, getCustomerOutstandingBalance } from '../../services/financeService';
import { useToast } from '../../context/ToastContext';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { formatCurrency, formatDate, buildWhatsAppUrl, formatDbError } from '../../utils/formatters';

export function AdminLedgerPage() {
  const { toast } = useToast();
  const [customers, setCustomers] = useState([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [entries, setEntries] = useState([]);
  const [balance, setBalance] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getCustomers()
      .then((custs) => {
        setCustomers(custs);
        if (custs.length > 0) setSelectedCustomerId(custs[0].id);
      })
      .catch((err) => toast.error(formatDbError(err, 'Could not load customers.')))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedCustomerId) return;
    setLoading(true);
    setEntries([]);
    setBalance(0);
    Promise.all([
      getCustomerLedger(selectedCustomerId),
      getCustomerOutstandingBalance(selectedCustomerId),
    ])
      .then(([ledgerRows, bal]) => {
        setEntries(ledgerRows);
        setBalance(bal);
      })
      .catch((err) => {
        setEntries([]);
        setBalance(0);
        toast.error(formatDbError(err, 'Could not load ledger entries.'));
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCustomerId]);

  const selectedCust = customers.find((c) => c.id === selectedCustomerId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">Customer Ledger</h1>
        <p className="text-xs sm:text-sm text-[#5A645A]">
          Traceable double-entry ledger of every invoice charge, payment, and running balance.
        </p>
      </div>

      <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex-1 min-w-0 w-full sm:min-w-64">
          <label className="block text-xs font-semibold text-[#143D18] mb-1">Select Customer</label>
          <select
            value={selectedCustomerId}
            onChange={(e) => setSelectedCustomerId(e.target.value)}
            className="w-full max-w-md rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm font-semibold"
          >
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.full_name} ({c.mobile}) — {c.customer_code}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="text-left sm:text-right">
            <p className="text-xs text-[#5A645A]">Current Outstanding Balance</p>
            <p className="font-display text-2xl font-bold text-[#1B5E20]">{formatCurrency(balance)}</p>
          </div>
          {selectedCust?.mobile && selectedCust.mobile !== 'DELETED' && balance > 0 && (
            <a
              href={buildWhatsAppUrl(
                selectedCust.mobile,
                `Namaste ${selectedCust.full_name}, gentle payment reminder from Aminamma Gari Dairy: your current outstanding balance is ${formatCurrency(balance)}. Thank you!`
              )}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] px-4 py-2.5 text-xs font-bold text-white"
            >
              <MessageCircle className="h-4 w-4" /> Payment Reminder
            </a>
          )}
        </div>
      </div>

      <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-6">
        {loading ? (
          <LoadingSpinner />
        ) : entries.length === 0 ? (
          <EmptyState icon={BookOpen} title="No ledger entries yet" description="Invoices and payments for this customer will appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-gray-200 text-[#5A645A]">
                <tr>
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Type</th>
                  <th className="py-2 pr-4">Description</th>
                  <th className="py-2 pr-4">Debit (Charge)</th>
                  <th className="py-2 pr-4">Credit (Paid)</th>
                  <th className="py-2 text-right">Balance After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td className="py-2.5 pr-4">{formatDate(e.entry_date)}</td>
                    <td className="py-2.5 pr-4 capitalize text-xs font-semibold">{e.entry_type.replace('_', ' ')}</td>
                    <td className="py-2.5 pr-4">{e.description}</td>
                    <td className="py-2.5 pr-4 text-red-700 font-semibold">
                      {Number(e.debit_amount) > 0 ? formatCurrency(e.debit_amount) : '—'}
                    </td>
                    <td className="py-2.5 pr-4 text-emerald-700 font-semibold">
                      {Number(e.credit_amount) > 0 ? formatCurrency(e.credit_amount) : '—'}
                    </td>
                    <td className="py-2.5 text-right font-bold text-[#143D18]">{formatCurrency(e.balance_after)}</td>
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
