import { useMemo, useState } from 'react';
import { Archive, Edit3, Eye, Plus, RotateCcw, Search } from 'lucide-react';
import { formatCurrency, formatDate, formatDbError } from '../../../utils/formatters';
import { getTodayIST } from '../../../utils/istDate';
import { LABOUR_PAYMENT_METHODS, LABOUR_WAGE_TYPES } from '../../../utils/labourHelpers';
import { saveLabourer, setLabourerActiveStatus } from '../../../services/labourService';

export function LabourListTab({ labourers, profileId, onOpenDetails, onRefresh, toast, t }) {
  const today = getTodayIST();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    id: null,
    labour_code: '',
    full_name: '',
    mobile: '',
    address: '',
    joining_date: today,
    job_role: '',
    wage_type: 'daily',
    wage_rate: '',
    overtime_hourly_rate: '0',
    preferred_payment_method: 'cash',
    is_active: true,
    notes: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (labourers || []).filter((l) => {
      if (statusFilter === 'active' && l.is_active === false) return false;
      if (statusFilter === 'inactive' && l.is_active !== false) return false;
      if (q) {
        const hay = `${l.full_name} ${l.labour_code} ${l.mobile} ${l.job_role}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [labourers, search, statusFilter]);

  const openCreate = () => {
    setForm({
      id: null,
      labour_code: '',
      full_name: '',
      mobile: '',
      address: '',
      joining_date: today,
      job_role: '',
      wage_type: 'daily',
      wage_rate: '',
      overtime_hourly_rate: '0',
      preferred_payment_method: 'cash',
      is_active: true,
      notes: '',
    });
    setShowForm(true);
  };

  const openEdit = (l) => {
    setForm({
      id: l.id,
      labour_code: l.labour_code || '',
      full_name: l.full_name || '',
      mobile: l.mobile || '',
      address: l.address || '',
      joining_date: l.joining_date || today,
      job_role: l.job_role || '',
      wage_type: l.wage_type || 'daily',
      wage_rate: String(l.wage_rate ?? ''),
      overtime_hourly_rate: String(l.overtime_hourly_rate ?? 0),
      preferred_payment_method: l.preferred_payment_method || 'cash',
      is_active: l.is_active !== false,
      notes: l.notes || '',
    });
    setShowForm(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await saveLabourer(form, profileId, t);
      toast.success(
        form.id
          ? t?.('labourModule.list.updatedToast') || 'Labour record updated.'
          : t?.('labourModule.list.createdToast') || 'Labourer registered.'
      );
      setShowForm(false);
      onRefresh();
    } catch (err) {
      toast.error(err?.message || formatDbError(err, t?.('labourModule.list.saveFailed') || 'Could not save labourer.'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (l) => {
    try {
      await setLabourerActiveStatus(l.id, l.is_active === false);
      toast.success(
        l.is_active === false
          ? `${l.full_name} ${t?.('labourModule.list.reactivatedSuffix') || 'reactivated.'}`
          : `${l.full_name} ${t?.('labourModule.list.deactivatedSuffix') || 'marked inactive.'}`
      );
      onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, t?.('labourModule.list.statusFailed') || 'Could not update status.'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-auto sm:flex-1 min-w-0 sm:min-w-[220px]">
          <Search className="h-4 w-4 text-[#4A554E] absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t?.('labourModule.list.searchPlaceholder') || 'Search labourer name, mobile, code, job role...'}
            className="w-full rounded-xl border border-[#173D32]/20 pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="flex flex-wrap gap-1 bg-[#F8F5EC] p-1 rounded-xl text-xs">
            {[
              ['active', t?.('labourModule.list.filterActive') || 'Active'],
              ['inactive', t?.('labourModule.list.filterInactive') || 'Inactive'],
              ['all', t?.('labourModule.list.filterAll') || 'All'],
            ].map(([v, lbl]) => (
              <button
                key={v}
                type="button"
                onClick={() => setStatusFilter(v)}
                className={`rounded-lg px-2.5 py-1 font-bold cursor-pointer ${statusFilter === v ? 'bg-[#173D32] text-white' : 'text-[#4A554E]'}`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-4 py-2 text-xs font-bold text-white cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-4 w-4" /> {t?.('labourModule.actions.addLabourer') || 'Add Labourer'}
          </button>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleSave} className="rounded-3xl bg-white border border-[#B8754B]/40 p-5 sm:p-6 space-y-4 shadow-sm">
          <h3 className="font-display text-lg font-bold text-[#102B24]">
            {form.id
              ? `${t?.('labourModule.list.editTitle') || 'Edit Labourer'} (${form.labour_code})`
              : t?.('labourModule.list.createTitle') || 'Register New Labourer'}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="font-bold block mb-1">{t?.('labourModule.list.fields.fullName') || 'Full Name *'}</label>
              <input required value={form.full_name} onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
            </div>
            <div>
              <label className="font-bold block mb-1">{t?.('labourModule.list.fields.mobile') || 'Mobile Number *'}</label>
              <input required value={form.mobile} onChange={(e) => setForm((f) => ({ ...f, mobile: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
            </div>
            <div>
              <label className="font-bold block mb-1">{t?.('labourModule.list.fields.jobRole') || 'Labour Type / Job Role *'}</label>
              <input required value={form.job_role} onChange={(e) => setForm((f) => ({ ...f, job_role: e.target.value }))} placeholder={t?.('labourModule.list.fields.jobRolePlaceholder') || 'e.g. Milker, Feeder, Delivery'} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
            </div>
            <div>
              <label className="font-bold block mb-1">{t?.('labourModule.list.fields.joiningDate') || 'Joining Date *'}</label>
              <input type="date" required value={form.joining_date} onChange={(e) => setForm((f) => ({ ...f, joining_date: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
            </div>
            <div>
              <label className="font-bold block mb-1">{t?.('labourModule.list.fields.wageType') || 'Wage Type *'}</label>
              <select value={form.wage_type} onChange={(e) => setForm((f) => ({ ...f, wage_type: e.target.value }))} className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2">
                {LABOUR_WAGE_TYPES.map((w) => (
                  <option key={w.value} value={w.value}>{t?.(`labourModule.wageTypes.${w.value}`) || w.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-bold block mb-1">
                {form.wage_type === 'daily'
                  ? t?.('labourModule.list.fields.dailyWageRate') || 'Daily Wage (Rs) *'
                  : t?.('labourModule.list.fields.monthlySalaryRate') || 'Monthly Salary (Rs) *'}
              </label>
              <input type="number" step="0.01" min="0" required value={form.wage_rate} onChange={(e) => setForm((f) => ({ ...f, wage_rate: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
            </div>
            <div>
              <label className="font-bold block mb-1">{t?.('labourModule.list.fields.overtimeRate') || 'Overtime Rate / Hour (Rs)'}</label>
              <input type="number" step="0.01" min="0" value={form.overtime_hourly_rate} onChange={(e) => setForm((f) => ({ ...f, overtime_hourly_rate: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
            </div>
            <div>
              <label className="font-bold block mb-1">{t?.('labourModule.list.fields.preferredMethod') || 'Preferred Payment Method *'}</label>
              <select value={form.preferred_payment_method} onChange={(e) => setForm((f) => ({ ...f, preferred_payment_method: e.target.value }))} className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2">
                {LABOUR_PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>{t?.(`labourModule.paymentMethods.${m.value}`) || m.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-bold block mb-1">{t?.('labourModule.list.fields.address') || 'Address'}</label>
              <input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="font-bold block mb-1">{t?.('labourModule.list.fields.notes') || 'Notes'}</label>
              <input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="rounded-xl border border-gray-200 px-4 py-2 text-xs font-bold cursor-pointer">
              {t?.('labourModule.common.cancel') || 'Cancel'}
            </button>
            <button type="submit" disabled={saving} className="rounded-xl bg-[#173D32] px-5 py-2 text-xs font-bold text-white cursor-pointer">
              {saving
                ? t?.('labourModule.common.saving') || 'Saving...'
                : form.id
                ? t?.('labourModule.list.updateBtn') || 'Update Labourer'
                : t?.('labourModule.list.registerBtn') || 'Register Labourer'}
            </button>
          </div>
        </form>
      )}

      <div className="rounded-3xl bg-white border border-[#173D32]/10 p-5 shadow-xs overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-gray-200 text-[#4A554E]">
              <th className="py-2 pr-3">{t?.('labourModule.list.cols.codeName') || 'Code / Name'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.list.cols.role') || 'Role'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.list.cols.mobile') || 'Mobile'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.list.cols.joined') || 'Joined'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.list.cols.wageRate') || 'Wage Rate'}</th>
              <th className="py-2 pr-3">{t?.('labourModule.list.cols.paymentMethod') || 'Payment Method'}</th>
              <th className="py-2 text-right">{t?.('labourModule.list.cols.actions') || 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {filtered.map((l) => (
              <tr key={l.id} className={l.is_active === false ? 'opacity-60 bg-gray-50' : ''}>
                <td className="py-2.5 pr-3">
                  <span className="font-mono text-[11px] font-bold text-[#B8754B]">{l.labour_code}</span>
                  <p className="font-bold text-[#102B24] text-sm">{l.full_name}</p>
                </td>
                <td className="py-2.5 pr-3">{l.job_role}</td>
                <td className="py-2.5 pr-3">{l.mobile}</td>
                <td className="py-2.5 pr-3">{formatDate(l.joining_date)}</td>
                <td className="py-2.5 pr-3 font-semibold">
                  {formatCurrency(l.wage_rate)} / {t?.(`labourModule.wageTypes.${l.wage_type}Short`) || l.wage_type}
                </td>
                <td className="py-2.5 pr-3 uppercase">
                  {t?.(`labourModule.paymentMethods.${l.preferred_payment_method}`) || l.preferred_payment_method.replace(/_/g, ' ')}
                </td>
                <td className="py-2.5 text-right">
                  <div className="inline-flex gap-1.5">
                    <button type="button" onClick={() => onOpenDetails(l.id)} className="inline-flex items-center gap-1 rounded-lg bg-[#173D32] px-2.5 py-1 font-bold text-white cursor-pointer">
                      <Eye className="h-3 w-3" /> {t?.('labourModule.common.details') || 'Details'}
                    </button>
                    <button type="button" onClick={() => openEdit(l)} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 font-semibold cursor-pointer">
                      <Edit3 className="h-3 w-3" /> {t?.('labourModule.common.edit') || 'Edit'}
                    </button>
                    <button type="button" onClick={() => handleToggleActive(l)} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 font-semibold cursor-pointer">
                      {l.is_active === false ? (
                        <><RotateCcw className="h-3 w-3" /> {t?.('labourModule.common.reactivate') || 'Reactivate'}</>
                      ) : (
                        <><Archive className="h-3 w-3" /> {t?.('labourModule.common.deactivate') || 'Deactivate'}</>
                      )}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={7} className="py-8 text-center text-[#4A554E]">{t?.('labourModule.list.empty') || 'No labourers match your search.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
