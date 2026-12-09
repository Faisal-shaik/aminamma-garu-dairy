import { useEffect, useState, useMemo } from 'react';
import { Truck, CheckCircle2, SkipForward, Printer, Download, RefreshCw, MessageCircle } from 'lucide-react';
import { getTodayIST } from '../../utils/istDate';
import {
  getDailyDeliveries,
  generateDailyDeliveries,
  markDeliveryStatus,
} from '../../services/dairyOpsService';
import { useToast } from '../../context/ToastContext';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { StatusBadge } from '../../components/common/StatusBadge';
import { formatDeliveryQuantity, exportRowsToCsv, buildWhatsAppUrl, formatDbError } from '../../utils/formatters';
import { generateTableReportPdf } from '../../utils/invoicePdf';

const TERMINAL_DELIVERY_STATUSES = ['delivered', 'skipped', 'cancelled'];

export function AdminDeliveriesPage() {
  const { toast } = useToast();
  const [selectedDate, setSelectedDate] = useState(() => getTodayIST());
  const [shiftFilter, setShiftFilter] = useState('morning');
  const [areaSearch, setAreaSearch] = useState('');
  const [search, setSearch] = useState('');
  const [deliveries, setDeliveries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [updatingId, setUpdatingId] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null);

  const loadDeliveries = async () => {
    setLoading(true);
    try {
      const data = await getDailyDeliveries({
        date: selectedDate,
        shift: shiftFilter,
      });
      setDeliveries(data);
    } catch (err) {
      toast.error(formatDbError(err, 'Could not load deliveries.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDeliveries();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, shiftFilter]);

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const res = await generateDailyDeliveries(selectedDate);
      toast.success(
        `Generated ${res.subscription_deliveries_created} subscription & ${res.order_deliveries_synced} order deliveries.`
      );
      if (res.skipped_insufficient_stock > 0) {
        toast.warning(
          `${res.skipped_insufficient_stock} subscription delivery(ies) skipped due to insufficient stock.`
        );
      }
      loadDeliveries();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not generate daily deliveries.'));
    } finally {
      setGenerating(false);
    }
  };

  const handleStatusChange = async (id, newStatus, confirmed = false) => {
    if (updatingId) return;
    if (!confirmed && (newStatus === 'skipped' || newStatus === 'cancelled')) {
      setConfirmAction({
        id,
        newStatus,
        title: newStatus === 'cancelled' ? 'Cancel Delivery?' : 'Skip Delivery?',
        message: `Mark this delivery as ${newStatus}? This is a final status and restores stock where applicable.`,
      });
      return;
    }
    setUpdatingId(id);
    try {
      await markDeliveryStatus(id, newStatus);
      toast.success(`Marked as ${newStatus.replace(/_/g, ' ')}`);
      setConfirmAction(null);
      loadDeliveries();
    } catch (err) {
      toast.error(formatDbError(err));
    } finally {
      setUpdatingId(null);
    }
  };

  const filtered = useMemo(() => {
    const areaQ = areaSearch.trim().toLowerCase();
    const q = search.trim().toLowerCase();
    return deliveries.filter((d) => {
      if (areaQ && !d.area_name?.toLowerCase().includes(areaQ)) return false;
      if (q) {
        return (
          d.customer_name?.toLowerCase().includes(q) ||
          d.mobile?.toLowerCase().includes(q) ||
          d.delivery_address?.toLowerCase().includes(q) ||
          d.email?.toLowerCase().includes(q) ||
          d.customer_code?.toLowerCase().includes(q) ||
          d.customer_id?.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [deliveries, areaSearch, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24]">Daily Delivery Management</h1>
          <p className="text-xs sm:text-sm text-[#4A554E]">
            Morning & Evening delivery route lists. Skipped/cancelled subscription deliveries are never billed.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={generating}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#B8754B] px-4 py-2 text-xs font-bold text-white hover:bg-[#9E603A] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${generating ? 'animate-spin' : ''}`} />
            Generate Route Sheet
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#102B24] cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" /> Print
          </button>
          <button
            type="button"
            disabled={loading || filtered.length === 0}
            onClick={() =>
              exportRowsToCsv(
                `deliveries-${selectedDate}-${shiftFilter}.csv`,
                ['Customer', 'Mobile', 'Address', 'Area', 'Milk', 'Qty', 'Source', 'Status'],
                filtered.map((d) => [
                  d.customer_name,
                  d.mobile,
                  d.delivery_address,
                  d.area_name || '',
                  d.milk_type,
                  d.quantity,
                  d.source_type,
                  d.delivery_status,
                ])
              )
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#102B24] disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          <button
            type="button"
            disabled={loading || filtered.length === 0}
            onClick={() =>
              generateTableReportPdf(
                `Delivery List (${selectedDate})`,
                `Shift: ${shiftFilter.toUpperCase()}`,
                ['Customer', 'Mobile', 'Area', 'Milk', 'Qty', 'Type', 'Status'],
                filtered.map((d) => [
                  d.customer_name,
                  d.mobile,
                  d.area_name || '—',
                  d.milk_type,
                  Number(d.quantity).toFixed(2),
                  d.source_type,
                  d.delivery_status,
                ]),
                `deliveries-${selectedDate}.pdf`
              )
            }
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> PDF
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 flex flex-wrap items-center gap-3 no-print">
        <input
          type="date"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value)}
          className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold"
        />
        <div className="flex rounded-xl border border-gray-200 bg-white p-1">
          {['morning', 'evening', 'all'].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setShiftFilter(s)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold capitalize cursor-pointer ${
                shiftFilter === s ? 'bg-[#173D32] text-white' : 'text-[#4A554E]'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
        <input
          type="text"
          value={areaSearch}
          onChange={(e) => setAreaSearch(e.target.value)}
          aria-label="Filter deliveries by area"
          placeholder="Filter by area..."
          className="w-full sm:w-auto min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-base sm:text-sm"
        />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search deliveries by customer name, mobile, or address"
          placeholder="Search customer, mobile, ID, or address..."
          className="w-full sm:w-auto sm:flex-1 sm:min-w-48 min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-base sm:text-sm"
        />
      </div>

      {/* Route Table */}
      <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-5">
        {loading ? (
          <LoadingSpinner />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Truck}
            title="No deliveries for this date & shift"
            description="Click 'Generate Route Sheet' above to schedule active subscriptions and orders."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-gray-200 text-[#4A554E]">
                <tr>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Address / Area</th>
                  <th className="py-2 pr-3">Milk & Qty</th>
                  <th className="py-2 pr-3">Shift / Type</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right no-print">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((d) => (
                  <tr key={d.id}>
                    <td className="py-3 pr-3">
                      <p className="font-bold text-[#102B24]">{d.customer_name}</p>
                      <p className="text-xs text-[#4A554E]">{d.mobile}</p>
                    </td>
                    <td className="py-3 pr-3 max-w-xs">
                      <p className="text-xs text-[#292D29]">{d.delivery_address}</p>
                      {d.area_name && (
                        <span className="inline-block mt-0.5 rounded bg-[#DCE7D9] px-2 py-0.5 text-[10px] font-bold text-[#102B24]">
                          {d.area_name}
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      <p className="font-semibold capitalize">{d.milk_type}</p>
                      <p className="text-xs font-bold text-[#173D32]">{formatDeliveryQuantity(d)}</p>
                    </td>
                    <td className="py-3 pr-3 capitalize text-xs">
                      {d.shift} · <span className="font-semibold">{d.source_type}</span>
                    </td>
                    <td className="py-3 pr-3">
                      <StatusBadge status={d.delivery_status} />
                    </td>
                    <td className="py-3 text-right space-x-1 whitespace-nowrap no-print">
                      {!TERMINAL_DELIVERY_STATUSES.includes(d.delivery_status) && (
                        <>
                          <button
                            type="button"
                            disabled={updatingId === d.id}
                            onClick={() => handleStatusChange(d.id, 'delivered')}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#173D32] px-2.5 py-1.5 text-[11px] font-bold text-white disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Delivered
                          </button>
                          <button
                            type="button"
                            disabled={updatingId === d.id}
                            onClick={() => handleStatusChange(d.id, 'skipped')}
                            className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-gray-700 disabled:opacity-50 cursor-pointer"
                          >
                            <SkipForward className="h-3.5 w-3.5" /> Skip
                          </button>
                        </>
                      )}
                      <select
                        aria-label={`Delivery status for ${d.customer_name}`}
                        value={d.delivery_status}
                        disabled={
                          updatingId === d.id || TERMINAL_DELIVERY_STATUSES.includes(d.delivery_status)
                        }
                        onChange={(e) => handleStatusChange(d.id, e.target.value)}
                        className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-[11px] disabled:opacity-60"
                      >
                        <option value="scheduled">Scheduled</option>
                        <option value="packed">Packed</option>
                        <option value="out_for_delivery">Out for Delivery</option>
                        <option value="delivered">Delivered</option>
                        <option value="skipped">Skipped</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                      {d.mobile && d.mobile !== 'DELETED' && (
                        <a
                          href={buildWhatsAppUrl(
                            d.mobile,
                            `Namaste ${d.customer_name}, update from Aminamma Gari Dairy: your ${d.shift} delivery (${formatDeliveryQuantity(d)} ${d.milk_type}) for ${selectedDate} is ${d.delivery_status.replace(/_/g, ' ').toUpperCase()}.`
                          )}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center rounded-lg bg-[#25D366] p-1.5 text-white align-middle"
                          title="Send WhatsApp Delivery Update"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.title}
        message={confirmAction?.message}
        variant="danger"
        loading={Boolean(updatingId)}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => handleStatusChange(confirmAction.id, confirmAction.newStatus, true)}
      />
    </div>
  );
}
