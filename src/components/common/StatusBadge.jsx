const STATUS_STYLES = {
  pending: 'bg-amber-100 text-amber-800 border-amber-200',
  pending_approval: 'bg-amber-100 text-amber-800 border-amber-200',
  scheduled: 'bg-sky-100 text-sky-800 border-sky-200',
  accepted: 'bg-sky-100 text-sky-800 border-sky-200',
  preparing: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  packed: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  out_for_delivery: 'bg-purple-100 text-purple-800 border-purple-200',
  delivered: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  active: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  inactive: 'bg-red-100 text-red-800 border-red-200',
  deleted: 'bg-gray-100 text-gray-700 border-gray-300',
  paid: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  partially_paid: 'bg-amber-100 text-amber-800 border-amber-200',
  finalized: 'bg-sky-100 text-sky-800 border-sky-200',
  paused: 'bg-orange-100 text-orange-800 border-orange-200',
  skipped: 'bg-gray-100 text-gray-700 border-gray-200',
  unpaid: 'bg-red-100 text-red-800 border-red-200',
  cancelled: 'bg-red-100 text-red-800 border-red-200',
  voided: 'bg-red-100 text-red-800 border-red-200',
};

export function StatusBadge({ status }) {
  const key = String(status || 'pending').toLowerCase();
  const label = key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const style = STATUS_STYLES[key] || 'bg-gray-100 text-gray-700 border-gray-200';
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style}`}>
      {label}
    </span>
  );
}
