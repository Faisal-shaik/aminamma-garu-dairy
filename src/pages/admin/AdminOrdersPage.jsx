import { useEffect, useState } from 'react';
import { ShoppingCart, MessageCircle } from 'lucide-react';
import { getAdminOrders, updateOrderStatus } from '../../services/orderService';
import { useToast } from '../../context/ToastContext';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { StatusBadge } from '../../components/common/StatusBadge';
import { formatCurrency, formatDate, formatQuantity, buildWhatsAppUrl, formatDbError } from '../../utils/formatters';

const STATUS_LIST = ['pending', 'accepted', 'preparing', 'out_for_delivery', 'delivered', 'cancelled'];
const TERMINAL_ORDER_STATUSES = ['delivered', 'cancelled'];

export function AdminOrdersPage() {
  const { toast } = useToast();
  const [orders, setOrders] = useState([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState(null);
  const [cancelConfirm, setCancelConfirm] = useState(null);

  const loadOrders = async () => {
    setLoading(true);
    try {
      setOrders(await getAdminOrders({ status: statusFilter, date: dateFilter || undefined }));
    } catch (err) {
      toast.error(formatDbError(err, 'Could not load orders.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, dateFilter]);

  const filteredOrders = orders.filter((ord) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      String(ord.order_number || '').toLowerCase().includes(q) ||
      String(ord.customer_name || '').toLowerCase().includes(q) ||
      String(ord.mobile || '').toLowerCase().includes(q) ||
      String(ord.email || '').toLowerCase().includes(q) ||
      String(ord.customer_id || '').toLowerCase().includes(q)
    );
  });

  const handleStatusChange = async (orderId, nextStatus, confirmed = false) => {
    if (updatingId) return;
    if (nextStatus === 'cancelled' && !confirmed) {
      setCancelConfirm({ orderId, nextStatus });
      return;
    }
    setUpdatingId(orderId);
    try {
      await updateOrderStatus(orderId, nextStatus);
      toast.success(`Order updated to ${nextStatus.replace(/_/g, ' ')}`);
      setCancelConfirm(null);
      loadOrders();
    } catch (err) {
      toast.error(formatDbError(err));
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24]">Online Orders</h1>
        <p className="text-xs sm:text-sm text-[#4A554E]">
          Review incoming customer orders, update fulfillment status, and send WhatsApp confirmations.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {['all', ...STATUS_LIST].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold capitalize cursor-pointer ${
                statusFilter === st ? 'bg-[#173D32] text-white' : 'bg-white border border-[#173D32]/15 text-[#102B24]'
              }`}
            >
              {st.replace(/_/g, ' ')}
            </button>
          ))}
        </div>
        <div className="w-full sm:w-auto flex flex-wrap items-center gap-2">
          <input
            type="search"
            aria-label="Search orders by number, name, or mobile"
            placeholder="Search order #, name, mobile..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full sm:w-56 rounded-xl border border-gray-200 bg-white px-3 py-2 text-base sm:text-xs"
          />
          <input
            type="date"
            aria-label="Filter by delivery date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="w-full sm:w-auto rounded-xl border border-gray-200 bg-white px-3 py-2 text-base sm:text-xs"
          />
        </div>
      </div>

      {loading ? (
        <LoadingSpinner />
      ) : filteredOrders.length === 0 ? (
        <EmptyState icon={ShoppingCart} title="No orders found" description="Customer orders placed from the storefront appear here." />
      ) : (
        <div className="space-y-4">
          {filteredOrders.map((ord) => (
            <div key={ord.id} className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-[#102B24]">{ord.order_number}</span>
                    <StatusBadge status={ord.order_status} />
                    <StatusBadge status={ord.payment_status} />
                  </div>
                  <p className="font-bold text-[#102B24]">
                    {ord.customer_name} · {ord.mobile}
                  </p>
                  <p className="text-xs text-[#4A554E]">
                    Schedule: {formatDate(ord.preferred_delivery_date)} ({ord.preferred_delivery_shift}) ·{' '}
                    {ord.payment_method.toUpperCase()}
                  </p>
                  <p className="text-xs text-[#4A554E]">Address: {ord.delivery_address}</p>
                  {ord.delivery_instructions && (
                    <p className="text-xs text-[#173D32]">Instructions: {ord.delivery_instructions}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display text-xl font-bold text-[#173D32] mr-2">
                    {formatCurrency(ord.total_amount)}
                  </span>
                  <select
                    aria-label={`Order status for ${ord.order_number}`}
                    value={ord.order_status}
                    disabled={updatingId === ord.id || TERMINAL_ORDER_STATUSES.includes(ord.order_status)}
                    onChange={(e) => handleStatusChange(ord.id, e.target.value)}
                    className="rounded-xl border border-[#173D32]/25 bg-white px-3 py-2 text-xs font-bold text-[#102B24] disabled:opacity-60"
                  >
                    {STATUS_LIST.map((s) => (
                      <option key={s} value={s}>
                        {s.replace(/_/g, ' ').toUpperCase()}
                      </option>
                    ))}
                  </select>
                  {ord.mobile && ord.mobile !== 'DELETED' && (
                    <a
                      href={buildWhatsAppUrl(
                        ord.mobile,
                        `Namaste ${ord.customer_name}, thank you for ordering from Aminamma Gari Dairy! Your Order ${ord.order_number} (${formatCurrency(ord.total_amount)}) is currently ${ord.order_status.replace(/_/g, ' ').toUpperCase()}.`
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] px-3.5 py-2 text-xs font-bold text-white"
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> WhatsApp Update
                    </a>
                  )}
                </div>
              </div>

              <div className="border-t border-gray-100 pt-3 grid sm:grid-cols-2 gap-2 text-xs text-[#4A554E]">
                {(ord.order_items || []).map((item) => (
                  <div key={item.id} className="flex justify-between bg-[#F8F5EC] rounded-xl px-3 py-2">
                    <span>
                      {item.product_name} ({formatQuantity(item.quantity, item.unit_type)})
                    </span>
                    <span className="font-bold text-[#102B24]">{formatCurrency(item.line_total)}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelConfirm)}
        title="Cancel Order?"
        message="Cancelling an order restores reserved product stock and cannot be undone. Proceed?"
        confirmLabel="Cancel Order"
        variant="danger"
        loading={Boolean(updatingId)}
        onCancel={() => setCancelConfirm(null)}
        onConfirm={() => handleStatusChange(cancelConfirm.orderId, cancelConfirm.nextStatus, true)}
      />
    </div>
  );
}
