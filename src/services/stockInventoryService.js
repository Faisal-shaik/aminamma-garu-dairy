import { requireSupabase, supabase } from '../lib/supabase';
import { getTodayIST } from '../utils/istDate';
import { normalizeStockCode } from '../utils/stockInventoryHelpers';

export function isStockMigrationPendingError(err) {
  const msg = String(err?.message || err || '');
  return (
    err?.code === '42P01' ||
    err?.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(msg)
  );
}

// ---------------------------------------------------------------------------
// 1. Categories & Units
// ---------------------------------------------------------------------------
export async function getStockCategories() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('stock_categories')
    .select('*')
    .order('is_system', { ascending: false })
    .order('name', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function saveStockCategory(category, profileId) {
  const sb = requireSupabase();
  const payload = {
    name: String(category.name || '').trim(),
    description: category.description?.trim() || null,
    is_active: category.is_active !== false,
  };
  if (!payload.name) {
    throw new Error('Category name is required.');
  }
  if (category.id) {
    const { data, error } = await sb
      .from('stock_categories')
      .update(payload)
      .eq('id', category.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb
    .from('stock_categories')
    .insert({ ...payload, is_system: false, created_by: profileId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function getStockUnits() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('stock_units')
    .select('*')
    .order('is_predefined', { ascending: false })
    .order('name', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function saveStockUnit(unit, profileId) {
  const sb = requireSupabase();
  const payload = {
    code: String(unit.code || '').trim(),
    name: String(unit.name || unit.code || '').trim(),
    is_active: unit.is_active !== false,
  };
  if (!payload.code || !payload.name) {
    throw new Error('Unit code and name are required.');
  }
  if (unit.id) {
    const { data, error } = await sb
      .from('stock_units')
      .update(payload)
      .eq('id', unit.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb
    .from('stock_units')
    .insert({ ...payload, is_predefined: false, created_by: profileId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------------------
// 2. Stock Items & Archive/Reactivate
// ---------------------------------------------------------------------------
export async function getStockItems() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('stock_items')
    .select('*')
    .order('is_active', { ascending: false })
    .order('name', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function saveStockItem(item, profileId) {
  const sb = requireSupabase();
  const payload = {
    stock_code: item.stock_code?.trim() ? normalizeStockCode(item.stock_code) : '',
    name: String(item.name || '').trim(),
    category_id: item.category_id || null,
    category_name: String(item.category_name || '').trim(),
    description: item.description?.trim() || null,
    base_unit: String(item.base_unit || '').trim(),
    opening_quantity: Number(item.opening_quantity || 0),
    opening_rate: Number(item.opening_rate || 0),
    min_alert_quantity: Number(item.min_alert_quantity || 0),
    storage_location: item.storage_location?.trim() || null,
    supplier_name: item.supplier_name?.trim() || null,
    supplier_contact: item.supplier_contact?.trim() || null,
    is_active: item.is_active !== false,
    notes: item.notes?.trim() || null,
  };

  if (!payload.name || !payload.category_name || !payload.base_unit) {
    throw new Error('Stock item name, category, and base unit are required.');
  }
  if (
    !Number.isFinite(payload.opening_quantity) || payload.opening_quantity < 0 ||
    !Number.isFinite(payload.opening_rate) || payload.opening_rate < 0 ||
    !Number.isFinite(payload.min_alert_quantity) || payload.min_alert_quantity < 0
  ) {
    throw new Error('Opening quantity, opening rate, and minimum alert quantity cannot be negative.');
  }

  if (item.id) {
    const { data, error } = await sb
      .from('stock_items')
      .update(payload)
      .eq('id', item.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  const { data, error } = await sb
    .from('stock_items')
    .insert({ ...payload, created_by: profileId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function setStockItemArchiveStatus(itemId, isActive) {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('stock_items')
    .update({
      is_active: Boolean(isActive),
      archived_at: isActive ? null : new Date().toISOString(),
    })
    .eq('id', itemId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------------------
// 3. Explicit Custom Unit Conversions
// ---------------------------------------------------------------------------
export async function getStockConversions() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('stock_unit_conversions')
    .select('*')
    .order('from_unit', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function saveStockConversion(conv, profileId) {
  const sb = requireSupabase();
  const payload = {
    stock_item_id: conv.stock_item_id,
    from_unit: String(conv.from_unit || '').trim(),
    to_unit: String(conv.to_unit || '').trim(),
    conversion_factor: Number(conv.conversion_factor),
    notes: conv.notes?.trim() || null,
    is_active: conv.is_active !== false,
  };
  if (!payload.stock_item_id || !payload.from_unit || !payload.to_unit) {
    throw new Error('Stock item, source unit, and target base unit are required.');
  }
  if (payload.from_unit.toLowerCase() === payload.to_unit.toLowerCase()) {
    throw new Error('Source unit must differ from base unit.');
  }
  if (!Number.isFinite(payload.conversion_factor) || payload.conversion_factor <= 0) {
    throw new Error('Conversion factor must be greater than zero.');
  }
  if (conv.id) {
    const { data, error } = await sb
      .from('stock_unit_conversions')
      .update(payload)
      .eq('id', conv.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb
    .from('stock_unit_conversions')
    .insert({ ...payload, created_by: profileId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteStockConversion(convId) {
  const sb = requireSupabase();
  const { error } = await sb.from('stock_unit_conversions').delete().eq('id', convId);
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// 4. Stock Purchases & Private Invoice Attachment Storage
// ---------------------------------------------------------------------------
const ALLOWED_INVOICE_MIMES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
];
const MAX_INVOICE_BYTES = 5 * 1024 * 1024;

export async function uploadStockInvoiceAttachment(file) {
  if (!file) throw new Error('No invoice file selected.');
  const rawExt = (file.name || '').includes('.')
    ? file.name.split('.').pop()?.toLowerCase()
    : '';
  const allowedExtToMime = {
    pdf: 'application/pdf',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };
  if (file.type && !ALLOWED_INVOICE_MIMES.includes(file.type)) {
    throw new Error('Only PDF, JPG, PNG, and WebP files are allowed for invoices.');
  }
  if (!rawExt || !allowedExtToMime[rawExt]) {
    throw new Error('Only PDF, JPG, PNG, and WebP file extensions are allowed for invoices.');
  }
  if (Number(file.size || 0) <= 0 || Number(file.size || 0) > MAX_INVOICE_BYTES) {
    throw new Error('Invoice attachment must be between 1 byte and 5 MB.');
  }
  const sb = requireSupabase();
  const objectPath = `purchases/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${rawExt}`;
  const { error } = await sb.storage
    .from('stock-invoices')
    .upload(objectPath, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || allowedExtToMime[rawExt],
    });
  if (error) throw error;
  return { path: objectPath, originalName: file.name || objectPath };
}

export async function getStockInvoiceSignedUrl(objectPath) {
  if (!objectPath) return null;
  if (/^https?:\/\//i.test(objectPath)) return objectPath;
  const sb = requireSupabase();
  const { data, error } = await sb.storage
    .from('stock-invoices')
    .createSignedUrl(objectPath, 300);
  if (error) throw error;
  return data?.signedUrl || null;
}

export async function getStockPurchases({ startDate, endDate } = {}) {
  if (!supabase) return [];
  let q = supabase
    .from('stock_purchases')
    .select('*')
    .order('purchase_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (startDate) q = q.gte('purchase_date', startDate);
  if (endDate) q = q.lte('purchase_date', endDate);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function recordStockPurchase(purchase, profileId) {
  const sb = requireSupabase();
  const payload = {
    stock_item_id: purchase.stock_item_id,
    stock_item_name_snapshot: purchase.stock_item_name_snapshot || 'Stock Item',
    purchase_date: purchase.purchase_date || getTodayIST(),
    supplier_name: String(purchase.supplier_name || '').trim(),
    invoice_number: purchase.invoice_number?.trim() || null,
    quantity_entered: Number(purchase.quantity_entered),
    unit_entered: String(purchase.unit_entered || '').trim(),
    conversion_factor_used: Number(purchase.conversion_factor_used || 1),
    quantity_base: Number(purchase.quantity_base),
    base_unit_snapshot: String(purchase.base_unit_snapshot || purchase.unit_entered || '').trim(),
    price_per_entered_unit: Number(purchase.price_per_entered_unit || 0),
    additional_expenses: Number(purchase.additional_expenses || 0),
    payment_status: purchase.payment_status || 'paid',
    amount_paid: Number(purchase.amount_paid || 0),
    invoice_attachment_url: purchase.invoice_attachment_url?.trim() || null,
    invoice_attachment_name: purchase.invoice_attachment_name?.trim() || null,
    notes: purchase.notes?.trim() || null,
    last_edit_reason: purchase.id ? purchase.last_edit_reason?.trim() || 'Updated by admin' : null,
  };

  if (purchase.id) {
    const { data, error } = await sb
      .from('stock_purchases')
      .update(payload)
      .eq('id', purchase.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  const { data, error } = await sb
    .from('stock_purchases')
    .insert({ ...payload, recorded_by: profileId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------------------
// 5. Daily Stock Usage (Multiple entries/day, audited edits)
// ---------------------------------------------------------------------------
export async function getStockDailyUsage({ startDate, endDate } = {}) {
  if (!supabase) return [];
  let q = supabase
    .from('stock_daily_usage')
    .select('*')
    .order('usage_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (startDate) q = q.gte('usage_date', startDate);
  if (endDate) q = q.lte('usage_date', endDate);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function recordStockUsage(usage, profileId) {
  const sb = requireSupabase();
  const payload = {
    stock_item_id: usage.stock_item_id,
    stock_item_name_snapshot: usage.stock_item_name_snapshot || 'Stock Item',
    usage_date: usage.usage_date || getTodayIST(),
    quantity_entered: Number(usage.quantity_entered),
    unit_entered: String(usage.unit_entered || '').trim(),
    conversion_factor_used: Number(usage.conversion_factor_used || 1),
    quantity_base: Number(usage.quantity_base),
    base_unit_snapshot: String(usage.base_unit_snapshot || usage.unit_entered || '').trim(),
    purpose: String(usage.purpose || '').trim(),
    used_where: String(usage.used_where || '').trim(),
    recorded_by_name: usage.recorded_by_name?.trim() || 'Admin',
    notes: usage.notes?.trim() || null,
    last_edit_reason: usage.id ? usage.last_edit_reason?.trim() || 'Usage entry updated' : null,
  };

  if (usage.id) {
    if (!usage.last_edit_reason?.trim()) {
      throw new Error('An edit reason is required to modify an existing usage record.');
    }
    const { data, error } = await sb
      .from('stock_daily_usage')
      .update(payload)
      .eq('id', usage.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  const { data, error } = await sb
    .from('stock_daily_usage')
    .insert({ ...payload, recorded_by: profileId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------------------
// 6. Wastage, Adjustments, Returns & Reversals (No History Deletion)
// ---------------------------------------------------------------------------
export async function getStockWastageAdjustments({ startDate, endDate } = {}) {
  if (!supabase) return [];
  let q = supabase
    .from('stock_wastage_adjustments')
    .select('*')
    .order('transaction_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (startDate) q = q.gte('transaction_date', startDate);
  if (endDate) q = q.lte('transaction_date', endDate);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function recordStockWastageOrAdjustment(entry, profileId) {
  const sb = requireSupabase();
  const payload = {
    stock_item_id: entry.stock_item_id,
    stock_item_name_snapshot: entry.stock_item_name_snapshot || 'Stock Item',
    transaction_date: entry.transaction_date || getTodayIST(),
    transaction_type: entry.transaction_type,
    quantity_entered: Number(entry.quantity_entered),
    unit_entered: String(entry.unit_entered || '').trim(),
    conversion_factor_used: Number(entry.conversion_factor_used || 1),
    quantity_base: Number(entry.quantity_base),
    base_unit_snapshot: String(entry.base_unit_snapshot || entry.unit_entered || '').trim(),
    reason: String(entry.reason || '').trim(),
    allow_negative_override:
      entry.transaction_type === 'negative_adjustment' && Boolean(entry.allow_negative_override),
    related_transaction_id: entry.related_transaction_id || null,
    recorded_by_name: entry.recorded_by_name?.trim() || 'Admin',
    notes: entry.notes?.trim() || null,
  };

  if (!payload.reason) {
    throw new Error('A reason is required for wastage and stock adjustments.');
  }

  const { data, error } = await sb
    .from('stock_wastage_adjustments')
    .insert({ ...payload, recorded_by: profileId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function getStockTransactionAudits(stockItemId = null) {
  if (!supabase) return [];
  let q = supabase
    .from('stock_transaction_audit')
    .select('*')
    .order('edited_at', { ascending: false })
    .limit(150);
  if (stockItemId) q = q.eq('stock_item_id', stockItemId);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}
