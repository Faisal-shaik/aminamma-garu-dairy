import { useEffect, useState, useMemo } from 'react';
import { Milk, Plus, Edit2, Trash2, Download } from 'lucide-react';
import { getTodayIST, getWeekStartIST, getMonthStartIST } from '../../utils/istDate';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  getMilkCollections,
  saveMilkCollection,
  deleteMilkCollection,
} from '../../services/dairyOpsService';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { formatDate, exportRowsToCsv, formatDbError } from '../../utils/formatters';
import { generateTableReportPdf } from '../../utils/invoicePdf';

export function AdminCollectionsPage() {
  const { profile } = useAuth();
  const { toast } = useToast();

  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterDate, setFilterDate] = useState('');
  const [filterMilkType, setFilterMilkType] = useState('all');
  const [deleteId, setDeleteId] = useState(null);
  const [deletingCol, setDeletingCol] = useState(false);

  const [form, setForm] = useState({
    id: null,
    collection_date: getTodayIST(),
    shift: 'morning',
    milk_type: 'buffalo',
    quantity_litres: '',
    fat_percentage: '',
    snf_percentage: '',
    quality_remarks: '',
    notes: '',
  });
  const [saving, setSaving] = useState(false);

  const loadRecords = async () => {
    setLoading(true);
    try {
      const data = await getMilkCollections();
      setRecords(data);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRecords();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const todayStr = getTodayIST();
  const weekStartStr = getWeekStartIST();
  const monthStartStr = getMonthStartIST();

  const summaries = useMemo(() => {
    const todayRecs = records.filter((r) => r.collection_date === todayStr);
    return {
      todayTotal: todayRecs.reduce((s, r) => s + Number(r.quantity_litres), 0),
      todayBuffalo: todayRecs.filter((r) => r.milk_type === 'buffalo').reduce((s, r) => s + Number(r.quantity_litres), 0),
      todayCow: todayRecs.filter((r) => r.milk_type === 'cow').reduce((s, r) => s + Number(r.quantity_litres), 0),
      todayMorning: todayRecs.filter((r) => r.shift === 'morning').reduce((s, r) => s + Number(r.quantity_litres), 0),
      todayEvening: todayRecs.filter((r) => r.shift === 'evening').reduce((s, r) => s + Number(r.quantity_litres), 0),
      weeklyTotal: records.filter((r) => r.collection_date >= weekStartStr).reduce((s, r) => s + Number(r.quantity_litres), 0),
      monthlyTotal: records.filter((r) => r.collection_date >= monthStartStr).reduce((s, r) => s + Number(r.quantity_litres), 0),
    };
  }, [records, todayStr, weekStartStr, monthStartStr]);

  const filtered = useMemo(() => {
    return records.filter((r) => {
      if (filterDate && r.collection_date !== filterDate) return false;
      if (filterMilkType !== 'all' && r.milk_type !== filterMilkType) return false;
      return true;
    });
  }, [records, filterDate, filterMilkType]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveMilkCollection(form, profile?.id);
      toast.success(form.id ? 'Collection record updated & inventory synced!' : 'Milk collection recorded & inventory updated!');
      setForm({
        id: null,
        collection_date: todayStr,
        shift: 'morning',
        milk_type: 'buffalo',
        quantity_litres: '',
        fat_percentage: '',
        snf_percentage: '',
        quality_remarks: '',
        notes: '',
      });
      loadRecords();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    exportRowsToCsv(
      `milk-collection-${todayStr}.csv`,
      ['Date', 'Shift', 'Milk Type', 'Litres', 'Fat %', 'SNF %', 'Quality Remarks', 'Notes'],
      filtered.map((r) => [
        r.collection_date,
        r.shift,
        r.milk_type,
        r.quantity_litres,
        r.fat_percentage ?? 'Not tested',
        r.snf_percentage ?? 'Not tested',
        r.quality_remarks || '',
        r.notes || '',
      ])
    );
  };

  const handleExportPdf = () => {
    generateTableReportPdf(
      'Milk Collection Report',
      `Filtered records (${filtered.length})`,
      ['Date', 'Shift', 'Milk Type', 'Qty (L)', 'Fat %', 'SNF %', 'Remarks'],
      filtered.map((r) => [
        formatDate(r.collection_date),
        r.shift,
        r.milk_type,
        Number(r.quantity_litres).toFixed(2),
        r.fat_percentage ?? '—',
        r.snf_percentage ?? '—',
        r.quality_remarks || '—',
      ]),
      `milk-collection-${todayStr}.pdf`
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24]">Daily Milk Collection</h1>
          <p className="text-xs sm:text-sm text-[#4A554E]">
            Record morning & evening milk collected from our buffaloes and cows. Automatically updates stock.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#102B24] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-3.5 py-2 text-xs font-bold text-white cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> PDF
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
        {[
          ['Today Total', `${summaries.todayTotal.toFixed(1)} L`],
          ['Buffalo Today', `${summaries.todayBuffalo.toFixed(1)} L`],
          ['Cow Today', `${summaries.todayCow.toFixed(1)} L`],
          ['Morning Today', `${summaries.todayMorning.toFixed(1)} L`],
          ['Evening Today', `${summaries.todayEvening.toFixed(1)} L`],
          ['This Week', `${summaries.weeklyTotal.toFixed(1)} L`],
          ['This Month', `${summaries.monthlyTotal.toFixed(1)} L`],
        ].map(([label, val]) => (
          <div key={label} className="rounded-2xl bg-[#FFFFFF] border border-[#173D32]/10 p-3.5 min-w-0">
            <p className="text-[11px] font-medium text-[#4A554E]">{label}</p>
            <p className="font-display text-lg font-bold text-[#102B24] mt-0.5">{val}</p>
          </div>
        ))}
      </div>

      {/* Add / Edit Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-6 space-y-4 shadow-xs"
      >
        <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
          <Plus className="h-5 w-5 text-[#173D32]" />
          {form.id ? 'Edit Collection Record' : 'Record New Milk Collection'}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Date *</label>
            <input
              type="date"
              required
              value={form.collection_date}
              onChange={(e) => setForm((f) => ({ ...f, collection_date: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Shift *</label>
            <select
              value={form.shift}
              onChange={(e) => setForm((f) => ({ ...f, shift: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            >
              <option value="morning">Morning</option>
              <option value="evening">Evening</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Milk Type *</label>
            <select
              value={form.milk_type}
              onChange={(e) => setForm((f) => ({ ...f, milk_type: e.target.value }))}
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            >
              <option value="buffalo">Buffalo Milk</option>
              <option value="cow">Cow Milk</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Quantity (Litres) *</label>
            <input
              type="number"
              step="0.1"
              min="0.1"
              required
              value={form.quantity_litres}
              onChange={(e) => setForm((f) => ({ ...f, quantity_litres: e.target.value }))}
              placeholder="e.g. 45"
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Fat % (If tested)</label>
            <input
              type="number"
              step="0.1"
              min="0"
              max="15"
              value={form.fat_percentage}
              onChange={(e) => setForm((f) => ({ ...f, fat_percentage: e.target.value }))}
              placeholder="Optional"
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">SNF % (If tested)</label>
            <input
              type="number"
              step="0.1"
              min="0"
              max="15"
              value={form.snf_percentage}
              onChange={(e) => setForm((f) => ({ ...f, snf_percentage: e.target.value }))}
              placeholder="Optional"
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <input
            type="text"
            value={form.quality_remarks}
            onChange={(e) => setForm((f) => ({ ...f, quality_remarks: e.target.value }))}
            placeholder="Quality remarks (only if tested/observed)"
            className="rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm"
          />
          <input
            type="text"
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            placeholder="Collection notes"
            className="rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm"
          />
        </div>

        <div className="flex gap-2">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#173D32] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#102B24] cursor-pointer"
          >
            {saving ? 'Saving...' : form.id ? 'Update Record' : 'Save Collection'}
          </button>
          {form.id && (
            <button
              type="button"
              onClick={() =>
                setForm({
                  id: null,
                  collection_date: todayStr,
                  shift: 'morning',
                  milk_type: 'buffalo',
                  quantity_litres: '',
                  fat_percentage: '',
                  snf_percentage: '',
                  quality_remarks: '',
                  notes: '',
                })
              }
              className="rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-semibold"
            >
              Cancel Edit
            </button>
          )}
        </div>
      </form>

      {/* Filters & Table */}
      <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="date"
            value={filterDate}
            onChange={(e) => setFilterDate(e.target.value)}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold"
          />
          <select
            value={filterMilkType}
            onChange={(e) => setFilterMilkType(e.target.value)}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold"
          >
            <option value="all">All Milk Types</option>
            <option value="buffalo">Buffalo Milk</option>
            <option value="cow">Cow Milk</option>
          </select>
          {(filterDate || filterMilkType !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setFilterDate('');
                setFilterMilkType('all');
              }}
              className="text-xs font-bold text-[#173D32] hover:underline"
            >
              Clear Filters
            </button>
          )}
        </div>

        {loading ? (
          <LoadingSpinner />
        ) : filtered.length === 0 ? (
          <EmptyState icon={Milk} title="No collection records" description="Record your morning or evening milk collection above." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-gray-200 text-[#4A554E]">
                <tr>
                  <th className="py-2.5 pr-4">Date</th>
                  <th className="py-2.5 pr-4">Shift</th>
                  <th className="py-2.5 pr-4">Milk Type</th>
                  <th className="py-2.5 pr-4">Quantity</th>
                  <th className="py-2.5 pr-4">Fat %</th>
                  <th className="py-2.5 pr-4">SNF %</th>
                  <th className="py-2.5 pr-4">Remarks</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((r) => (
                  <tr key={r.id}>
                    <td className="py-3 pr-4 font-semibold">{formatDate(r.collection_date)}</td>
                    <td className="py-3 pr-4 capitalize">{r.shift}</td>
                    <td className="py-3 pr-4 capitalize font-semibold text-[#102B24]">{r.milk_type}</td>
                    <td className="py-3 pr-4 font-bold text-[#173D32]">{Number(r.quantity_litres).toFixed(2)} L</td>
                    <td className="py-3 pr-4">{r.fat_percentage != null ? `${r.fat_percentage}%` : 'Not tested'}</td>
                    <td className="py-3 pr-4">{r.snf_percentage != null ? `${r.snf_percentage}%` : 'Not tested'}</td>
                    <td className="py-3 pr-4 text-xs text-[#4A554E]">{r.quality_remarks || '—'}</td>
                    <td className="py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          setForm({
                            id: r.id,
                            collection_date: r.collection_date,
                            shift: r.shift,
                            milk_type: r.milk_type,
                            quantity_litres: r.quantity_litres,
                            fat_percentage: r.fat_percentage ?? '',
                            snf_percentage: r.snf_percentage ?? '',
                            quality_remarks: r.quality_remarks || '',
                            notes: r.notes || '',
                          })
                        }
                        className="p-1.5 rounded-lg text-[#173D32] hover:bg-[#DCE7D9] cursor-pointer"
                      >
                        <Edit2 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteId(r.id)}
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete Milk Collection Record"
        message="Deleting this record will also deduct its collected litres from current inventory. Proceed?"
        loading={deletingCol}
        onCancel={() => setDeleteId(null)}
        onConfirm={async () => {
          setDeletingCol(true);
          try {
            await deleteMilkCollection(deleteId);
            toast.success('Collection record deleted');
            setDeleteId(null);
            loadRecords();
          } catch (err) {
            toast.error(formatDbError(err, 'Could not delete collection record.'));
          } finally {
            setDeletingCol(false);
          }
        }}
      />
    </div>
  );
}
