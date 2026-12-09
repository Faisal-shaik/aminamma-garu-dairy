import { useEffect, useState, useMemo } from 'react';
import { Warehouse, AlertTriangle, PlusCircle } from 'lucide-react';
import { getTodayIST } from '../../utils/istDate';
import { getInventoryMovements, recordInventoryAdjustment } from '../../services/dairyOpsService';
import { getProducts } from '../../services/catalogService';
import { useToast } from '../../context/ToastContext';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { formatDate, formatQuantity, formatDbError } from '../../utils/formatters';
import { calculateDailyInventorySummary } from '../../utils/inventorySummary';

export function AdminInventoryPage() {
  const { toast } = useToast();
  const [movements, setMovements] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [selectedDate, setSelectedDate] = useState(getTodayIST());

  const [adjForm, setAdjForm] = useState({
    milk_type: 'buffalo',
    product_id: '',
    movement_type: 'wastage',
    quantity: '',
    shift: 'morning',
    movement_date: getTodayIST(),
    notes: '',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [movs, prods] = await Promise.all([getInventoryMovements(), getProducts()]);
      setMovements(movs);
      setProducts(prods);
    } catch (err) {
      toast.error(formatDbError(err, 'Could not load inventory data.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dailySummary = useMemo(
    () => calculateDailyInventorySummary(movements, products, selectedDate),
    [movements, products, selectedDate]
  );

  const filteredProducts = useMemo(
    () => products.filter((p) => p.milk_type === adjForm.milk_type),
    [products, adjForm.milk_type]
  );

  const handleAdjustment = async (e) => {
    e.preventDefault();
    if (submitting) return;
    if (filteredProducts.length !== 1 && !adjForm.product_id) {
      toast.error('Please select the specific product to adjust.');
      return;
    }
    const rawQty = Number(adjForm.quantity);
    if (!Number.isFinite(rawQty) || rawQty === 0) {
      toast.error('Please enter a valid non-zero quantity.');
      return;
    }
    const signedQty =
      adjForm.movement_type === 'wastage' ? -Math.abs(rawQty) : rawQty;

    setSubmitting(true);
    try {
      await recordInventoryAdjustment({
        milk_type: adjForm.milk_type,
        product_id: adjForm.product_id || filteredProducts[0]?.id || null,
        movement_type: adjForm.movement_type,
        quantity_change: signedQty,
        shift: adjForm.shift,
        movement_date: adjForm.movement_date,
        notes: adjForm.notes,
      });
      toast.success('Inventory movement recorded.');
      setAdjForm((f) => ({ ...f, quantity: '', notes: '' }));
      loadData();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not apply stock movement.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">Milk & Product Inventory</h1>
          <p className="text-xs sm:text-sm text-[#5A645A]">
            Track collected milk, subscription allocations, online order allocations, wastage & remaining stock.
          </p>
        </div>
        <input
          type="date"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value)}
          className="rounded-xl border border-[#1B5E20]/20 bg-white px-3.5 py-2 text-sm font-semibold"
        />
      </div>

      {/* Stock Cards by Milk Type */}
      <div className="grid md:grid-cols-3 gap-5">
        {[
          ['Buffalo Milk', dailySummary.buffalo, 'litre'],
          ['Cow Milk', dailySummary.cow, 'litre'],
          ['Other Dairy Products', dailySummary.other, 'unit'],
        ].map(([title, data, unit]) => (
          <div key={title} className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-5 space-y-3 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#143D18]">{title}</h2>
              {data.liveProductStock <= 10 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                  <AlertTriangle className="h-3 w-3" /> Low Stock
                </span>
              )}
            </div>
            <div className="space-y-1.5 text-xs sm:text-sm">
              <div className="flex justify-between">
                <span className="text-[#5A645A]">Collected ({formatDate(selectedDate)})</span>
                <span className="font-semibold">{data.collected.toFixed(2)} {unit}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#5A645A]">Allocated to Subscriptions</span>
                <span className="font-semibold text-amber-700">-{data.subAlloc.toFixed(2)} {unit}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#5A645A]">Allocated to Online Orders</span>
                <span className="font-semibold text-sky-700">-{data.ordAlloc.toFixed(2)} {unit}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#5A645A]">Wastage</span>
                <span className="font-semibold text-red-600">-{data.wastage.toFixed(2)} {unit}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-gray-100 font-bold text-base">
                <span className="text-[#143D18]">Remaining Live Stock</span>
                <span className="text-[#1B5E20]">{data.liveProductStock.toFixed(2)} {unit}</span>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Record Wastage / Adjustment */}
      <form
        onSubmit={handleAdjustment}
        className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-4 sm:p-6 space-y-4"
      >
        <h2 className="font-display text-lg font-bold text-[#143D18] flex items-center gap-2">
          <PlusCircle className="h-5 w-5 text-[#1B5E20]" />
          Record Milk Wastage or Stock Adjustment
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          <select
            aria-label="Milk type"
            value={adjForm.milk_type}
            onChange={(e) => setAdjForm((f) => ({ ...f, milk_type: e.target.value, product_id: '' }))}
            className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          >
            <option value="buffalo">Buffalo Milk</option>
            <option value="cow">Cow Milk</option>
            <option value="other">Other Dairy</option>
          </select>
          <select
            value={adjForm.product_id || (filteredProducts.length === 1 ? filteredProducts[0].id : '')}
            required={filteredProducts.length !== 1}
            aria-label="Select product for stock adjustment"
            onChange={(e) => setAdjForm((f) => ({ ...f, product_id: e.target.value }))}
            className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          >
            {filteredProducts.length !== 1 && (
              <option value="">
                {filteredProducts.length === 0 ? 'No products for milk type' : 'Select product *'}
              </option>
            )}
            {filteredProducts.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <select
            aria-label="Shift"
            value={adjForm.shift}
            onChange={(e) => setAdjForm((f) => ({ ...f, shift: e.target.value }))}
            className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          >
            <option value="morning">Morning Shift</option>
            <option value="evening">Evening Shift</option>
            <option value="all">All Shifts</option>
          </select>
          <select
            aria-label="Movement type"
            value={adjForm.movement_type}
            onChange={(e) => setAdjForm((f) => ({ ...f, movement_type: e.target.value }))}
            className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          >
            <option value="wastage">Wastage / Spoilage (-)</option>
            <option value="adjustment">Manual Adjustment (+/-)</option>
          </select>
          <input
            type="number"
            step="0.01"
            required
            aria-label="Quantity change"
            placeholder="Quantity (+/-)"
            value={adjForm.quantity}
            onChange={(e) => setAdjForm((f) => ({ ...f, quantity: e.target.value }))}
            className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
          <input
            type="date"
            aria-label="Movement date"
            value={adjForm.movement_date}
            onChange={(e) => setAdjForm((f) => ({ ...f, movement_date: e.target.value }))}
            className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
          <input
            type="text"
            aria-label="Reason or notes"
            placeholder="Reason / Notes"
            value={adjForm.notes}
            onChange={(e) => setAdjForm((f) => ({ ...f, notes: e.target.value }))}
            className="w-full min-w-0 sm:col-span-2 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="rounded-xl bg-[#1B5E20] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#143D18] disabled:opacity-55 cursor-pointer"
        >
          {submitting ? 'Applying...' : 'Apply Stock Movement'}
        </button>
      </form>

      {/* Movement Log */}
      <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-4 sm:p-6">
        <h2 className="font-display text-lg font-bold text-[#143D18] mb-4">Inventory Audit Movements</h2>
        {loading ? (
          <LoadingSpinner />
        ) : movements.length === 0 ? (
          <EmptyState icon={Warehouse} title="No inventory movements yet" description="Collections, orders, and subscription allocations appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-gray-200 text-[#5A645A]">
                <tr>
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Shift</th>
                  <th className="py-2 pr-4">Type</th>
                  <th className="py-2 pr-4">Movement</th>
                  <th className="py-2 pr-4">Change</th>
                  <th className="py-2">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {movements.slice(0, 50).map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 pr-4">{formatDate(m.movement_date)}</td>
                    <td className="py-2.5 pr-4 capitalize">{m.shift}</td>
                    <td className="py-2.5 pr-4 capitalize font-semibold">{m.milk_type}</td>
                    <td className="py-2.5 pr-4 capitalize">{m.movement_type.replace(/_/g, ' ')}</td>
                    <td
                      className={`py-2.5 pr-4 font-bold ${
                        Number(m.quantity_change) >= 0 ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {Number(m.quantity_change) >= 0 ? '+' : ''}
                      {formatQuantity(m.quantity_change, m.products?.unit_type || 'litre')}
                    </td>
                    <td className="py-2.5 text-xs text-[#5A645A]">{m.notes || '—'}</td>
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
