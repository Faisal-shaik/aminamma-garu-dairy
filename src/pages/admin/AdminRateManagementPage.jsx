import { useEffect, useState } from 'react';
import { Gauge, Calculator } from 'lucide-react';
import { getTodayIST } from '../../utils/istDate';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { getMilkRateCharts, saveMilkRateChart } from '../../services/dairyOpsService';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { calculateQualityMilkRate, formatCurrency, formatDate, formatDbError } from '../../utils/formatters';

export function AdminRateManagementPage() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const [charts, setCharts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const createDefaultForm = () => ({
    id: null,
    milk_type: 'buffalo',
    pricing_mode: 'fat_snf_based',
    base_rate: '70',
    min_fat: '6.0',
    max_fat: '10.0',
    fat_multiplier: '5.0',
    min_snf: '8.5',
    max_snf: '10.5',
    snf_multiplier: '3.0',
    formula_description: 'Base Rate + ((Fat - MinFat) * FatMultiplier) + ((SNF - MinSNF) * SNFMultiplier)',
    effective_date: getTodayIST(),
    is_active: true,
  });

  const [form, setForm] = useState(createDefaultForm);

  // Preview inputs
  const [testFat, setTestFat] = useState('7.0');
  const [testSnf, setTestSnf] = useState('9.0');

  const previewRate = calculateQualityMilkRate({
    pricingMode: form.pricing_mode,
    baseRate: form.base_rate,
    fat: testFat,
    snf: testSnf,
    minFat: form.min_fat,
    fatMultiplier: form.fat_multiplier,
    minSnf: form.min_snf,
    snfMultiplier: form.snf_multiplier,
  });

  const loadCharts = async () => {
    setLoading(true);
    try {
      setCharts(await getMilkRateCharts());
    } catch (err) {
      toast.error(formatDbError(err, 'Could not load milk rate charts.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCharts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (Number(form.base_rate) < 0) {
      toast.error('Base rate cannot be negative.');
      return;
    }
    setSaving(true);
    try {
      await saveMilkRateChart(form, profile?.id);
      toast.success(
        form.id
          ? 'Quality-based rate chart updated! Historical invoices remain unchanged.'
          : 'Quality-based rate chart saved! Historical invoices remain unchanged.'
      );
      setForm(createDefaultForm());
      loadCharts();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save rate chart.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">
          Fat & SNF Quality-Based Rate Management
        </h1>
        <p className="text-xs sm:text-sm text-[#5A645A]">
          Configure Fixed, Fat-based, or Fat + SNF pricing formulas. Preview calculated rates before saving.
        </p>
      </div>

      <div className="grid lg:grid-cols-3 gap-6 items-start">
        <form
          onSubmit={handleSave}
          className="lg:col-span-2 rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-6 space-y-4"
        >
          <h2 className="font-display text-lg font-bold text-[#143D18]">Configure Pricing Formula</h2>
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Milk Type</label>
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
              <label className="block text-xs font-semibold mb-1">Pricing Mode</label>
              <select
                value={form.pricing_mode}
                onChange={(e) => setForm((f) => ({ ...f, pricing_mode: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              >
                <option value="fixed">Fixed Price per Litre</option>
                <option value="fat_based">Fat-Based Pricing</option>
                <option value="fat_snf_based">Fat + SNF-Based Pricing</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Effective Date</label>
              <input
                type="date"
                value={form.effective_date}
                onChange={(e) => setForm((f) => ({ ...f, effective_date: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Base Rate (₹ / L)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={form.base_rate}
                onChange={(e) => setForm((f) => ({ ...f, base_rate: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              />
            </div>
            {form.pricing_mode !== 'fixed' && (
              <>
                <div>
                  <label className="block text-xs font-semibold mb-1">Base Min Fat %</label>
                  <input
                    type="number"
                    step="0.1"
                    value={form.min_fat}
                    onChange={(e) => setForm((f) => ({ ...f, min_fat: e.target.value }))}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">₹ per 1% Fat Diff</label>
                  <input
                    type="number"
                    step="0.5"
                    value={form.fat_multiplier}
                    onChange={(e) => setForm((f) => ({ ...f, fat_multiplier: e.target.value }))}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
                  />
                </div>
              </>
            )}
            {form.pricing_mode === 'fat_snf_based' && (
              <>
                <div>
                  <label className="block text-xs font-semibold mb-1">Base Min SNF %</label>
                  <input
                    type="number"
                    step="0.1"
                    value={form.min_snf}
                    onChange={(e) => setForm((f) => ({ ...f, min_snf: e.target.value }))}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">₹ per 1% SNF Diff</label>
                  <input
                    type="number"
                    step="0.5"
                    value={form.snf_multiplier}
                    onChange={(e) => setForm((f) => ({ ...f, snf_multiplier: e.target.value }))}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
                  />
                </div>
              </>
            )}
          </div>

          <input
            type="text"
            value={form.formula_description}
            onChange={(e) => setForm((f) => ({ ...f, formula_description: e.target.value }))}
            placeholder="Formula notes"
            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />

          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#1B5E20] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#143D18] disabled:opacity-55 cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Rate Chart'}
          </button>
        </form>

        {/* Live Rate Calculator Preview */}
        <div className="rounded-3xl bg-[#143D18] text-white p-6 space-y-4">
          <h3 className="font-display text-lg font-bold text-[#F6C945] flex items-center gap-2">
            <Calculator className="h-5 w-5" />
            Live Rate Preview
          </h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-emerald-100 mb-1">Sample Fat %</label>
              <input
                type="number"
                step="0.1"
                value={testFat}
                onChange={(e) => setTestFat(e.target.value)}
                className="w-full rounded-xl bg-white/10 border border-white/20 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-emerald-100 mb-1">Sample SNF %</label>
              <input
                type="number"
                step="0.1"
                value={testSnf}
                onChange={(e) => setTestSnf(e.target.value)}
                className="w-full rounded-xl bg-white/10 border border-white/20 px-3 py-2 text-sm text-white"
              />
            </div>
          </div>
          <div className="rounded-2xl bg-white/10 p-4 text-center">
            <p className="text-xs text-emerald-100">Calculated Rate / Litre</p>
            <p className="font-display text-3xl font-bold text-[#F6C945] mt-1">
              {formatCurrency(previewRate)}
            </p>
          </div>
        </div>
      </div>

      {/* Saved Charts */}
      <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-6">
        <h2 className="font-display text-lg font-bold text-[#143D18] mb-3">Saved Rate Charts</h2>
        {loading ? (
          <LoadingSpinner />
        ) : charts.length === 0 ? (
          <EmptyState icon={Gauge} title="No rate charts saved yet" description="Save a fixed or quality-based rate chart above." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-gray-200 text-[#5A645A]">
                <tr>
                  <th className="py-2 pr-4">Effective Date</th>
                  <th className="py-2 pr-4">Milk Type</th>
                  <th className="py-2 pr-4">Mode</th>
                  <th className="py-2 pr-4">Base Rate</th>
                  <th className="py-2 pr-4">Fat Rule</th>
                  <th className="py-2 pr-4">SNF Rule</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {charts.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2.5 pr-4 font-semibold">{formatDate(c.effective_date)}</td>
                    <td className="py-2.5 pr-4 capitalize">{c.milk_type}</td>
                    <td className="py-2.5 pr-4">{c.pricing_mode.replace(/_/g, ' ')}</td>
                    <td className="py-2.5 pr-4 font-bold text-[#1B5E20]">{formatCurrency(c.base_rate)}</td>
                    <td className="py-2.5 pr-4">Min {c.min_fat}% (×{c.fat_multiplier})</td>
                    <td className="py-2.5 pr-4">Min {c.min_snf}% (×{c.snf_multiplier})</td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          c.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'
                        }`}
                      >
                        {c.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-2.5">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setForm({
                              id: c.id,
                              milk_type: c.milk_type,
                              pricing_mode: c.pricing_mode,
                              base_rate: String(c.base_rate ?? '0'),
                              min_fat: String(c.min_fat ?? '0'),
                              max_fat: String(c.max_fat ?? '0'),
                              fat_multiplier: String(c.fat_multiplier ?? '0'),
                              min_snf: String(c.min_snf ?? '0'),
                              max_snf: String(c.max_snf ?? '0'),
                              snf_multiplier: String(c.snf_multiplier ?? '0'),
                              formula_description: c.formula_description || '',
                              effective_date: c.effective_date || getTodayIST(),
                              is_active: Boolean(c.is_active),
                            })
                          }
                          className="rounded-lg border border-[#1B5E20]/20 px-2.5 py-1 text-xs font-semibold text-[#143D18] hover:bg-[#E6F3E6]/50 cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await saveMilkRateChart({ ...c, is_active: !c.is_active }, profile?.id);
                              toast.success(c.is_active ? 'Rate chart deactivated.' : 'Rate chart activated.');
                              loadCharts();
                            } catch (err) {
                              toast.error(formatDbError(err, 'Could not update rate chart status.'));
                            }
                          }}
                          className="rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-semibold text-[#5A645A] hover:bg-gray-50 cursor-pointer"
                        >
                          {c.is_active ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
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
