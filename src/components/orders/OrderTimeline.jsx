import { CheckCircle2, Clock, Package, Truck, XCircle, ClipboardCheck } from 'lucide-react';

const STEPS = [
  { key: 'pending', label: 'Pending', icon: Clock },
  { key: 'accepted', label: 'Accepted', icon: ClipboardCheck },
  { key: 'preparing', label: 'Preparing', icon: Package },
  { key: 'out_for_delivery', label: 'Out for Delivery', icon: Truck },
  { key: 'delivered', label: 'Delivered', icon: CheckCircle2 },
];

export function OrderTimeline({ status }) {
  if (status === 'cancelled') {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-4 flex items-center gap-3 text-red-800">
        <XCircle className="h-6 w-6 shrink-0" />
        <div>
          <p className="font-bold text-sm">Order Cancelled</p>
          <p className="text-xs text-red-700">This order was cancelled and reserved stock has been released.</p>
        </div>
      </div>
    );
  }

  const currentIdx = Math.max(
    0,
    STEPS.findIndex((s) => s.key === status)
  );

  return (
    <div className="w-full py-2 overflow-x-auto">
      <div className="grid grid-cols-5 gap-1.5 sm:gap-2 min-w-[300px]">
        {STEPS.map((step, idx) => {
          const Icon = step.icon;
          const completed = idx <= currentIdx;
          const isCurrent = idx === currentIdx;
          return (
            <div key={step.key} className="flex flex-col items-center text-center relative min-w-0">
              <div
                className={`h-8 w-8 sm:h-10 sm:w-10 rounded-full flex items-center justify-center border-2 transition ${
                  completed
                    ? 'bg-[#173D32] border-[#173D32] text-white'
                    : 'bg-white border-gray-200 text-gray-400'
                } ${isCurrent ? 'ring-4 ring-[#B8754B]/40' : ''}`}
              >
                <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
              </div>
              <span
                className={`mt-1.5 text-[10px] sm:text-xs font-semibold leading-tight break-words ${
                  completed ? 'text-[#102B24]' : 'text-gray-400'
                }`}
              >
                {step.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
