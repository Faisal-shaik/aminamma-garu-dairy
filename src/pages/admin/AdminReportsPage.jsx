import { useState, useEffect, useMemo } from 'react';
import { BarChart3, Download, Printer } from 'lucide-react';
import { getTodayIST, getMonthStartIST } from '../../utils/istDate';
import {
  getMilkCollections,
  getDailyDeliveries,
  getSubscriptions,
  getInventoryMovements,
} from '../../services/dairyOpsService';
import { getAdminOrders } from '../../services/orderService';
import { getPayments, getInvoices, getCustomers, getCustomerLedger } from '../../services/financeService';
import { useToast } from '../../context/ToastContext';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { formatCurrency, formatDate, exportRowsToCsv, formatDbError } from '../../utils/formatters';
import { generateTableReportPdf } from '../../utils/invoicePdf';

const REPORT_TYPES = [
  { id: 'daily_collection', label: '1. Daily Milk Collection Report' },
  { id: 'morning_collection', label: '2. Morning Milk Collection Report' },
  { id: 'evening_collection', label: '3. Evening Milk Collection Report' },
  { id: 'buffalo_milk', label: '4. Buffalo Milk Report' },
  { id: 'cow_milk', label: '5. Cow Milk Report' },
  { id: 'daily_sales', label: '6. Daily Sales Report' },
  { id: 'weekly_sales', label: '7. Weekly Sales Report' },
  { id: 'monthly_sales', label: '8. Monthly Sales Report' },
  { id: 'customer_delivery', label: '9. Customer-wise Delivery Report' },
  { id: 'subscription_report', label: '10. Subscription Report' },
  { id: 'payment_collection', label: '11. Payment Collection Report' },
  { id: 'outstanding_payment', label: '12. Outstanding Payment Report' },
  { id: 'milk_inventory', label: '13. Milk Inventory Report' },
  { id: 'product_sales', label: '14. Product-wise Sales Report' },
  { id: 'monthly_revenue', label: '15. Monthly Revenue Report' },
  { id: 'delivery_performance', label: '16. Delivery Performance Report' },
];

export function AdminReportsPage() {
  const { toast } = useToast();
  const [reportType, setReportType] = useState('daily_collection');
  const [startDate, setStartDate] = useState(getMonthStartIST());
  const [endDate, setEndDate] = useState(getTodayIST());
  const [milkFilter, setMilkFilter] = useState('all');
  const [shiftFilter, setShiftFilter] = useState('all');
  const [customerFilter, setCustomerFilter] = useState('all');

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState({
    collections: [],
    deliveries: [],
    orders: [],
    subs: [],
    payments: [],
    invoices: [],
    inventory: [],
    customers: [],
    ledger: [],
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      getMilkCollections({ startDate, endDate }),
      getDailyDeliveries({ startDate, endDate }),
      getAdminOrders(),
      getSubscriptions(),
      getPayments({ startDate, endDate }),
      getInvoices(),
      getInventoryMovements({ startDate, endDate }),
      getCustomers(),
      getCustomerLedger(),
    ])
      .then(([collections, deliveries, orders, subs, payments, invoices, inventory, customers, ledger]) => {
        if (!active) return;
        setData({ collections, deliveries, orders, subs, payments, invoices, inventory, customers, ledger });
      })
      .catch((err) => {
        if (active) toast.error(formatDbError(err, 'Could not load report data.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [startDate, endDate, toast]);

  const { headers, rows } = useMemo(() => {
    const filterCol = (extraShift, extraMilk) =>
      data.collections
        .filter((c) => (extraShift ? c.shift === extraShift : shiftFilter === 'all' || c.shift === shiftFilter))
        .filter((c) => (extraMilk ? c.milk_type === extraMilk : milkFilter === 'all' || c.milk_type === milkFilter));

    switch (reportType) {
      case 'daily_collection':
      case 'morning_collection':
      case 'evening_collection':
      case 'buffalo_milk':
      case 'cow_milk': {
        const s =
          reportType === 'morning_collection'
            ? 'morning'
            : reportType === 'evening_collection'
            ? 'evening'
            : null;
        const m =
          reportType === 'buffalo_milk' ? 'buffalo' : reportType === 'cow_milk' ? 'cow' : null;
        const list = filterCol(s, m);
        return {
          headers: ['Date', 'Shift', 'Milk Type', 'Qty (L)', 'Fat %', 'SNF %', 'Remarks'],
          rows: list.map((c) => [
            formatDate(c.collection_date),
            c.shift,
            c.milk_type,
            Number(c.quantity_litres).toFixed(2),
            c.fat_percentage ?? '—',
            c.snf_percentage ?? '—',
            c.quality_remarks || '—',
          ]),
        };
      }

      case 'daily_sales':
      case 'weekly_sales':
      case 'monthly_sales': {
        const ords = data.orders.filter(
          (o) =>
            o.preferred_delivery_date >= startDate &&
            o.preferred_delivery_date <= endDate &&
            o.order_status !== 'cancelled' &&
            (shiftFilter === 'all' || o.preferred_delivery_shift === shiftFilter) &&
            (customerFilter === 'all' || o.customer_id === customerFilter)
        );
        return {
          headers: ['Order #', 'Date', 'Customer', 'Shift', 'Status', 'Payment', 'Total'],
          rows: ords.map((o) => [
            o.order_number,
            formatDate(o.preferred_delivery_date),
            o.customer_name,
            o.preferred_delivery_shift,
            o.order_status,
            o.payment_status,
            formatCurrency(o.total_amount),
          ]),
        };
      }

      case 'customer_delivery':
      case 'delivery_performance': {
        const dels = data.deliveries.filter(
          (d) =>
            (shiftFilter === 'all' || d.shift === shiftFilter) &&
            (milkFilter === 'all' || d.milk_type === milkFilter) &&
            (customerFilter === 'all' || d.customer_id === customerFilter)
        );
        return {
          headers: ['Date', 'Shift', 'Customer', 'Area', 'Milk', 'Qty', 'Source', 'Status'],
          rows: dels.map((d) => [
            formatDate(d.delivery_date),
            d.shift,
            d.customer_name,
            d.area_name || '—',
            d.milk_type,
            Number(d.quantity).toFixed(2),
            d.source_type,
            d.delivery_status,
          ]),
        };
      }

      case 'subscription_report':
        return {
          headers: ['Code', 'Customer', 'Milk Type', 'Qty (L)', 'Frequency', 'Shift', 'Status'],
          rows: data.subs
            .filter(
              (s) =>
                (customerFilter === 'all' || s.customer_id === customerFilter) &&
                (milkFilter === 'all' || s.milk_type === milkFilter) &&
                (shiftFilter === 'all' || s.delivery_shift === shiftFilter || s.delivery_shift === 'both')
            )
            .map((s) => [
              s.subscription_code,
              s.profiles?.full_name || '—',
              s.milk_type,
              Number(s.daily_quantity).toFixed(2),
              s.frequency,
              s.delivery_shift,
              s.status,
            ]),
        };

      case 'payment_collection':
        return {
          headers: ['Receipt #', 'Date', 'Customer', 'Method', 'Reference', 'Amount'],
          rows: data.payments
            .filter((p) => customerFilter === 'all' || p.customer_id === customerFilter)
            .map((p) => [
              p.receipt_number,
              formatDate(p.payment_date),
              p.profiles?.full_name || '—',
              p.payment_method.toUpperCase(),
              p.reference_number || '—',
              formatCurrency(p.amount),
            ]),
        };

      case 'outstanding_payment': {
        // Compute authoritative customer balances from double-entry customer_ledger (no rollover double counting)
        const ledgerMap = new Map();
        data.ledger.forEach((entry) => {
          const cur = ledgerMap.get(entry.customer_id) || {
            code: entry.profiles?.customer_code || '—',
            name: entry.profiles?.full_name || '—',
            mobile: entry.profiles?.mobile || '—',
            debits: 0,
            credits: 0,
          };
          cur.debits += Number(entry.debit_amount || 0);
          cur.credits += Number(entry.credit_amount || 0);
          ledgerMap.set(entry.customer_id, cur);
        });
        const outstandingRows = Array.from(ledgerMap.entries())
          .filter(([custId, val]) => (customerFilter === 'all' || custId === customerFilter) && val.debits - val.credits > 0.009)
          .map(([, val]) => [
            val.code,
            val.name,
            val.mobile,
            formatCurrency(val.debits),
            formatCurrency(val.credits),
            formatCurrency(val.debits - val.credits),
          ]);
        return {
          headers: ['Customer Code', 'Customer', 'Mobile', 'Total Billed', 'Total Paid', 'Net Outstanding'],
          rows: outstandingRows,
        };
      }

      case 'milk_inventory':
        return {
          headers: ['Date', 'Shift', 'Milk Type', 'Movement', 'Change', 'Notes'],
          rows: data.inventory
            .filter((m) => milkFilter === 'all' || m.milk_type === milkFilter)
            .map((m) => [
              formatDate(m.movement_date),
              m.shift,
              m.milk_type,
              m.movement_type,
              Number(m.quantity_change).toFixed(2),
              m.notes || '—',
            ]),
        };

      case 'product_sales': {
        const map = new Map();
        data.orders
          .filter(
            (o) =>
              o.order_status !== 'cancelled' &&
              o.preferred_delivery_date >= startDate &&
              o.preferred_delivery_date <= endDate &&
              (customerFilter === 'all' || o.customer_id === customerFilter)
          )
          .forEach((o) => {
            (o.order_items || []).forEach((item) => {
              const cur = map.get(item.product_name) || { qty: 0, total: 0 };
              cur.qty += Number(item.quantity);
              cur.total += Number(item.line_total);
              map.set(item.product_name, cur);
            });
          });
        return {
          headers: ['Product Name', 'Total Units Sold', 'Total Revenue'],
          rows: Array.from(map.entries()).map(([name, val]) => [
            name,
            val.qty.toFixed(2),
            formatCurrency(val.total),
          ]),
        };
      }

      case 'monthly_revenue':
        return {
          headers: ['Invoice #', 'Customer', 'Period', 'Current Bill', 'Paid', 'Status'],
          rows: data.invoices
            .filter(
              (i) =>
                i.status !== 'voided' &&
                i.billing_period_end >= startDate &&
                i.billing_period_end <= endDate &&
                (customerFilter === 'all' || i.customer_id === customerFilter)
            )
            .map((i) => [
              i.invoice_number,
              i.profiles?.full_name || '—',
              `${formatDate(i.billing_period_start)} - ${formatDate(i.billing_period_end)}`,
              formatCurrency(i.current_bill_total),
              formatCurrency(i.amount_paid),
              i.status,
            ]),
        };

      default:
        return { headers: [], rows: [] };
    }
  }, [reportType, data, startDate, endDate, milkFilter, shiftFilter, customerFilter]);

  const currentLabel = REPORT_TYPES.find((r) => r.id === reportType)?.label || 'Dairy Report';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">Dairy Reports Center</h1>
          <p className="text-xs sm:text-sm text-[#5A645A]">
            All 16 operational & financial reports powered by live database records.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B5E20]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#143D18] cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" /> Print
          </button>
          <button
            type="button"
            disabled={loading || rows.length === 0}
            onClick={() => exportRowsToCsv(`${reportType}-${endDate}.csv`, headers, rows)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B5E20]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#143D18] disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
          <button
            type="button"
            disabled={loading || rows.length === 0}
            onClick={() =>
              generateTableReportPdf(
                currentLabel,
                `${startDate} to ${endDate}`,
                headers,
                rows,
                `${reportType}-${endDate}.pdf`
              )
            }
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B5E20] px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> Export PDF
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-5 grid sm:grid-cols-2 lg:grid-cols-5 gap-3 no-print">
        <div className="lg:col-span-2">
          <label className="block text-xs font-semibold mb-1">Report Type</label>
          <select
            value={reportType}
            onChange={(e) => setReportType(e.target.value)}
            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold"
          >
            {REPORT_TYPES.map((r) => (
              <option key={r.id} value={r.id}>{r.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">From Date</label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">To Date</label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Customer Filter</label>
          <select
            value={customerFilter}
            onChange={(e) => setCustomerFilter(e.target.value)}
            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          >
            <option value="all">All Customers</option>
            {data.customers.map((c) => (
              <option key={c.id} value={c.id}>{c.full_name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Milk Type</label>
          <select
            value={milkFilter}
            onChange={(e) => setMilkFilter(e.target.value)}
            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          >
            <option value="all">All Milk Types</option>
            <option value="buffalo">Buffalo Milk</option>
            <option value="cow">Cow Milk</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Shift</label>
          <select
            value={shiftFilter}
            onChange={(e) => setShiftFilter(e.target.value)}
            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          >
            <option value="all">All Shifts</option>
            <option value="morning">Morning</option>
            <option value="evening">Evening</option>
          </select>
        </div>
      </div>

      {/* Report Table */}
      <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-6">
        <h2 className="font-display text-lg font-bold text-[#143D18] mb-4">{currentLabel}</h2>
        {loading ? (
          <LoadingSpinner />
        ) : rows.length === 0 ? (
          <EmptyState icon={BarChart3} title="No records for selected filters" description="Adjust dates or filters to view records." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-gray-200 text-[#5A645A]">
                <tr>
                  {headers.map((h) => (
                    <th key={h} className="py-2 pr-4">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((cell, j) => (
                      <td key={j} className="py-2.5 pr-4">{cell}</td>
                    ))}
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
