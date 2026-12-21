import { requireSupabase, supabase } from '../lib/supabase';
import { getTodayIST } from '../utils/istDate';
import { normalizeBuffaloNumber } from '../utils/milkInventoryHelpers';

export function isMigrationPendingError(err) {
  const msg = String(err?.message || err || '');
  return (
    err?.code === '42P01' ||
    err?.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(msg)
  );
}

// ---------------------------------------------------------------------------
// 1. Buffaloes
// ---------------------------------------------------------------------------
export async function getBuffaloes() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('buffaloes')
    .select('*')
    .order('is_active', { ascending: false })
    .order('buffalo_number', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function saveBuffalo(buffalo, profileId) {
  const sb = requireSupabase();
  const payload = {
    buffalo_number: normalizeBuffaloNumber(buffalo.buffalo_number),
    buffalo_name: buffalo.buffalo_name?.trim() || null,
    breed: buffalo.breed?.trim() || 'Murrah',
    date_of_birth: buffalo.date_of_birth || null,
    approx_age_months:
      buffalo.approx_age_months !== '' && buffalo.approx_age_months !== null && buffalo.approx_age_months !== undefined
        ? Number(buffalo.approx_age_months)
        : null,
    date_acquired: buffalo.date_acquired || null,
    purchase_price:
      buffalo.purchase_price !== '' && buffalo.purchase_price !== null && buffalo.purchase_price !== undefined
        ? Number(buffalo.purchase_price)
        : null,
    health_status: buffalo.health_status || 'healthy',
    general_notes: buffalo.general_notes?.trim() || null,
    photo_url: buffalo.photo_url?.trim() || null,
    is_active: buffalo.is_active !== false,
    archived_at: buffalo.is_active === false ? buffalo.archived_at || new Date().toISOString() : null,
  };

  if (buffalo.id) {
    const { data, error } = await sb
      .from('buffaloes')
      .update(payload)
      .eq('id', buffalo.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  const { data, error } = await sb
    .from('buffaloes')
    .insert({ ...payload, created_by: profileId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function setBuffaloArchiveStatus(buffaloId, isActive) {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('buffaloes')
    .update({
      is_active: Boolean(isActive),
      archived_at: isActive ? null : new Date().toISOString(),
    })
    .eq('id', buffaloId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------------------
// 2. Batches & Assignments
// ---------------------------------------------------------------------------
export async function getBuffaloBatches() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('buffalo_batches')
    .select('*')
    .order('is_active', { ascending: false })
    .order('name', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function getBuffaloBatchMembers() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('buffalo_batch_members')
    .select('*, buffalo_batches(id, name, is_active), buffaloes(id, buffalo_number, buffalo_name, is_active)')
    .order('is_current', { ascending: false })
    .order('assigned_from', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function saveBuffaloBatch(batch, profileId) {
  const sb = requireSupabase();
  const payload = {
    name: String(batch.name || '').trim(),
    description: batch.description?.trim() || null,
    is_active: batch.is_active !== false,
  };
  if (batch.id) {
    const { data, error } = await sb
      .from('buffalo_batches')
      .update(payload)
      .eq('id', batch.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb
    .from('buffalo_batches')
    .insert({ ...payload, created_by: profileId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function assignBuffaloToBatch(buffaloId, batchId, effectiveDate = getTodayIST(), notes = null) {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('assign_buffalo_to_batch', {
    p_buffalo_id: buffaloId,
    p_batch_id: batchId || null,
    p_effective_date: effectiveDate,
    p_notes: notes,
  });
  if (error) throw error;
  return data;
}

export async function safelyRemoveOrArchiveBatch(batchId, hardDelete = false) {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('safely_delete_or_archive_batch', {
    p_batch_id: batchId,
    p_hard_delete: Boolean(hardDelete),
  });
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------------------
// 3. Health & Vaccination Records
// ---------------------------------------------------------------------------
export async function getBuffaloHealthRecords(buffaloId = null) {
  if (!supabase) return [];
  let q = supabase
    .from('buffalo_health_records')
    .select('*')
    .order('record_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (buffaloId) q = q.eq('buffalo_id', buffaloId);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function saveBuffaloHealthRecord(record, profileId) {
  const sb = requireSupabase();
  const payload = {
    buffalo_id: record.buffalo_id,
    record_date: record.record_date || getTodayIST(),
    record_type: record.record_type || 'checkup',
    title: String(record.title || '').trim(),
    symptoms: record.symptoms?.trim() || null,
    treatment_given: record.treatment_given?.trim() || null,
    veterinarian_name: record.veterinarian_name?.trim() || null,
    veterinarian_contact: record.veterinarian_contact?.trim() || null,
    notes: record.notes?.trim() || null,
    recorded_by: profileId || null,
  };
  if (record.id) {
    const { data, error } = await sb
      .from('buffalo_health_records')
      .update(payload)
      .eq('id', record.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb.from('buffalo_health_records').insert(payload).select().single();
  if (error) throw error;
  return data;
}

export async function getBuffaloVaccinations(buffaloId = null) {
  if (!supabase) return [];
  let q = supabase
    .from('buffalo_vaccinations')
    .select('*')
    .order('vaccination_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (buffaloId) q = q.eq('buffalo_id', buffaloId);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function saveBuffaloVaccination(record, profileId) {
  const sb = requireSupabase();
  const payload = {
    buffalo_id: record.buffalo_id,
    vaccine_name: String(record.vaccine_name || '').trim(),
    vaccination_date: record.vaccination_date,
    vaccination_time: record.vaccination_time || null,
    next_due_date: record.next_due_date || null,
    veterinarian_name: record.veterinarian_name?.trim() || null,
    veterinarian_contact: record.veterinarian_contact?.trim() || null,
    notes: record.notes?.trim() || null,
    recorded_by: profileId || null,
  };
  if (record.id) {
    const { data, error } = await sb
      .from('buffalo_vaccinations')
      .update(payload)
      .eq('id', record.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb.from('buffalo_vaccinations').insert(payload).select().single();
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------------------
// 4. Daily Buffalo Milk Collection & Audit History
// ---------------------------------------------------------------------------
export async function getBuffaloMilkCollections({ startDate, endDate } = {}) {
  if (!supabase) return [];
  let q = supabase
    .from('buffalo_milk_collections')
    .select('*')
    .order('collection_date', { ascending: false })
    .order('shift', { ascending: true })
    .order('created_at', { ascending: false });
  if (startDate) q = q.gte('collection_date', startDate);
  if (endDate) q = q.lte('collection_date', endDate);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function saveBuffaloMilkCollection(entry, profileId) {
  const sb = requireSupabase();
  const payload = {
    collection_date: entry.collection_date,
    shift: entry.shift,
    buffalo_id: entry.buffalo_id,
    batch_id: entry.batch_id || null,
    batch_name_snapshot: entry.batch_name_snapshot || null,
    quantity_litres: Number(Number(entry.quantity_litres).toFixed(3)),
    collection_time: entry.collection_time || null,
    notes: entry.notes?.trim() || null,
    last_edit_reason: entry.id ? entry.last_edit_reason?.trim() || 'Corrected by admin' : null,
  };

  if (entry.id) {
    const { data, error } = await sb
      .from('buffalo_milk_collections')
      .update(payload)
      .eq('id', entry.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  const { data, error } = await sb
    .from('buffalo_milk_collections')
    .insert({ ...payload, recorded_by: profileId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function saveBulkBuffaloMilkCollections(entries, profileId) {
  const sb = requireSupabase();
  const inserts = [];
  const updates = [];

  for (const item of entries) {
    const row = {
      collection_date: item.collection_date,
      shift: item.shift,
      buffalo_id: item.buffalo_id,
      batch_id: item.batch_id || null,
      batch_name_snapshot: item.batch_name_snapshot || null,
      quantity_litres: Number(Number(item.quantity_litres).toFixed(3)),
      collection_time: item.collection_time || null,
      notes: item.notes?.trim() || null,
    };
    if (item.existingId) {
      updates.push({
        id: item.existingId,
        row: {
          ...row,
          last_edit_reason: item.last_edit_reason?.trim() || 'Bulk shift correction',
        },
      });
    } else {
      inserts.push({ ...row, recorded_by: profileId || null });
    }
  }

  const results = [];
  if (inserts.length > 0) {
    const { data, error } = await sb
      .from('buffalo_milk_collections')
      .insert(inserts)
      .select();
    if (error) throw error;
    results.push(...(data || []));
  }
  for (const upd of updates) {
    const { data, error } = await sb
      .from('buffalo_milk_collections')
      .update(upd.row)
      .eq('id', upd.id)
      .select()
      .single();
    if (error) throw error;
    results.push(data);
  }
  return results;
}

export async function getMilkCollectionEditAudits(collectionId = null) {
  if (!supabase) return [];
  let q = supabase
    .from('milk_collection_edits_audit')
    .select('*')
    .order('edited_at', { ascending: false })
    .limit(100);
  if (collectionId) q = q.eq('collection_id', collectionId);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

// ---------------------------------------------------------------------------
// 5. Milk Distribution & Custom Destinations
// ---------------------------------------------------------------------------
export async function getMilkDistributionDestinations() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('milk_distribution_destinations')
    .select('*')
    .order('is_system', { ascending: false })
    .order('name', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function saveMilkDistributionDestination(dest, profileId) {
  const sb = requireSupabase();
  const payload = {
    name: String(dest.name || '').trim(),
    category: dest.category || 'custom',
    is_active: dest.is_active !== false,
  };
  if (dest.id) {
    const { data, error } = await sb
      .from('milk_distribution_destinations')
      .update(payload)
      .eq('id', dest.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb
    .from('milk_distribution_destinations')
    .insert({ ...payload, is_system: false, created_by: profileId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function getMilkDistributions({ startDate, endDate } = {}) {
  if (!supabase) return [];
  let q = supabase
    .from('milk_distribution')
    .select('*')
    .order('distribution_date', { ascending: false })
    .order('shift', { ascending: true })
    .order('created_at', { ascending: false });
  if (startDate) q = q.gte('distribution_date', startDate);
  if (endDate) q = q.lte('distribution_date', endDate);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function saveMilkDistribution(entry, profileId) {
  const sb = requireSupabase();
  const payload = {
    distribution_date: entry.distribution_date,
    shift: entry.shift,
    destination_id: entry.destination_id,
    destination_name_snapshot: entry.destination_name_snapshot,
    quantity_litres: Number(Number(entry.quantity_litres).toFixed(3)),
    distribution_time: entry.distribution_time || null,
    notes: entry.notes?.trim() || null,
    last_edit_reason: entry.id ? entry.last_edit_reason?.trim() || 'Corrected by admin' : null,
  };
  if (entry.id) {
    const { data, error } = await sb
      .from('milk_distribution')
      .update(payload)
      .eq('id', entry.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb
    .from('milk_distribution')
    .insert({ ...payload, recorded_by: profileId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function getMilkDistributionAudits() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('milk_distribution_audit')
    .select('*')
    .order('edited_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data || [];
}
