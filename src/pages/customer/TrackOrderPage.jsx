import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, PackageSearch } from 'lucide-react';
import { lookupGuestOrder } from '../../services/orderService';
import { OrderTimeline } from '../../components/orders/OrderTimeline';
import { StatusBadge } from '../../components/common/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { formatCurrency, formatDate, formatQuantity, formatDbError } from '../../utils/formatters';

export function TrackOrderPage() {
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const [orderNumber, setOrderNumber] = useState(searchParams.get('order') || '');
  const [lookupToken, setLookupToken] = useState(searchParams.get('token') || '');
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(false);
  const submitLockRef = useRef(false);

  const runLookup = async (ordNo, tok) => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setLoading(true);
    try {
      const data = await lookupGuestOrder(ordNo, tok);
      if (!data) {
        setOrder(null);
        toast.error('No matching order found. Please verify your Order ID and Tracking Token.');
      } else {
        setOrder(data);
      }
    } catch (err) {
      toast.error(formatDbError(err, 'Lookup failed. Please try again.'));
    } finally {
      submitLockRef.current = false;
      setLoading(false);
    }
  };

  const handleLookup = async (e) => {
    if (e) e.preventDefault();
    if (!orderNumber.trim() || !lookupToken.trim()) {
      toast.error('Enter both Order ID and Tracking Token.');
      return;
    }
    await runLookup(orderNumber.trim(), lookupToken.trim());
  };

  useEffect(() => {
    const qOrder = searchParams.get('order') || '';
    const qToken = searchParams.get('token') || '';
    if (qOrder && qToken) {
      setOrderNumber(qOrder);
      setLookupToken(qToken);
      runLookup(qOrder.trim(), qToken.trim());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
      <div className="text-center space-y-2">
        <div className="mx-auto h-12 w-12 rounded-2xl bg-[#E6F3E6] text-[#1B5E20] flex items-center justify-center">
          <PackageSearch className="h-6 w-6" />
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">Track Your Milk Order</h1>
        <p className="text-sm text-[#5A645A]">
          Enter your Order ID and private verification token from your confirmation screen.
        </p>
      </div>

      <form
        onSubmit={handleLookup}
        className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-4 sm:p-6 grid sm:grid-cols-3 gap-3 shadow-xs"
      >
        <input
          type="text"
          aria-label="Order ID"
          value={orderNumber}
          onChange={(e) => setOrderNumber(e.target.value)}
          placeholder="Order ID (e.g. ORD-...)"
          className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base sm:text-sm focus:border-[#1B5E20] focus:outline-none"
        />
        <input
          type="text"
          aria-label="Tracking Token"
          value={lookupToken}
          onChange={(e) => setLookupToken(e.target.value)}
          placeholder="Tracking Token"
          className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base sm:text-sm focus:border-[#1B5E20] focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B5E20] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#143D18] cursor-pointer"
        >
          <Search className="h-4 w-4" />
          {loading ? 'Searching...' : 'Track Order'}
        </button>
      </form>

      {order && (
        <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-5 sm:p-8 space-y-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div className="min-w-0">
              <p className="text-xs text-[#5A645A]">Order Number</p>
              <h2 className="font-display text-lg sm:text-xl font-bold text-[#143D18] break-all">{order.order_number}</h2>
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge status={order.order_status} />
              <StatusBadge status={order.payment_status} />
            </div>
          </div>

          <OrderTimeline status={order.order_status} />

          <div className="grid sm:grid-cols-2 gap-4 rounded-2xl bg-[#FAF6EE] p-4 text-xs">
            <div>
              <p className="font-bold text-[#143D18]">Delivery Schedule</p>
              <p className="text-[#5A645A] mt-0.5 capitalize">
                {formatDate(order.preferred_delivery_date)} · {order.preferred_delivery_shift} shift
              </p>
            </div>
            <div>
              <p className="font-bold text-[#143D18]">Delivery Address</p>
              <p className="text-[#5A645A] mt-0.5">{order.delivery_address}</p>
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="font-display font-bold text-sm text-[#143D18]">Order Items</h3>
            {(order.items || []).map((item) => (
              <div key={item.id} className="flex items-start justify-between gap-3 text-sm py-1.5 border-b border-gray-100">
                <span className="min-w-0 break-words">
                  {item.product_name} ({formatQuantity(item.quantity, item.unit_type)})
                </span>
                <span className="font-bold text-[#143D18] shrink-0">{formatCurrency(item.line_total)}</span>
              </div>
            ))}
            <div className="flex justify-between text-base font-bold text-[#1B5E20] pt-2">
              <span>Total Amount</span>
              <span>{formatCurrency(order.total_amount)}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
