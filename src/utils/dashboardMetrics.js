import { getMonthEndIST, getTodayIST } from './istDate';

/**
 * Computes monthly revenue across one-time orders and finalized/non-voided invoices
 * without double-counting orders already billed on a non-voided invoice.
 */
export function calculateMonthlyRevenue({ orders = [], invoices = [], monthStart, monthEnd }) {
  const effectiveEnd = monthEnd || getMonthEndIST();
  const invoicedOrderIds = new Set();

  for (const inv of invoices) {
    if (!inv || inv.status === 'voided') continue;
    for (const item of inv.invoice_items || []) {
      if (item?.source_type === 'order' && item?.source_id) {
        invoicedOrderIds.add(item.source_id);
      }
    }
  }

  const monthOrdersRev = orders
    .filter((o) => {
      if (!o || !o.created_at || o.order_status === 'cancelled' || invoicedOrderIds.has(o.id)) {
        return false;
      }
      const orderDate = getTodayIST(o.created_at);
      return orderDate >= monthStart && orderDate <= effectiveEnd;
    })
    .reduce((sum, o) => sum + Number(o.total_amount || 0), 0);

  const monthInvoicesRev = invoices
    .filter(
      (i) =>
        i &&
        i.billing_period_end >= monthStart &&
        i.billing_period_end <= effectiveEnd &&
        i.status !== 'voided'
    )
    .reduce((sum, i) => sum + Number(i.current_bill_total || 0), 0);

  return monthOrdersRev + monthInvoicesRev;
}
