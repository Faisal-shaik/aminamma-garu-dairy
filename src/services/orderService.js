import { supabase, requireSupabase } from '../lib/supabase';

export async function placeOrder(payload) {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('place_order', {
    p_idempotency_key: payload.idempotencyKey,
    p_items: payload.items.map((item) => ({
      product_id: item.product_id,
      quantity: Number(item.quantity),
    })),
    p_customer_name: payload.customer_name,
    p_mobile: payload.mobile,
    p_alt_mobile: payload.alt_mobile || null,
    p_house_no: payload.house_no,
    p_street: payload.street,
    p_village: payload.village || null,
    p_town: payload.town || null,
    p_city: payload.city,
    p_district: payload.district,
    p_state: payload.state || 'Andhra Pradesh',
    p_pincode: payload.pincode,
    p_landmark: payload.landmark || null,
    p_delivery_instructions: payload.delivery_instructions || null,
    p_delivery_address: payload.delivery_address,
    p_google_maps_url: payload.google_maps_url || null,
    p_preferred_delivery_date: payload.preferred_delivery_date,
    p_preferred_delivery_shift: payload.preferred_delivery_shift,
    p_payment_method: payload.payment_method,
  });
  if (error) throw error;
  return data;
}

export async function lookupGuestOrder(orderNumber, lookupToken) {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('lookup_guest_order', {
    p_order_number: orderNumber,
    p_lookup_token: lookupToken,
  });
  if (error) throw error;
  return data;
}

export async function getCustomerOrders(customerProfileId) {
  if (!supabase || !customerProfileId) return [];
  const { data, error } = await supabase
    .from('orders')
    .select('*, order_items(*)')
    .eq('customer_id', customerProfileId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function getAdminOrders({ status, date } = {}) {
  if (!supabase) return [];
  let query = supabase
    .from('orders')
    .select('*, order_items(*)')
    .order('created_at', { ascending: false });
  if (status && status !== 'all') {
    query = query.eq('order_status', status);
  }
  if (date) {
    query = query.eq('preferred_delivery_date', date);
  }
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function updateOrderStatus(orderId, newStatus, note = null) {
  const sb = requireSupabase();
  const { error } = await sb.rpc('update_order_status', {
    p_order_id: orderId,
    p_new_status: newStatus,
    p_note: note,
  });
  if (error) throw error;
}
