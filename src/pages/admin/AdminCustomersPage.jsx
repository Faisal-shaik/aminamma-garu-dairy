import { useEffect, useState, useMemo } from 'react';
import { Users, Plus, Search, Eye, Edit2, X, UserCheck, UserX, Trash2 } from 'lucide-react';
import {
  getCustomers,
  saveCustomerProfile,
  setCustomerActiveStatus,
  deleteCustomerAccount,
  getInvoices,
  getPayments,
  getCustomerOutstandingBalance,
} from '../../services/financeService';
import { getCustomerOrders } from '../../services/orderService';
import { getSubscriptions } from '../../services/dairyOpsService';
import { useToast } from '../../context/ToastContext';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { StatusBadge } from '../../components/common/StatusBadge';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { formatCurrency, formatDate } from '../../utils/formatters';

const EMPTY_CUST = {
  id: null,
  full_name: '',
  mobile: '',
  alt_mobile: '',
  email: '',
  customer_type: 'regular',
  house_no: '',
  street: '',
  village: '',
  town: '',
  city: '',
  district: '',
  pincode: '',
  landmark: '',
  notes: '',
  is_active: true,
};

export function AdminCustomersPage() {
  const { toast } = useToast();
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_CUST);

  // Detail modal
  const [selectedCust, setSelectedCust] = useState(null);
  const [custDetails, setCustDetails] = useState(null);
  const [loadingDetails, setLoadingDetails] = useState(false);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletingCustomer, setDeletingCustomer] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [togglingId, setTogglingId] = useState(null);

  const isDeletedCustomer = (c) =>
    Boolean(
      c &&
        c.is_active === false &&
        !c.user_id &&
        c.mobile === 'DELETED' &&
        c.full_name === 'Deleted Customer'
    );

  const loadCustomers = async () => {
    setLoading(true);
    try {
      setCustomers(await getCustomers());
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCustomers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    return customers.filter((c) => {
      const deleted = isDeletedCustomer(c);
      if (typeFilter !== 'all' && c.customer_type !== typeFilter) return false;
      if (statusFilter === 'active' && c.is_active === false) return false;
      if (statusFilter === 'inactive' && (c.is_active !== false || deleted)) return false;
      if (statusFilter === 'deleted' && !deleted) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          c.full_name?.toLowerCase().includes(q) ||
          c.mobile?.includes(q) ||
          c.customer_code?.toLowerCase().includes(q) ||
          c.village?.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [customers, search, typeFilter, statusFilter]);

  const handleToggleActive = async (cust) => {
    if (togglingId) return;
    const nextActive = cust.is_active === false;
    setTogglingId(cust.id);
    try {
      await setCustomerActiveStatus(cust.id, nextActive);
      toast.success(nextActive ? `${cust.full_name} reactivated.` : `${cust.full_name} deactivated.`);
      loadCustomers();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not update customer status.'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeleteCustomer = async () => {
    if (!deleteTarget) return;
    setDeletingCustomer(true);
    try {
      const result = await deleteCustomerAccount(deleteTarget.id);
      toast.success(
        result?.mode === 'anonymized'
          ? `${deleteTarget.full_name} deleted (personal details erased, billing history preserved).`
          : `${deleteTarget.full_name} permanently deleted.`
      );
      if (selectedCust?.id === deleteTarget.id) {
        setSelectedCust(null);
      }
      setDeleteTarget(null);
      loadCustomers();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not delete customer account.'));
    } finally {
      setDeletingCustomer(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (savingCustomer) return;
    setSavingCustomer(true);
    try {
      await saveCustomerProfile(form);
      toast.success(form.id ? 'Customer updated!' : 'Customer added!');
      setShowForm(false);
      setForm(EMPTY_CUST);
      loadCustomers();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save customer profile.'));
    } finally {
      setSavingCustomer(false);
    }
  };

  const openDetails = async (cust) => {
    setSelectedCust(cust);
    setCustDetails(null);
    setLoadingDetails(true);
    try {
      const [orders, subs, bills, pays, balance] = await Promise.all([
        getCustomerOrders(cust.id),
        getSubscriptions({ customerId: cust.id }),
        getInvoices({ customerId: cust.id }),
        getPayments({ customerId: cust.id }),
        getCustomerOutstandingBalance(cust.id),
      ]);
      setCustDetails({ orders, subs, bills, pays, balance });
    } catch (err) {
      setCustDetails(null);
      toast.error(formatDbError(err, 'Could not load customer details.'));
    } finally {
      setLoadingDetails(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">Customers</h1>
          <p className="text-xs sm:text-sm text-[#5A645A]">
            Manage regular, subscription & one-time dairy customers and inspect ledgers.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setForm(EMPTY_CUST);
            setShowForm((v) => !v);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B5E20] px-4 py-2.5 text-xs font-bold text-white cursor-pointer"
        >
          <Plus className="h-4 w-4" /> {showForm ? 'Close' : 'Add Customer'}
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSave} className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/15 p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-[#143D18]">
            {form.id ? 'Edit Customer' : 'Add New Customer'}
          </h2>
          <div className="grid sm:grid-cols-3 gap-3">
            <input
              required
              placeholder="Customer Name *"
              value={form.full_name}
              onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
            <input
              required
              placeholder="Mobile Number *"
              value={form.mobile}
              onChange={(e) => setForm((f) => ({ ...f, mobile: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
            <input
              placeholder="Alt Mobile"
              value={form.alt_mobile}
              onChange={(e) => setForm((f) => ({ ...f, alt_mobile: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
            <input
              type="email"
              placeholder="Email (optional)"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
            <select
              value={form.customer_type}
              onChange={(e) => setForm((f) => ({ ...f, customer_type: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            >
              <option value="regular">Regular Customer</option>
              <option value="subscription">Subscription Customer</option>
              <option value="one_time">One-time Customer</option>
            </select>
            <input
              placeholder="House No"
              value={form.house_no}
              onChange={(e) => setForm((f) => ({ ...f, house_no: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
            <input
              placeholder="Street"
              value={form.street}
              onChange={(e) => setForm((f) => ({ ...f, street: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
            <input
              placeholder="Village"
              value={form.village}
              onChange={(e) => setForm((f) => ({ ...f, village: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
            <input
              placeholder="Town / City"
              value={form.city}
              onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
            <input
              placeholder="District"
              value={form.district}
              onChange={(e) => setForm((f) => ({ ...f, district: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
            <input
              placeholder="Pincode"
              value={form.pincode}
              onChange={(e) => setForm((f) => ({ ...f, pincode: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
            <input
              placeholder="Notes"
              value={form.notes || ''}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#143D18]">
            <input
              type="checkbox"
              checked={form.is_active !== false}
              onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))}
            />
            Active Account (uncheck to deactivate customer access)
          </label>
          <div>
            <button
              type="submit"
              disabled={savingCustomer}
              className="rounded-xl bg-[#1B5E20] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-55 cursor-pointer"
            >
              {savingCustomer ? 'Saving...' : form.id ? 'Update Customer' : 'Save Customer'}
            </button>
          </div>
        </form>
      )}

      <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-6 space-y-4">
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-56">
            <Search className="h-4 w-4 text-[#5A645A] absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, mobile, ID, village..."
              className="w-full rounded-xl border border-gray-200 bg-white pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          >
            <option value="all">All Categories</option>
            <option value="regular">Regular</option>
            <option value="subscription">Subscription</option>
            <option value="one_time">One-time</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="deleted">Deleted</option>
          </select>
        </div>

        {loading ? (
          <LoadingSpinner />
        ) : filtered.length === 0 ? (
          <EmptyState icon={Users} title="No customers found" description="Add customers manually or wait for online registrations." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-gray-200 text-[#5A645A]">
                <tr>
                  <th className="py-2 pr-4">Code</th>
                  <th className="py-2 pr-4">Name</th>
                  <th className="py-2 pr-4">Mobile</th>
                  <th className="py-2 pr-4">Area / City</th>
                  <th className="py-2 pr-4">Type</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Registered</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((c) => {
                  const deleted = isDeletedCustomer(c);
                  return (
                  <tr key={c.id} className={c.is_active === false ? 'bg-red-50/30' : ''}>
                    <td className="py-2.5 pr-4 font-mono text-xs font-bold text-[#2E7D32]">{c.customer_code}</td>
                    <td className="py-2.5 pr-4 font-bold text-[#143D18]">{c.full_name}</td>
                    <td className="py-2.5 pr-4">{c.mobile}</td>
                    <td className="py-2.5 pr-4 text-xs text-[#5A645A]">{[c.village, c.city].filter(Boolean).join(', ') || '—'}</td>
                    <td className="py-2.5 pr-4 capitalize">{c.customer_type?.replace('_', ' ')}</td>
                    <td className="py-2.5 pr-4">
                      <StatusBadge status={deleted ? 'deleted' : c.is_active === false ? 'inactive' : 'active'} />
                    </td>
                    <td className="py-2.5 pr-4 text-xs">{formatDate(c.created_at)}</td>
                    <td className="py-2.5 text-right space-x-1 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openDetails(c)}
                        className="p-1.5 rounded-lg text-[#1B5E20] hover:bg-[#E6F3E6] cursor-pointer"
                        title="View Customer Details"
                        aria-label="View Customer Details"
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                      {!deleted && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setForm({
                                ...EMPTY_CUST,
                                ...Object.fromEntries(
                                  Object.entries(c).map(([k, v]) => [k, v === null ? '' : v])
                                ),
                              });
                              setShowForm(true);
                            }}
                            className="p-1.5 rounded-lg text-gray-600 hover:bg-gray-100 cursor-pointer"
                            title="Edit Customer"
                            aria-label="Edit Customer"
                          >
                            <Edit2 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            disabled={togglingId === c.id}
                            onClick={() => handleToggleActive(c)}
                            className={`p-1.5 rounded-lg disabled:opacity-50 cursor-pointer ${
                              c.is_active === false
                                ? 'text-emerald-700 hover:bg-emerald-50'
                                : 'text-red-600 hover:bg-red-50'
                            }`}
                            title={c.is_active === false ? 'Reactivate Customer' : 'Deactivate Customer'}
                            aria-label={c.is_active === false ? 'Reactivate Customer' : 'Deactivate Customer'}
                          >
                            {c.is_active === false ? <UserCheck className="h-4 w-4" /> : <UserX className="h-4 w-4" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(c)}
                            className="p-1.5 rounded-lg text-red-700 hover:bg-red-50 cursor-pointer"
                            title="Delete Customer Account"
                            aria-label="Delete Customer Account"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Customer 360 Modal */}
      {selectedCust && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between border-b border-gray-100 pb-3">
              <div>
                <p className="font-mono text-xs font-bold text-[#2E7D32]">{selectedCust.customer_code}</p>
                <h2 className="font-display text-2xl font-bold text-[#143D18]">{selectedCust.full_name}</h2>
                <p className="text-xs text-[#5A645A]">
                  {selectedCust.mobile} · {[selectedCust.house_no, selectedCust.street, selectedCust.village, selectedCust.city].filter(Boolean).join(', ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCust(null)}
                aria-label="Close customer details"
                className="p-2 rounded-xl hover:bg-gray-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {loadingDetails || !custDetails ? (
              <LoadingSpinner />
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-2xl bg-[#F2F8F2] p-3">
                    <p className="text-[11px] text-[#5A645A]">Outstanding Balance</p>
                    <p className="font-display text-lg font-bold text-[#1B5E20]">{formatCurrency(custDetails.balance)}</p>
                  </div>
                  <div className="rounded-2xl bg-[#FAF6EE] p-3">
                    <p className="text-[11px] text-[#5A645A]">Orders</p>
                    <p className="font-display text-lg font-bold text-[#143D18]">{custDetails.orders.length}</p>
                  </div>
                  <div className="rounded-2xl bg-[#FAF6EE] p-3">
                    <p className="text-[11px] text-[#5A645A]">Subscriptions</p>
                    <p className="font-display text-lg font-bold text-[#143D18]">{custDetails.subs.length}</p>
                  </div>
                  <div className="rounded-2xl bg-[#FAF6EE] p-3">
                    <p className="text-[11px] text-[#5A645A]">Bills / Payments</p>
                    <p className="font-display text-lg font-bold text-[#143D18]">
                      {custDetails.bills.length} / {custDetails.pays.length}
                    </p>
                  </div>
                </div>

                <div>
                  <h3 className="font-bold text-sm text-[#143D18] mb-2">Subscriptions</h3>
                  {custDetails.subs.length === 0 ? (
                    <p className="text-xs text-[#5A645A]">No subscriptions</p>
                  ) : (
                    custDetails.subs.map((s) => (
                      <div key={s.id} className="flex justify-between text-xs py-1.5 border-b border-gray-100">
                        <span className="capitalize">{s.milk_type} · {s.daily_quantity} L ({s.delivery_shift})</span>
                        <StatusBadge status={s.status} />
                      </div>
                    ))
                  )}
                </div>

                <div>
                  <h3 className="font-bold text-sm text-[#143D18] mb-2">Recent Invoices</h3>
                  {custDetails.bills.length === 0 ? (
                    <p className="text-xs text-[#5A645A]">No invoices</p>
                  ) : (
                    custDetails.bills.map((b) => (
                      <div key={b.id} className="flex justify-between text-xs py-1.5 border-b border-gray-100">
                        <span className="font-mono">{b.invoice_number}</span>
                        <span>Bill: {formatCurrency(b.current_bill_total)} · Due: {formatCurrency(b.outstanding_balance)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Customer Account?"
        message={`Remove login and erase personal data for ${deleteTarget?.full_name || 'this customer'} (${deleteTarget?.customer_code || ''})? Deletion will be blocked if unpaid dues or active orders/deliveries exist. If no order or billing history exists, the profile is permanently removed.`}
        confirmLabel="Delete Account"
        variant="danger"
        loading={deletingCustomer}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteCustomer}
      />
    </div>
  );
}
