import { requireSupabase, supabase } from '../lib/supabase';
import { getTodayIST } from '../utils/istDate';
import { generateLabourPaymentReceiptPdf as generateLabourReceiptPdfFile } from '../utils/invoicePdf';

function createValidationError(key, fallback, t) {
  const translated = typeof t === 'function' ? t(key, fallback) : null;
  const err = new Error(translated || fallback);
  err.translationKey = key;
  return err;
}

export function isLabourMigrationPendingError(err) {
  const msg = String(err?.message || err || '');
  return err?.code === '42P01' || err?.code === 'PGRST205' || /does not exist|schema cache/i.test(msg);
}

export async function getLabourers() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('labourers')
    .select('*')
    .order('is_active', { ascending: false })
    .order('full_name', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function saveLabourer(labourer, profileId, t = null) {
  const payload = {
    labour_code: String(labourer.labour_code || '').trim().toUpperCase(),
    full_name: String(labourer.full_name || '').trim(),
    mobile: String(labourer.mobile || '').trim(),
    address: labourer.address?.trim() || null,
    joining_date: labourer.joining_date || getTodayIST(),
    job_role: String(labourer.job_role || '').trim(),
    wage_type: labourer.wage_type === 'monthly' ? 'monthly' : 'daily',
    wage_rate: Number(labourer.wage_rate || 0),
    overtime_hourly_rate: Number(labourer.overtime_hourly_rate || 0),
    preferred_payment_method: labourer.preferred_payment_method || 'cash',
    is_active: labourer.is_active !== false,
    notes: labourer.notes?.trim() || null,
  };

  if (!payload.full_name || !payload.mobile || !payload.job_role) {
    throw createValidationError(
      'labourModule.errors.labourerFieldsRequired',
      'Labour name, mobile number, and job role are required.',
      t
    );
  }
  if (!Number.isFinite(payload.wage_rate) || payload.wage_rate < 0 || !Number.isFinite(payload.overtime_hourly_rate) || payload.overtime_hourly_rate < 0) {
    throw createValidationError(
      'labourModule.errors.negativeWageRate',
      'Wage rate and overtime hourly rate cannot be negative.',
      t
    );
  }

  const sb = requireSupabase();

  if (labourer.id) {
    const { data, error } = await sb.from('labourers').update(payload).eq('id', labourer.id).select().single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb.from('labourers').insert({ ...payload, created_by: profileId || null }).select().single();
  if (error) throw error;
  return data;
}

export async function setLabourerActiveStatus(labourerId, isActive) {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('labourers')
    .update({ is_active: Boolean(isActive), inactive_at: isActive ? null : new Date().toISOString() })
    .eq('id', labourerId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function getLabourAttendance({ startDate, endDate } = {}) {
  if (!supabase) return [];
  let q = supabase
    .from('labour_attendance')
    .select('*')
    .order('attendance_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (startDate) q = q.gte('attendance_date', startDate);
  if (endDate) q = q.lte('attendance_date', endDate);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function upsertDailyAttendanceEntries(entries, profileId, editReason = '', t = null) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw createValidationError(
      'labourModule.errors.noAttendanceEntries',
      'No attendance entries selected.',
      t
    );
  }
  const normalized = entries.map((entry) => {
    const payload = {
      labourer_id: entry.labourer_id,
      labourer_name_snapshot: entry.labourer_name_snapshot || 'Labourer',
      attendance_date: entry.attendance_date || getTodayIST(),
      status: entry.status,
      check_in_time: entry.check_in_time || null,
      check_out_time: entry.check_out_time || null,
      overtime_hours: Number(entry.overtime_hours || 0),
      wage_type_snapshot: entry.wage_type_snapshot || 'daily',
      wage_rate_snapshot: Number(entry.wage_rate_snapshot || 0),
      overtime_rate_snapshot: Number(entry.overtime_rate_snapshot || 0),
      notes: entry.notes?.trim() || null,
      last_edit_reason: entry.id ? String(editReason || entry.last_edit_reason || '').trim() : null,
    };
    if (!['present', 'half_day', 'paid_leave', 'unpaid_leave', 'absent'].includes(payload.status)) {
      throw createValidationError(
        'labourModule.errors.invalidAttendanceStatus',
        'Invalid attendance status.',
        t
      );
    }
    if (!Number.isFinite(payload.overtime_hours) || payload.overtime_hours < 0 || payload.overtime_hours > 24) {
      throw createValidationError(
        'labourModule.errors.overtimeRange',
        'Overtime hours must be between 0 and 24.',
        t
      );
    }
    if (entry.id && !payload.last_edit_reason) {
      throw createValidationError(
        'labourModule.errors.attendanceEditReasonRequired',
        'An edit reason is required when modifying existing attendance.',
        t
      );
    }
    return { id: entry.id || null, payload };
  });

  const sb = requireSupabase();
  const results = [];
  for (const { id, payload } of normalized) {
    if (id) {
      const { data, error } = await sb.from('labour_attendance').update(payload).eq('id', id).select().single();
      if (error) throw error;
      results.push(data);
    } else {
      const { data, error } = await sb
        .from('labour_attendance')
        .upsert({ ...payload, recorded_by: profileId || null }, { onConflict: 'labourer_id,attendance_date' })
        .select()
        .single();
      if (error) throw error;
      results.push(data);
    }
  }
  return results;
}

export async function getLabourAdjustments({ periodMonth } = {}) {
  if (!supabase) return [];
  let q = supabase
    .from('labour_adjustments')
    .select('*')
    .order('adjustment_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (periodMonth) q = q.eq('period_month', periodMonth);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function recordLabourAdjustment(entry, profileId, t = null) {
  const payload = {
    labourer_id: entry.labourer_id,
    labourer_name_snapshot: entry.labourer_name_snapshot || 'Labourer',
    adjustment_date: entry.adjustment_date || getTodayIST(),
    period_month: entry.period_month || String(entry.adjustment_date || getTodayIST()).slice(0, 7),
    adjustment_type: entry.adjustment_type,
    amount: Number(entry.amount),
    payment_method: entry.adjustment_type === 'advance' ? entry.payment_method || 'cash' : null,
    reference_number: entry.reference_number?.trim() || null,
    reason: String(entry.reason || '').trim(),
  };
  if (!payload.labourer_id || !payload.reason) {
    throw createValidationError(
      'labourModule.errors.adjustmentFieldsRequired',
      'Labourer and reason are required for advances, deductions, and bonuses.',
      t
    );
  }
  if (!Number.isFinite(payload.amount) || payload.amount <= 0) {
    throw createValidationError(
      'labourModule.errors.adjustmentAmountPositive',
      'Adjustment amount must be greater than zero.',
      t
    );
  }
  const sb = requireSupabase();
  const { data, error } = await sb.from('labour_adjustments').insert({ ...payload, recorded_by: profileId || null }).select().single();
  if (error) throw error;
  return data;
}

export async function getLabourPayments({ periodMonth } = {}) {
  if (!supabase) return [];
  let q = supabase
    .from('labour_payments')
    .select('*')
    .order('payment_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (periodMonth) q = q.eq('period_month', periodMonth);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function recordLabourPayment(payment, profileId, t = null) {
  const payload = {
    receipt_number: String(payment.receipt_number || '').trim(),
    labourer_id: payment.labourer_id,
    labourer_name_snapshot: payment.labourer_name_snapshot || 'Labourer',
    payment_date: payment.payment_date || getTodayIST(),
    period_month: payment.period_month || String(payment.payment_date || getTodayIST()).slice(0, 7),
    amount: Number(payment.amount),
    payment_method: payment.payment_method || 'cash',
    reference_number: payment.reference_number?.trim() || null,
    remarks: payment.remarks?.trim() || null,
  };
  if (!payload.labourer_id) {
    throw createValidationError(
      'labourModule.errors.selectLabourerFirst',
      'Select a labourer before recording payment.',
      t
    );
  }
  if (!Number.isFinite(payload.amount) || payload.amount <= 0) {
    throw createValidationError(
      'labourModule.errors.paymentAmountPositive',
      'Payment amount must be greater than zero.',
      t
    );
  }
  const sb = requireSupabase();
  const { data, error } = await sb.from('labour_payments').insert({ ...payload, recorded_by: profileId || null }).select().single();
  if (error) throw error;
  return data;
}

export async function reverseLabourPayment(paymentId, reason, t = null) {
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    throw createValidationError(
      'labourModule.errors.reversalReasonRequired',
      'A reason is required to reverse a labour payment.',
      t
    );
  }
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('labour_payments')
    .update({ is_reversed: true, remarks: `REVERSED: ${cleanReason}` })
    .eq('id', paymentId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function getLabourAuditLogs(labourerId = null) {
  if (!supabase) return [];
  let q = supabase.from('labour_audit_log').select('*').order('edited_at', { ascending: false }).limit(150);
  if (labourerId) q = q.eq('labourer_id', labourerId);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

/**
 * Generates an official PDF wage/salary payment receipt for a labourer payout
 * via the shared PDF/download utility.
 */
export async function generateLabourPaymentReceiptPdf(payment, labourer, settings, labels = {}) {
  return generateLabourReceiptPdfFile(payment, labourer, settings, labels);
}
