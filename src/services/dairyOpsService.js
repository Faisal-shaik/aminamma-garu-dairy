import { supabase, requireSupabase } from '../lib/supabase';
import { getTodayIST } from '../utils/istDate';

// --- Milk Collections ---
export async function getMilkCollections({ startDate, endDate, milkType, shift } = {}) {
  if (!supabase) return [];
  let query = supabase
    .from('milk_collections')
    .select('*')
    .order('collection_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (startDate) query = query.gte('collection_date', startDate);
  if (endDate) query = query.lte('collection_date', endDate);
  if (milkType && milkType !== 'all') query = query.eq('milk_type', milkType);
  if (shift && shift !== 'all') query = query.eq('shift', shift);

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function saveMilkCollection(record, recordedByProfileId) {
  const sb = requireSupabase();
  const payload = {
    collection_date: record.collection_date,
    shift: record.shift,
    milk_type: record.milk_type,
    quantity_litres: Number(record.quantity_litres),
    fat_percentage: record.fat_percentage !== '' && record.fat_percentage !== null ? Number(record.fat_percentage) : null,
    snf_percentage: record.snf_percentage !== '' && record.snf_percentage !== null ? Number(record.snf_percentage) : null,
    quality_remarks: record.quality_remarks || null,
    notes: record.notes || null,
    recorded_by: recordedByProfileId || null,
  };

  if (record.id) {
    const { data, error } = await sb
      .from('milk_collections')
      .update(payload)
      .eq('id', record.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb.from('milk_collections').insert(payload).select().single();
  if (error) throw error;
  return data;
}

export async function deleteMilkCollection(id) {
  const sb = requireSupabase();
  const { error } = await sb.from('milk_collections').delete().eq('id', id);
  if (error) throw error;
}

// --- Inventory Movements ---
export async function getInventoryMovements({ startDate, endDate, milkType } = {}) {
  if (!supabase) return [];
  let query = supabase
    .from('inventory_movements')
    .select('*, products(name, unit_type)')
    .order('movement_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (startDate) query = query.gte('movement_date', startDate);
  if (endDate) query = query.lte('movement_date', endDate);
  if (milkType && milkType !== 'all') query = query.eq('milk_type', milkType);

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function recordInventoryAdjustment(payload) {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('record_inventory_adjustment', {
    p_milk_type: payload.milk_type,
    p_product_id: payload.product_id || null,
    p_movement_type: payload.movement_type,
    p_quantity_change: Number(payload.quantity_change),
    p_shift: payload.shift || 'all',
    p_movement_date: payload.movement_date,
    p_notes: payload.notes || null,
  });
  if (error) throw error;
  return data;
}

// --- Fat/SNF Rate Charts ---
export async function getMilkRateCharts() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('milk_rate_charts')
    .select('*')
    .order('effective_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function saveMilkRateChart(chart, profileId) {
  const sb = requireSupabase();
  const payload = {
    milk_type: chart.milk_type,
    pricing_mode: chart.pricing_mode,
    base_rate: Number(chart.base_rate),
    min_fat: Number(chart.min_fat || 0),
    max_fat: Number(chart.max_fat || 12),
    fat_multiplier: Number(chart.fat_multiplier || 0),
    min_snf: Number(chart.min_snf || 0),
    max_snf: Number(chart.max_snf || 12),
    snf_multiplier: Number(chart.snf_multiplier || 0),
    formula_description: chart.formula_description || null,
    effective_date: chart.effective_date,
    is_active: Boolean(chart.is_active),
    created_by: profileId || null,
  };
  if (chart.id) {
    const { data, error } = await sb.from('milk_rate_charts').update(payload).eq('id', chart.id).select().single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb.from('milk_rate_charts').insert(payload).select().single();
  if (error) throw error;
  return data;
}

// --- Subscriptions ---
export async function getSubscriptions({ customerId, status } = {}) {
  if (!supabase) return [];
  let query = supabase
    .from('subscriptions')
    .select('*, profiles(id, full_name, mobile, customer_code), products(id, name, price_per_unit)')
    .order('created_at', { ascending: false });
  if (customerId) query = query.eq('customer_id', customerId);
  if (status && status !== 'all') query = query.eq('status', status);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function createSubscription(sub) {
  const sb = requireSupabase();
  const { data, error } = await sb.from('subscriptions').insert(sub).select().single();
  if (error) throw error;
  return data;
}

export async function getSubscriptionHistory(subscriptionId) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('subscription_history')
    .select('*, profiles(full_name)')
    .eq('subscription_id', subscriptionId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function updateSubscriptionState(payload) {
  const sb = requireSupabase();
  const { error } = await sb.rpc('update_subscription_state', {
    p_subscription_id: payload.subscriptionId,
    p_action: payload.action,
    p_effective_date: payload.effectiveDate || getTodayIST(),
    p_new_quantity: payload.newQuantity ? Number(payload.newQuantity) : null,
    p_new_address: payload.newAddress || null,
    p_paused_until: payload.pausedUntil || null,
    p_notes: payload.notes || null,
  });
  if (error) throw error;
}

export async function getSubscriptionDeliveries({ customerId, startDate, endDate } = {}) {
  if (!supabase) return [];
  let query = supabase
    .from('subscription_deliveries')
    .select('*')
    .order('delivery_date', { ascending: false })
    .order('shift', { ascending: true });
  if (customerId) query = query.eq('customer_id', customerId);
  if (startDate) query = query.gte('delivery_date', startDate);
  if (endDate) query = query.lte('delivery_date', endDate);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

// --- Daily Deliveries ---
export async function generateDailyDeliveries(targetDate) {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('generate_daily_deliveries', {
    p_target_date: targetDate || getTodayIST(),
  });
  if (error) throw error;
  return data;
}

export async function getDailyDeliveries({ date, startDate, endDate, shift, status, area } = {}) {
  if (!supabase) return [];
  let query = supabase
    .from('delivery_records')
    .select('*')
    .order('delivery_date', { ascending: false })
    .order('shift', { ascending: true })
    .order('customer_name', { ascending: true });

  if (date) query = query.eq('delivery_date', date);
  if (startDate) query = query.gte('delivery_date', startDate);
  if (endDate) query = query.lte('delivery_date', endDate);
  if (shift && shift !== 'all') query = query.eq('shift', shift);
  if (status && status !== 'all') query = query.eq('delivery_status', status);
  if (area) query = query.ilike('area_name', `%${area}%`);

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function markDeliveryStatus(deliveryRecordId, newStatus, remarks = null) {
  const sb = requireSupabase();
  const { error } = await sb.rpc('mark_delivery_status', {
    p_delivery_record_id: deliveryRecordId,
    p_new_status: newStatus,
    p_remarks: remarks,
  });
  if (error) throw error;
}
