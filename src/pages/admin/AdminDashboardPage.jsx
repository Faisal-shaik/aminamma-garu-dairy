import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  CalendarSync,
  Package,
  Milk,
  ShoppingCart,
  Truck,
  Receipt,
  CreditCard,
  Wallet,
  AlertTriangle,
  PlusCircle,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import {
  getTodayIST,
  addDaysIST,
  getMonthStartIST,
  getMonthEndIST,
  formatShortDateIST,
} from '../../utils/istDate';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../context/ToastContext';
import { LoadingSpinner } from '../../components/common/LoadingSpinner';
import { StatusBadge } from '../../components/common/StatusBadge';
import { calculateMonthlyRevenue } from '../../utils/dashboardMetrics';
import {
  formatCurrency,
  formatDate,
  formatQuantity,
  formatDeliveryQuantity,
  formatDbError,
} from '../../utils/formatters';
import { isDeletedCustomerProfile } from '../../services/financeService';

const CHART_COLORS = ['#173D32', '#B8754B', '#2E5A4C', '#8F5430'];

export function AdminDashboardPage() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState({
    totalCustomers: 0,
    activeSubscriptions: 0,
    totalProducts: 0,
    todayCollectionLitres: 0,
    todaySalesAmount: 0,
    todayOrdersCount: 0,
    todayDeliveriesCount: 0,
    pendingOrdersCount: 0,
    completedDeliveriesToday: 0,
    monthlyRevenue: 0,
    monthlyPayments: 0,
    outstandingBalances: 0,
    availableMilkStock: 0,
  });
  const [recentOrders, setRecentOrders] = useState([]);
  const [upcomingDeliveries, setUpcomingDeliveries] = useState([]);
  const [recentPayments, setRecentPayments] = useState([]);
  const [lowStockProducts, setLowStockProducts] = useState([]);
  const [collectionChart, setCollectionChart] = useState([]);
  const [salesChart, setSalesChart] = useState([]);
  const [productSalesChart, setProductSalesChart] = useState([]);

  useEffect(() => {
    async function loadDashboard() {
      if (!supabase) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const today = getTodayIST();
        const monthStart = getMonthStartIST();
        const monthEnd = getMonthEndIST();
        const sevenDaysAgo = addDaysIST(today, -6);

        const responses = await Promise.all([
          supabase.from('profiles').select('id, user_id, mobile, full_name, is_active, created_at, roles(name)'),
          supabase.from('subscriptions').select('id, status'),
          supabase.from('products').select('id, name, milk_type, unit_type, available_stock, is_available'),
          supabase.from('milk_collections').select('*').gte('collection_date', sevenDaysAgo),
          supabase.from('orders').select('*').order('created_at', { ascending: false }),
          supabase.from('delivery_records').select('*').eq('delivery_date', today),
          supabase.from('payments').select('*, profiles!payments_customer_id_fkey(full_name)').order('payment_date', { ascending: false }),
          supabase.from('invoices').select('customer_id, outstanding_balance, current_bill_total, billing_period_end, status, invoice_items(source_type, source_id)'),
          supabase.from('order_items').select('product_name, line_total, orders!inner(order_status)').neq('orders.order_status', 'cancelled'),
          supabase.from('customer_ledger').select('customer_id, debit_amount, credit_amount'),
        ]);

        const firstErr = responses.find((r) => r.error)?.error;
        if (firstErr) throw firstErr;

        const [
          customersRes,
          subsRes,
          prodsRes,
          collectionsRes,
          ordersRes,
          deliveriesRes,
          paymentsRes,
          invoicesRes,
          orderItemsRes,
          ledgerRes,
        ] = responses;

        const customers = (customersRes.data || []).filter(
          (p) => p.roles?.name === 'customer' && !isDeletedCustomerProfile(p)
        );
        const subs = subsRes.data || [];
        const prods = prodsRes.data || [];
        const cols = collectionsRes.data || [];
        const ords = ordersRes.data || [];
        const dels = deliveriesRes.data || [];
        const pays = paymentsRes.data || [];
        const invs = invoicesRes.data || [];
        const oItems = orderItemsRes.data || [];
        const ledger = ledgerRes.data || [];

        const todayCols = cols.filter((c) => c.collection_date === today);
        const todayOrds = ords.filter((o) => o.created_at && getTodayIST(o.created_at) === today);
        const todayDeliveredDels = dels.filter((d) => d.delivery_status === 'delivered');

        const todayOrderRev = todayOrds
          .filter((o) => o.order_status !== 'cancelled')
          .reduce((s, o) => s + Number(o.total_amount || 0), 0);
        const todaySubDelRev = todayDeliveredDels
          .filter((d) => d.source_type === 'subscription')
          .reduce((s, d) => s + Number(d.total_amount || 0), 0);

        const monthlyRevenue = calculateMonthlyRevenue({
          orders: ords,
          invoices: invs,
          monthStart,
          monthEnd,
        });

        const monthPays = pays
          .filter((p) => p.payment_date >= monthStart && p.payment_date <= monthEnd)
          .reduce((s, p) => s + Number(p.amount || 0), 0);

        // Compute true outstanding balance per customer from double-entry customer_ledger (avoids double-counting rolled-over invoice balances)
        const custNetMap = new Map();
        ledger.forEach((entry) => {
          const prev = custNetMap.get(entry.customer_id) || 0;
          custNetMap.set(
            entry.customer_id,
            prev + Number(entry.debit_amount || 0) - Number(entry.credit_amount || 0)
          );
        });
        const outstanding = Array.from(custNetMap.values()).reduce(
          (sum, bal) => sum + (bal > 0 ? bal : 0),
          0
        );

        const milkStock = prods
          .filter((p) => p.unit_type === 'litre')
          .reduce((s, p) => s + Number(p.available_stock || 0), 0);

        setStats({
          totalCustomers: customers.length,
          activeSubscriptions: subs.filter((s) => s.status === 'active').length,
          totalProducts: prods.length,
          todayCollectionLitres: todayCols.reduce((s, c) => s + Number(c.quantity_litres || 0), 0),
          todaySalesAmount: todayOrderRev + todaySubDelRev,
          todayOrdersCount: todayOrds.length,
          todayDeliveriesCount: dels.length,
          pendingOrdersCount: ords.filter((o) => o.order_status === 'pending').length,
          completedDeliveriesToday: todayDeliveredDels.length,
          monthlyRevenue,
          monthlyPayments: monthPays,
          outstandingBalances: outstanding,
          availableMilkStock: milkStock,
        });

        setRecentOrders(ords.slice(0, 5));
        setUpcomingDeliveries(dels.filter((d) => d.delivery_status !== 'delivered').slice(0, 5));
        setRecentPayments(pays.slice(0, 5));
        setLowStockProducts(prods.filter((p) => Number(p.available_stock) <= 10));

        // 7-day charts from real DB records (IST dates)
        const last7 = Array.from({ length: 7 }, (_, i) => {
          const d = addDaysIST(today, -(6 - i));
          const dayCols = cols.filter((c) => c.collection_date === d);
          const dayOrds = ords.filter(
            (o) => o.created_at && getTodayIST(o.created_at) === d && o.order_status !== 'cancelled'
          );
          const dayPays = pays.filter((p) => p.payment_date === d);
          return {
            date: formatShortDateIST(d),
            buffalo: dayCols
              .filter((c) => c.milk_type === 'buffalo')
              .reduce((s, c) => s + Number(c.quantity_litres), 0),
            cow: dayCols
              .filter((c) => c.milk_type === 'cow')
              .reduce((s, c) => s + Number(c.quantity_litres), 0),
            sales: dayOrds.reduce((s, o) => s + Number(o.total_amount), 0),
            payments: dayPays.reduce((s, p) => s + Number(p.amount), 0),
          };
        });
        setCollectionChart(last7);
        setSalesChart(last7);

        // Product-wise sales breakdown
        const prodMap = new Map();
        oItems.forEach((item) => {
          prodMap.set(
            item.product_name,
            (prodMap.get(item.product_name) || 0) + Number(item.line_total || 0)
          );
        });
        setProductSalesChart(
          Array.from(prodMap.entries()).map(([name, value]) => ({ name, value }))
        );
      } catch (err) {
        console.error('Dashboard load error:', err);
        toast.error(formatDbError(err, 'Could not load dashboard metrics.'));
      } finally {
        setLoading(false);
      }
    }
    loadDashboard();
  }, [toast]);

  if (loading) return <LoadingSpinner fullScreen label="Loading live dairy metrics..." />;

  const kpiCards = [
    { label: 'Total Customers', value: stats.totalCustomers, icon: Users, color: 'text-[#173D32] bg-[#DCE7D9]' },
    { label: 'Active Subscriptions', value: stats.activeSubscriptions, icon: CalendarSync, color: 'text-emerald-700 bg-emerald-100' },
    { label: 'Total Products', value: stats.totalProducts, icon: Package, color: 'text-amber-800 bg-amber-100' },
    { label: "Today's Milk Collection", value: `${stats.todayCollectionLitres.toFixed(1)} L`, icon: Milk, color: 'text-sky-700 bg-sky-100' },
    { label: "Today's Milk Sales", value: formatCurrency(stats.todaySalesAmount), icon: Receipt, color: 'text-[#173D32] bg-[#DCE7D9]' },
    { label: "Today's Orders", value: stats.todayOrdersCount, icon: ShoppingCart, color: 'text-indigo-700 bg-indigo-100' },
    { label: "Today's Deliveries", value: `${stats.completedDeliveriesToday} / ${stats.todayDeliveriesCount}`, icon: Truck, color: 'text-purple-700 bg-purple-100' },
    { label: 'Pending Orders', value: stats.pendingOrdersCount, icon: ShoppingCart, color: 'text-amber-700 bg-amber-100' },
    { label: 'Monthly Revenue', value: formatCurrency(stats.monthlyRevenue), icon: Receipt, color: 'text-[#8F5430] bg-[#B8754B]/15' },
    { label: 'Payments Collected (Mo)', value: formatCurrency(stats.monthlyPayments), icon: CreditCard, color: 'text-emerald-800 bg-emerald-100' },
    { label: 'Outstanding Balances', value: formatCurrency(stats.outstandingBalances), icon: Wallet, color: 'text-red-700 bg-red-100' },
    { label: 'Available Milk Stock', value: `${stats.availableMilkStock.toFixed(1)} L`, icon: Milk, color: 'text-[#173D32] bg-[#DCE7D9]' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24]">
            Dairy Business Dashboard
          </h1>
          <p className="text-xs sm:text-sm text-[#4A554E]">
            Real-time collection, inventory, deliveries, orders & billing from Supabase.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/admin/collections"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white hover:bg-[#102B24]"
          >
            <PlusCircle className="h-4 w-4" /> Record Collection
          </Link>
          <Link
            to="/admin/deliveries"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#B8754B] px-4 py-2 text-xs font-bold text-white hover:bg-[#9E603A]"
          >
            <Truck className="h-4 w-4" /> Today's Deliveries
          </Link>
          <Link
            to="/admin/billing"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-4 py-2 text-xs font-bold text-[#102B24]"
          >
            Generate Bills
          </Link>
        </div>
      </div>

      {/* Low Stock Warnings */}
      {lowStockProducts.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm text-amber-950">
            <strong>Low Stock Warning:</strong>{' '}
            {lowStockProducts
              .map((p) => `${p.name} (${formatQuantity(p.available_stock, p.unit_type)})`)
              .join(' · ')}
          </div>
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-4">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-2xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-5 shadow-xs flex items-start justify-between gap-3 min-w-0"
            >
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#4A554E]">{card.label}</p>
                <p className="font-display text-xl sm:text-2xl font-bold text-[#102B24] mt-1">
                  {card.value}
                </p>
              </div>
              <div className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${card.color}`}>
                <Icon className="h-5 w-5" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Charts */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-5 shadow-xs min-w-0">
          <h2 className="font-display text-lg font-bold text-[#102B24] mb-4">
            Daily Milk Collection (Last 7 Days - Litres)
          </h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={collectionChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="buffalo" name="Buffalo Milk (L)" fill="#173D32" radius={[6, 6, 0, 0]} />
                <Bar dataKey="cow" name="Cow Milk (L)" fill="#B8754B" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-5 shadow-xs min-w-0">
          <h2 className="font-display text-lg font-bold text-[#102B24] mb-4">
            Online Sales & Payment Collections (Last 7 Days - ₹)
          </h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={salesChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line type="monotone" dataKey="sales" name="Order Sales (₹)" stroke="#173D32" strokeWidth={2.5} />
                <Line type="monotone" dataKey="payments" name="Payments (₹)" stroke="#8F5430" strokeWidth={2.5} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Operational Lists */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-5 space-y-3 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-bold text-[#102B24]">Recent Orders</h3>
            <Link to="/admin/orders" className="text-xs font-bold text-[#173D32] shrink-0">View all</Link>
          </div>
          {recentOrders.length === 0 ? (
            <p className="text-xs text-[#4A554E]">No orders placed yet.</p>
          ) : (
            <div className="space-y-2.5">
              {recentOrders.map((ord) => (
                <div key={ord.id} className="flex items-center justify-between gap-2 text-xs border-b border-gray-100 pb-2">
                  <div className="min-w-0">
                    <p className="font-bold text-[#102B24] truncate">{ord.customer_name}</p>
                    <p className="text-[#4A554E] font-mono truncate">{ord.order_number}</p>
                  </div>
                  <div className="text-right space-y-1 shrink-0">
                    <p className="font-bold text-[#173D32]">{formatCurrency(ord.total_amount)}</p>
                    <StatusBadge status={ord.order_status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-5 space-y-3 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-bold text-[#102B24]">Pending Deliveries Today</h3>
            <Link to="/admin/deliveries" className="text-xs font-bold text-[#173D32] shrink-0">Route sheet</Link>
          </div>
          {upcomingDeliveries.length === 0 ? (
            <p className="text-xs text-[#4A554E]">No pending deliveries for today.</p>
          ) : (
            <div className="space-y-2.5">
              {upcomingDeliveries.map((del) => (
                <div key={del.id} className="flex items-center justify-between gap-2 text-xs border-b border-gray-100 pb-2">
                  <div className="min-w-0">
                    <p className="font-bold text-[#102B24] truncate">{del.customer_name}</p>
                    <p className="text-[#4A554E] capitalize truncate">
                      {del.shift} · {del.milk_type} ({formatDeliveryQuantity(del)})
                    </p>
                  </div>
                  <div className="shrink-0">
                    <StatusBadge status={del.delivery_status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-5 space-y-3 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-bold text-[#102B24]">Recent Payments</h3>
            <Link to="/admin/payments" className="text-xs font-bold text-[#173D32] shrink-0">View all</Link>
          </div>
          {recentPayments.length === 0 ? (
            <p className="text-xs text-[#4A554E]">No recorded payments yet.</p>
          ) : (
            <div className="space-y-2.5">
              {recentPayments.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 text-xs border-b border-gray-100 pb-2">
                  <div className="min-w-0">
                    <p className="font-bold text-[#102B24] truncate">{p.profiles?.full_name || 'Customer'}</p>
                    <p className="text-[#4A554E]">{formatDate(p.payment_date)} · {p.payment_method?.toUpperCase()}</p>
                  </div>
                  <span className="font-bold text-[#173D32] shrink-0">{formatCurrency(p.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-5 space-y-3 min-w-0">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-[#102B24]">Product Sales Breakdown</h3>
            <Link to="/admin/reports" className="text-xs font-bold text-[#173D32]">Reports</Link>
          </div>
          {productSalesChart.length === 0 ? (
            <p className="text-xs text-[#4A554E]">No recorded product sales yet.</p>
          ) : (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={productSalesChart} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={65}>
                    {productSalesChart.map((_, idx) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
