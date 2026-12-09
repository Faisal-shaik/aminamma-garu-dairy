import { supabase, requireSupabase } from '../lib/supabase';
import { getTodayIST } from '../utils/istDate';
import { dedupeCustomers, normalizeCustomerSearchQuery } from '../utils/customerSearch';
import { normalizeSocialBusinessLinks } from '../utils/socialLinks';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// --- Customers & Profiles ---
export function isDeletedCustomerProfile(profile) {
  return Boolean(
    profile &&
      profile.is_active === false &&
      !profile.user_id &&
      profile.mobile === 'DELETED' &&
      profile.full_name === 'Deleted Customer'
  );
}

export function filterSelectableCustomers(list) {
  return (list || []).filter(
    (p) => p && p.is_active !== false && !isDeletedCustomerProfile(p)
  );
}

export async function getCustomers() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('profiles')
    .select('*, roles(name)')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return dedupeCustomers((data || []).filter((p) => p.roles?.name === 'customer'));
}

export async function searchCustomers({
  search = '',
  typeFilter = 'all',
  statusFilter = 'all',
  onlySelectable = false,
  includeDeleted = true,
  page = 1,
  pageSize = 25,
} = {}) {
  if (!supabase) {
    return { rows: [], totalCount: 0, totalPages: 1, page: 1, pageSize };
  }

  const safePageSize = Math.min(100, Math.max(1, Number(pageSize) || 25));
  const safePage = Math.max(1, Number(page) || 1);
  const from = (safePage - 1) * safePageSize;
  const to = from + safePageSize - 1;

  let query = supabase
    .from('profiles')
    .select('*, roles!inner(name)', { count: 'exact' })
    .eq('roles.name', 'customer');

  if (onlySelectable) {
    query = query.eq('is_active', true).neq('mobile', 'DELETED');
  } else {
    if (!includeDeleted) {
      query = query.neq('mobile', 'DELETED');
    }
    if (statusFilter === 'active') {
      query = query.eq('is_active', true);
    } else if (statusFilter === 'inactive') {
      query = query.eq('is_active', false).neq('mobile', 'DELETED');
    } else if (statusFilter === 'deleted') {
      query = query.eq('is_active', false).eq('mobile', 'DELETED').is('user_id', null);
    }
  }

  if (typeFilter && typeFilter !== 'all') {
    query = query.eq('customer_type', typeFilter);
  }

  const cleanTerm = normalizeCustomerSearchQuery(search);
  if (cleanTerm) {
    const pattern = `%${cleanTerm}%`;
    const orFilters = [
      `full_name.ilike.${pattern}`,
      `mobile.ilike.${pattern}`,
      `alt_mobile.ilike.${pattern}`,
      `email.ilike.${pattern}`,
      `customer_code.ilike.${pattern}`,
      `village.ilike.${pattern}`,
    ];
    if (UUID_REGEX.test(cleanTerm)) {
      orFilters.push(`id.eq.${cleanTerm}`);
    }
    query = query.or(orFilters.join(','));
  }

  const { data, count, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to);

  if (error) throw error;

  const rows = dedupeCustomers(data || []);
  const totalCount = Number(count ?? rows.length);
  const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));

  return {
    rows,
    totalCount,
    totalPages,
    page: Math.min(safePage, totalPages),
    pageSize: safePageSize,
  };
}

export async function getCustomerById(customerId) {
  if (!supabase || !customerId) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('*, roles(name)')
    .eq('id', customerId)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

export async function saveCustomerProfile(customer) {
  const sb = requireSupabase();
  const payload = {
    full_name: customer.full_name,
    mobile: customer.mobile,
    alt_mobile: customer.alt_mobile || null,
    email: customer.email || null,
    customer_type: customer.customer_type || 'regular',
    house_no: customer.house_no || null,
    street: customer.street || null,
    village: customer.village || null,
    town: customer.town || null,
    city: customer.city || null,
    district: customer.district || null,
    state: customer.state || 'Andhra Pradesh',
    pincode: customer.pincode || null,
    landmark: customer.landmark || null,
    notes: customer.notes || null,
    is_active: customer.is_active !== undefined ? Boolean(customer.is_active) : true,
  };

  if (customer.id) {
    const { data, error } = await sb
      .from('profiles')
      .update(payload)
      .eq('id', customer.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  const { data: roleRow, error: roleErr } = await sb
    .from('roles')
    .select('id')
    .eq('name', 'customer')
    .single();
  if (roleErr) throw roleErr;

  const { data, error } = await sb
    .from('profiles')
    .insert({
      ...payload,
      role_id: roleRow.id,
      user_id: null,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function setCustomerActiveStatus(customerId, isActive) {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('profiles')
    .update({ is_active: Boolean(isActive) })
    .eq('id', customerId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteCustomerAccount(targetProfileId = null) {
  const sb = requireSupabase();
  const { data: sessionData, error: sessionErr } = await sb.auth.getSession();
  if (sessionErr || !sessionData?.session?.access_token) {
    throw new Error('Your session has expired. Please sign in again.');
  }

  const body = targetProfileId ? { targetProfileId } : {};
  const { data, error } = await sb.functions.invoke('delete-account', {
    body,
    headers: {
      Authorization: `Bearer ${sessionData.session.access_token}`,
    },
  });

  if (error) {
    let message = error.message || 'Could not delete account.';
    if (error.context && typeof error.context.json === 'function') {
      try {
        const res = typeof error.context.clone === 'function' ? error.context.clone() : error.context;
        const errBody = await res.json();
        if (errBody?.error) message = errBody.error;
      } catch {
        // Use fallback error message
      }
    }
    throw new Error(message);
  }

  return data;
}

export async function updateOwnProfile(profileId, updates) {
  if (!profileId) {
    throw new Error('Customer profile is not loaded yet. Please refresh and try again.');
  }
  const fullName = String(updates?.full_name || '').trim();
  const mobile = String(updates?.mobile || '').trim();
  if (!fullName) {
    throw new Error('Full Name is required.');
  }
  if (!mobile) {
    throw new Error('Mobile Number is required.');
  }

  const sb = requireSupabase();
  const { data, error } = await sb
    .from('profiles')
    .update({
      full_name: fullName,
      mobile,
      alt_mobile: updates.alt_mobile?.trim() || null,
      house_no: updates.house_no?.trim() || null,
      street: updates.street?.trim() || null,
      village: updates.village?.trim() || null,
      town: updates.town?.trim() || null,
      city: updates.city?.trim() || null,
      district: updates.district?.trim() || null,
      state: updates.state?.trim() || 'Andhra Pradesh',
      pincode: updates.pincode?.trim() || null,
      landmark: updates.landmark?.trim() || null,
    })
    .eq('id', profileId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function getUnpaidDeliveredOrders() {
  if (!supabase) return [];
  const [{ data, error }, { data: invoicedItems, error: invErr }, { data: ordPays, error: payErr }] =
    await Promise.all([
      supabase
        .from('orders')
        .select('id, order_number, customer_id, customer_name, mobile, total_amount, payment_status, preferred_delivery_date')
        .eq('order_status', 'delivered')
        .neq('payment_status', 'paid')
        .order('created_at', { ascending: false }),
      supabase
        .from('invoice_items')
        .select('source_id, invoices!inner(status)')
        .eq('source_type', 'order')
        .neq('invoices.status', 'voided'),
      supabase
        .from('payments')
        .select('order_id, amount')
        .not('order_id', 'is', null),
    ]);
  if (error) throw error;
  if (invErr) throw invErr;
  if (payErr) throw payErr;

  const billedOrderIds = new Set((invoicedItems || []).map((it) => it.source_id).filter(Boolean));
  const paidByOrder = {};
  for (const p of ordPays || []) {
    paidByOrder[p.order_id] = (paidByOrder[p.order_id] || 0) + Number(p.amount || 0);
  }

  return (data || [])
    .filter((o) => !billedOrderIds.has(o.id))
    .map((o) => {
      const paid = Number((paidByOrder[o.id] || 0).toFixed(2));
      const remaining = Math.max(0, Number((Number(o.total_amount || 0) - paid).toFixed(2)));
      return {
        ...o,
        paid_amount: paid,
        remaining_amount: remaining,
      };
    })
    .filter((o) => o.remaining_amount > 0);
}

export async function getCustomerAddresses(profileId) {
  if (!supabase || !profileId) return [];
  const { data, error } = await supabase
    .from('addresses')
    .select('*')
    .eq('profile_id', profileId)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function saveAddress(addr) {
  const sb = requireSupabase();
  if (addr.is_default && addr.profile_id) {
    const { error: resetErr } = await sb
      .from('addresses')
      .update({ is_default: false })
      .eq('profile_id', addr.profile_id);
    if (resetErr) throw resetErr;
  }
  if (addr.id) {
    const { data, error } = await sb.from('addresses').update(addr).eq('id', addr.id).select().single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb.from('addresses').insert(addr).select().single();
  if (error) throw error;
  return data;
}

export async function deleteAddress(id) {
  const sb = requireSupabase();
  const { error } = await sb.from('addresses').delete().eq('id', id);
  if (error) throw error;
}

// --- Invoices & Billing ---
export async function getInvoices({ customerId, status } = {}) {
  if (!supabase) return [];
  let query = supabase
    .from('invoices')
    .select('*, profiles!invoices_customer_id_fkey(id, full_name, mobile, customer_code, house_no, street, village, town, city, district, pincode), invoice_items(*)')
    .order('created_at', { ascending: false });
  if (customerId) query = query.eq('customer_id', customerId);
  if (status && status !== 'all') query = query.eq('status', status);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function generateCustomerInvoice(payload) {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('generate_customer_invoice', {
    p_customer_id: payload.customerId,
    p_period_start: payload.periodStart,
    p_period_end: payload.periodEnd,
    p_billing_cycle: payload.billingCycle || 'monthly',
    p_delivery_charges: Number(payload.deliveryCharges || 0),
    p_adjustments: Number(payload.adjustments || 0),
    p_notes: payload.notes || null,
  });
  if (error) throw error;
  return data;
}

// --- Payments & Ledger ---
export async function getPayments({ customerId, startDate, endDate } = {}) {
  if (!supabase) return [];
  let query = supabase
    .from('payments')
    .select('*, profiles!payments_customer_id_fkey(id, full_name, mobile, customer_code), invoices(invoice_number)')
    .order('payment_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (customerId) query = query.eq('customer_id', customerId);
  if (startDate) query = query.gte('payment_date', startDate);
  if (endDate) query = query.lte('payment_date', endDate);

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function recordCustomerPayment(payload) {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('record_customer_payment', {
    p_customer_id: payload.customerId,
    p_amount: Number(payload.amount),
    p_payment_method: payload.paymentMethod,
    p_payment_date: payload.paymentDate || getTodayIST(),
    p_invoice_id: payload.invoiceId || null,
    p_order_id: payload.orderId || null,
    p_reference_number: payload.referenceNumber || null,
    p_notes: payload.notes || null,
    p_idempotency_key: payload.idempotencyKey || null,
  });
  if (error) throw error;
  return data;
}

export async function getCustomerLedger(customerId) {
  if (!supabase) return [];
  let query = supabase
    .from('customer_ledger')
    .select('*, profiles!customer_ledger_customer_id_fkey(id, full_name, mobile, customer_code)')
    .order('created_at', { ascending: false });
  if (customerId) query = query.eq('customer_id', customerId);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function getCustomerOutstandingBalance(customerId) {
  if (!supabase || !customerId) return 0;
  const { data, error } = await supabase.rpc('get_customer_balance', {
    p_customer_id: customerId,
  });
  if (error) throw error;
  return Number(data || 0);
}

// --- Dairy Settings ---
export async function updateDairySettings(id, updates) {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('dairy_settings')
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateSocialBusinessLinks(id, links) {
  const sb = requireSupabase();
  const sanitized = normalizeSocialBusinessLinks(links);
  const { data, error } = await sb
    .from('dairy_settings')
    .update({ social_links: sanitized })
    .eq('id', id)
    .select('id, social_links')
    .single();
  if (error) {
    const code = String(error.code || '');
    const msg = String(error.message || '');
    if (code === '42703' || code === 'PGRST204' || /social_links/i.test(msg)) {
      const schemaErr = new Error(
        'Database column dairy_settings.social_links does not exist yet. Approve and run the additive SQL migration first.'
      );
      schemaErr.code = 'MISSING_SOCIAL_LINKS_COLUMN';
      throw schemaErr;
    }
    throw error;
  }
  return data;
}
