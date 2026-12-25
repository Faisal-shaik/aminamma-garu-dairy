-- ============================================================================
-- Migration 021 (Prepared): Labour Management Module (Admin-Only)
-- Aminamma Gari Dairy
-- (Sequenced as 021 following applied migrations 001–018 and 020)
--
-- SAFETY & PRIVILEGE GUARANTEES:
--   * Strictly additive; does NOT alter or drop existing tables (001–020).
--   * Wrapped in BEGIN ... COMMIT for atomic execution.
--   * Revokes ALL privileges (including TRUNCATE, TRIGGER, REFERENCES, MAINTAIN)
--     from PUBLIC, anon, authenticated, AND service_role before granting exact
--     least-privilege permissions:
--       - 4 operational tables (labourers, labour_attendance, labour_adjustments,
--         labour_payments): authenticated SELECT, INSERT, UPDATE only (no DELETE);
--         service_role SELECT, INSERT, UPDATE, DELETE only.
--       - labour_audit_log: authenticated SELECT only; service_role SELECT, INSERT only.
--       - Both sequences: USAGE only for authenticated & service_role.
--       - All 6 SECURITY DEFINER trigger functions: EXECUTE for service_role only,
--         search_path pinned to (pg_catalog, public, pg_temp).
--   * Prevents duplicate attendance for (labourer_id, attendance_date).
--   * Attendance statuses: present (1.0 day), paid_leave (1.0 day),
--     half_day (0.5 day), unpaid_leave (0.0 day), absent (0.0 day).
--   * Protects immutable financial fields on labour_adjustments and labour_payments,
--     prevents deletion of financial/attendance history, and appends immutable
--     audit logs without losing historical editor IDs.
--   * Zero fake labourer, attendance, or payroll records are inserted.
-- ============================================================================

BEGIN;

CREATE SEQUENCE IF NOT EXISTS public.labour_code_seq START 1001;
CREATE SEQUENCE IF NOT EXISTS public.labour_payment_receipt_seq START 1001;

-- ----------------------------------------------------------------------------
-- 1. Labourers Registry
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.labourers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  labour_code TEXT NOT NULL CONSTRAINT chk_labourer_code_nonempty CHECK (BTRIM(labour_code) <> ''),
  full_name TEXT NOT NULL CONSTRAINT chk_labourer_name_nonempty CHECK (BTRIM(full_name) <> ''),
  mobile TEXT NOT NULL CONSTRAINT chk_labourer_mobile_nonempty CHECK (BTRIM(mobile) <> ''),
  address TEXT,
  joining_date DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::DATE),
  job_role TEXT NOT NULL CONSTRAINT chk_labourer_role_nonempty CHECK (BTRIM(job_role) <> ''),
  wage_type TEXT NOT NULL CHECK (wage_type IN ('daily', 'monthly')),
  wage_rate NUMERIC(12, 2) NOT NULL CHECK (wage_rate >= 0),
  overtime_hourly_rate NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (overtime_hourly_rate >= 0),
  preferred_payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (
    preferred_payment_method IN ('cash', 'upi', 'bank_transfer')
  ),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  inactive_at TIMESTAMPTZ,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_labourers_code_normalized
  ON public.labourers (UPPER(BTRIM(labour_code)));

CREATE INDEX IF NOT EXISTS idx_labourers_active_name
  ON public.labourers (is_active, full_name);

CREATE OR REPLACE FUNCTION public.assign_default_labour_code()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NULLIF(BTRIM(COALESCE(NEW.labour_code, '')), '') IS NULL THEN
    NEW.labour_code := 'LBR-' || LPAD(nextval('public.labour_code_seq')::TEXT, 4, '0');
  ELSE
    NEW.labour_code := UPPER(BTRIM(NEW.labour_code));
  END IF;
  NEW.full_name := BTRIM(NEW.full_name);
  NEW.mobile := BTRIM(NEW.mobile);
  NEW.job_role := BTRIM(NEW.job_role);
  IF NEW.is_active = FALSE AND NEW.inactive_at IS NULL THEN
    NEW.inactive_at := NOW();
  ELSIF NEW.is_active = TRUE THEN
    NEW.inactive_at := NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := COALESCE(public.current_profile_id(), NEW.created_by);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_labourers_default_code ON public.labourers;
CREATE TRIGGER trg_labourers_default_code
  BEFORE INSERT OR UPDATE ON public.labourers
  FOR EACH ROW EXECUTE FUNCTION public.assign_default_labour_code();

DROP TRIGGER IF EXISTS trg_labourers_updated_at ON public.labourers;
CREATE TRIGGER trg_labourers_updated_at
  BEFORE UPDATE ON public.labourers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Daily Labour Attendance (Paid/Unpaid Leave + Overtime + Unique Day Rule)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.labour_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  labourer_id UUID NOT NULL REFERENCES public.labourers(id) ON DELETE RESTRICT,
  labourer_name_snapshot TEXT NOT NULL,
  attendance_date DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::DATE),
  status TEXT NOT NULL CHECK (status IN ('present', 'half_day', 'paid_leave', 'unpaid_leave', 'absent')),
  check_in_time TIME,
  check_out_time TIME,
  overtime_hours NUMERIC(6, 2) NOT NULL DEFAULT 0 CHECK (overtime_hours >= 0 AND overtime_hours <= 24),
  wage_type_snapshot TEXT NOT NULL CHECK (wage_type_snapshot IN ('daily', 'monthly')),
  wage_rate_snapshot NUMERIC(12, 2) NOT NULL CHECK (wage_rate_snapshot >= 0),
  overtime_rate_snapshot NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (overtime_rate_snapshot >= 0),
  calculated_base_wage NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (calculated_base_wage >= 0),
  calculated_overtime_pay NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (calculated_overtime_pay >= 0),
  notes TEXT,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_edit_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_labour_attendance_labourer_date UNIQUE (labourer_id, attendance_date)
);

CREATE INDEX IF NOT EXISTS idx_labour_attendance_date
  ON public.labour_attendance (attendance_date DESC, labourer_id);

DROP TRIGGER IF EXISTS trg_labour_attendance_updated_at ON public.labour_attendance;
CREATE TRIGGER trg_labour_attendance_updated_at
  BEFORE UPDATE ON public.labour_attendance
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.prepare_labour_attendance_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_name TEXT;
  v_wage_type TEXT;
  v_wage_rate NUMERIC(12, 2);
  v_ot_rate NUMERIC(10, 2);
  v_active BOOLEAN;
  v_days_in_month INT;
  v_multiplier NUMERIC(6, 4);
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.recorded_by IS NOT NULL
     AND NEW.recorded_by IS NULL
     AND (to_jsonb(NEW) - 'recorded_by' - 'updated_at') = (to_jsonb(OLD) - 'recorded_by' - 'updated_at') THEN
    RETURN NEW;
  END IF;

  SELECT full_name, wage_type, wage_rate, overtime_hourly_rate, is_active
  INTO v_name, v_wage_type, v_wage_rate, v_ot_rate, v_active
  FROM public.labourers
  WHERE id = NEW.labourer_id;

  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Invalid labourer reference (%): labourer does not exist.', NEW.labourer_id;
  END IF;

  IF TG_OP = 'INSERT' AND v_active = FALSE THEN
    RAISE EXCEPTION 'Labourer "%" is inactive. Reactivate them before recording new attendance.', v_name;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.labourer_id IS NOT DISTINCT FROM OLD.labourer_id THEN
    v_wage_type := OLD.wage_type_snapshot;
    v_wage_rate := OLD.wage_rate_snapshot;
    v_ot_rate := OLD.overtime_rate_snapshot;
    NEW.labourer_name_snapshot := OLD.labourer_name_snapshot;
  ELSE
    NEW.labourer_name_snapshot := v_name;
  END IF;

  NEW.wage_type_snapshot := v_wage_type;
  NEW.wage_rate_snapshot := v_wage_rate;
  NEW.overtime_rate_snapshot := v_ot_rate;

  -- Paid leave counts as 1.0 paid day; unpaid leave and absent count as 0.0
  v_multiplier := CASE NEW.status
    WHEN 'present' THEN 1.0
    WHEN 'paid_leave' THEN 1.0
    WHEN 'half_day' THEN 0.5
    WHEN 'unpaid_leave' THEN 0.0
    WHEN 'absent' THEN 0.0
    ELSE 0.0
  END;

  IF v_wage_type = 'daily' THEN
    NEW.calculated_base_wage := ROUND(v_wage_rate * v_multiplier, 2);
  ELSE
    v_days_in_month := EXTRACT(DAY FROM (DATE_TRUNC('month', NEW.attendance_date::TIMESTAMP) + INTERVAL '1 month - 1 day'))::INT;
    NEW.calculated_base_wage := ROUND((v_wage_rate / GREATEST(v_days_in_month, 1)) * v_multiplier, 2);
  END IF;

  NEW.calculated_overtime_pay := ROUND(COALESCE(NEW.overtime_hours, 0) * v_ot_rate, 2);

  IF TG_OP = 'INSERT' THEN
    NEW.recorded_by := COALESCE(public.current_profile_id(), NEW.recorded_by);
  ELSIF NEW.recorded_by IS NULL THEN
    NEW.recorded_by := OLD.recorded_by;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_labour_attendance_prepare ON public.labour_attendance;
CREATE TRIGGER trg_labour_attendance_prepare
  BEFORE INSERT OR UPDATE ON public.labour_attendance
  FOR EACH ROW EXECUTE FUNCTION public.prepare_labour_attendance_row();

-- ----------------------------------------------------------------------------
-- 3. Advances, Salary Deductions & Bonuses
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.labour_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  labourer_id UUID NOT NULL REFERENCES public.labourers(id) ON DELETE RESTRICT,
  labourer_name_snapshot TEXT NOT NULL,
  adjustment_date DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::DATE),
  period_month TEXT NOT NULL CHECK (period_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('advance', 'deduction', 'bonus_allowance')),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  payment_method TEXT CHECK (payment_method IN ('cash', 'upi', 'bank_transfer')),
  reference_number TEXT,
  reason TEXT NOT NULL CONSTRAINT chk_labour_adj_reason_nonempty CHECK (BTRIM(reason) <> ''),
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_edit_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_labour_adjustments_labourer_period
  ON public.labour_adjustments (labourer_id, period_month DESC, adjustment_date DESC);

DROP TRIGGER IF EXISTS trg_labour_adjustments_updated_at ON public.labour_adjustments;
CREATE TRIGGER trg_labour_adjustments_updated_at
  BEFORE UPDATE ON public.labour_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Labour Payments (Tamper-Resistant Receipt Ledger & Safe Reversal)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.labour_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number TEXT NOT NULL CONSTRAINT chk_labour_receipt_nonempty CHECK (BTRIM(receipt_number) <> ''),
  labourer_id UUID NOT NULL REFERENCES public.labourers(id) ON DELETE RESTRICT,
  labourer_name_snapshot TEXT NOT NULL,
  payment_date DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::DATE),
  period_month TEXT NOT NULL CHECK (period_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'upi', 'bank_transfer')),
  reference_number TEXT,
  remarks TEXT,
  is_reversed BOOLEAN NOT NULL DEFAULT FALSE,
  reversed_by_payment_id UUID REFERENCES public.labour_payments(id) ON DELETE RESTRICT,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_labour_payments_receipt
  ON public.labour_payments (UPPER(BTRIM(receipt_number)));

CREATE INDEX IF NOT EXISTS idx_labour_payments_labourer_period
  ON public.labour_payments (labourer_id, period_month DESC, payment_date DESC);

DROP TRIGGER IF EXISTS trg_labour_payments_updated_at ON public.labour_payments;
CREATE TRIGGER trg_labour_payments_updated_at
  BEFORE UPDATE ON public.labour_payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.prepare_labour_financial_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_name TEXT;
  v_json JSONB;
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.recorded_by IS NOT NULL
     AND NEW.recorded_by IS NULL
     AND (to_jsonb(NEW) - 'recorded_by' - 'updated_at') = (to_jsonb(OLD) - 'recorded_by' - 'updated_at') THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'labour_adjustments' AND TG_OP = 'UPDATE' THEN
    IF NEW.labourer_id IS DISTINCT FROM OLD.labourer_id
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.adjustment_type IS DISTINCT FROM OLD.adjustment_type
       OR NEW.period_month IS DISTINCT FROM OLD.period_month THEN
      RAISE EXCEPTION 'Labour adjustment "%" cannot alter labourer_id, amount, adjustment_type, or period_month; record a correcting entry instead.', OLD.id;
    END IF;
    NEW.labourer_name_snapshot := OLD.labourer_name_snapshot;
  END IF;

  IF TG_TABLE_NAME = 'labour_payments' AND TG_OP = 'UPDATE' THEN
    IF OLD.is_reversed = TRUE THEN
      RAISE EXCEPTION 'Reversed payment receipt "%" cannot be modified or un-reversed.', OLD.receipt_number;
    END IF;
    IF NEW.labourer_id IS DISTINCT FROM OLD.labourer_id
       OR NEW.receipt_number IS DISTINCT FROM OLD.receipt_number
       OR NEW.payment_date IS DISTINCT FROM OLD.payment_date
       OR NEW.period_month IS DISTINCT FROM OLD.period_month
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
       OR NEW.reference_number IS DISTINCT FROM OLD.reference_number THEN
      RAISE EXCEPTION 'Completed payment receipt "%" cannot alter financial fields; mark as reversed instead.', OLD.receipt_number;
    END IF;
    IF OLD.reversed_by_payment_id IS NOT NULL
       AND NEW.reversed_by_payment_id IS DISTINCT FROM OLD.reversed_by_payment_id THEN
      RAISE EXCEPTION 'Replacement payment reference on receipt "%" cannot be modified once linked.', OLD.receipt_number;
    END IF;
    IF NEW.reversed_by_payment_id IS NOT NULL
       AND COALESCE(NEW.is_reversed, FALSE) = FALSE THEN
      RAISE EXCEPTION 'Replacement payment reference on receipt "%" requires is_reversed = TRUE.', OLD.receipt_number;
    END IF;
    IF NEW.reversed_by_payment_id = OLD.id THEN
      RAISE EXCEPTION 'Payment receipt "%" cannot reference itself as its replacement.', OLD.receipt_number;
    END IF;
    NEW.labourer_name_snapshot := OLD.labourer_name_snapshot;
  END IF;

  SELECT full_name INTO v_name FROM public.labourers WHERE id = NEW.labourer_id;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Invalid labourer reference (%): labourer does not exist.', NEW.labourer_id;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.labourer_name_snapshot := v_name;
    NEW.recorded_by := COALESCE(public.current_profile_id(), NEW.recorded_by);
    IF TG_TABLE_NAME = 'labour_payments' THEN
      v_json := to_jsonb(NEW);
      IF NULLIF(BTRIM(COALESCE(v_json ->> 'receipt_number', '')), '') IS NULL THEN
        NEW.receipt_number := 'LBR-PAY-' || TO_CHAR(NEW.payment_date, 'YYYYMM') || '-' ||
          LPAD(nextval('public.labour_payment_receipt_seq')::TEXT, 4, '0');
      ELSE
        NEW.receipt_number := UPPER(BTRIM(NEW.receipt_number));
      END IF;
      IF NEW.reversed_by_payment_id IS NOT NULL AND COALESCE(NEW.is_reversed, FALSE) = FALSE THEN
        RAISE EXCEPTION 'Cannot link replacement payment on insert unless is_reversed is TRUE.';
      END IF;
    END IF;
  ELSIF NEW.recorded_by IS NULL THEN
    NEW.recorded_by := OLD.recorded_by;
  END IF;

  NEW.period_month := COALESCE(NULLIF(BTRIM(NEW.period_month), ''), TO_CHAR(
    COALESCE((to_jsonb(NEW) ->> 'payment_date')::DATE, (to_jsonb(NEW) ->> 'adjustment_date')::DATE),
    'YYYY-MM'
  ));

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_labour_adjustments_prepare ON public.labour_adjustments;
CREATE TRIGGER trg_labour_adjustments_prepare
  BEFORE INSERT OR UPDATE ON public.labour_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.prepare_labour_financial_row();

DROP TRIGGER IF EXISTS trg_labour_payments_prepare ON public.labour_payments;
CREATE TRIGGER trg_labour_payments_prepare
  BEFORE INSERT OR UPDATE ON public.labour_payments
  FOR EACH ROW EXECUTE FUNCTION public.prepare_labour_financial_row();

-- ----------------------------------------------------------------------------
-- 5. Immutable Labour Audit Log & Non-Deletion Guards
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.labour_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name TEXT NOT NULL,
  record_id UUID NOT NULL,
  labourer_id UUID NOT NULL,
  action_type TEXT NOT NULL CHECK (action_type IN ('INSERT', 'UPDATE', 'REVERSAL')),
  previous_data JSONB,
  new_data JSONB,
  reason TEXT,
  edited_by UUID,
  edited_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_labour_audit_labourer_time
  ON public.labour_audit_log (labourer_id, edited_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_labour_history_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Labour attendance, adjustment, and payment records cannot be deleted. Use audited edits or reversal entries instead.';
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_labour_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Labour audit log is immutable and cannot be modified or deleted.';
END;
$$;

CREATE OR REPLACE FUNCTION public.log_labour_audit_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_editor_id UUID;
  v_new_json JSONB;
  v_old_json JSONB;
  v_action TEXT;
  v_reason TEXT;
BEGIN
  v_new_json := to_jsonb(NEW);
  v_editor_id := COALESCE(public.current_profile_id(), NEW.recorded_by);

  IF TG_OP = 'INSERT' THEN
    v_action := 'INSERT';
    v_reason := COALESCE(
      NULLIF(BTRIM(COALESCE(v_new_json ->> 'reason', '')), ''),
      NULLIF(BTRIM(COALESCE(v_new_json ->> 'remarks', '')), ''),
      NULLIF(BTRIM(COALESCE(v_new_json ->> 'notes', '')), ''),
      'Initial entry'
    );
    INSERT INTO public.labour_audit_log (
      table_name, record_id, labourer_id, action_type, previous_data, new_data, reason, edited_by
    ) VALUES (
      TG_TABLE_NAME, NEW.id, NEW.labourer_id, v_action, NULL, v_new_json, v_reason, v_editor_id
    );
  ELSIF TG_OP = 'UPDATE' THEN
    v_old_json := to_jsonb(OLD);
    IF (v_old_json - 'recorded_by' - 'updated_at') = (v_new_json - 'recorded_by' - 'updated_at')
       AND OLD.recorded_by IS NOT NULL
       AND NEW.recorded_by IS NULL THEN
      RETURN NEW;
    END IF;
    v_action := CASE
      WHEN COALESCE((v_new_json ->> 'is_reversed')::BOOLEAN, FALSE) = TRUE
           AND COALESCE((v_old_json ->> 'is_reversed')::BOOLEAN, FALSE) = FALSE THEN 'REVERSAL'
      ELSE 'UPDATE'
    END;
    v_reason := COALESCE(
      NULLIF(BTRIM(COALESCE(v_new_json ->> 'last_edit_reason', '')), ''),
      NULLIF(BTRIM(COALESCE(v_new_json ->> 'remarks', '')), ''),
      'Updated by administrator'
    );
    INSERT INTO public.labour_audit_log (
      table_name, record_id, labourer_id, action_type, previous_data, new_data, reason, edited_by
    ) VALUES (
      TG_TABLE_NAME, NEW.id, NEW.labourer_id, v_action, v_old_json, v_new_json, v_reason, v_editor_id
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_labour_attendance_no_delete ON public.labour_attendance;
CREATE TRIGGER trg_labour_attendance_no_delete
  BEFORE DELETE ON public.labour_attendance
  FOR EACH ROW EXECUTE FUNCTION public.prevent_labour_history_delete();

DROP TRIGGER IF EXISTS trg_labour_adjustments_no_delete ON public.labour_adjustments;
CREATE TRIGGER trg_labour_adjustments_no_delete
  BEFORE DELETE ON public.labour_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.prevent_labour_history_delete();

DROP TRIGGER IF EXISTS trg_labour_payments_no_delete ON public.labour_payments;
CREATE TRIGGER trg_labour_payments_no_delete
  BEFORE DELETE ON public.labour_payments
  FOR EACH ROW EXECUTE FUNCTION public.prevent_labour_history_delete();

DROP TRIGGER IF EXISTS trg_labour_attendance_audit ON public.labour_attendance;
CREATE TRIGGER trg_labour_attendance_audit
  AFTER INSERT OR UPDATE ON public.labour_attendance
  FOR EACH ROW EXECUTE FUNCTION public.log_labour_audit_event();

DROP TRIGGER IF EXISTS trg_labour_adjustments_audit ON public.labour_adjustments;
CREATE TRIGGER trg_labour_adjustments_audit
  AFTER INSERT OR UPDATE ON public.labour_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.log_labour_audit_event();

DROP TRIGGER IF EXISTS trg_labour_payments_audit ON public.labour_payments;
CREATE TRIGGER trg_labour_payments_audit
  AFTER INSERT OR UPDATE ON public.labour_payments
  FOR EACH ROW EXECUTE FUNCTION public.log_labour_audit_event();

DROP TRIGGER IF EXISTS trg_labour_audit_immutable ON public.labour_audit_log;
CREATE TRIGGER trg_labour_audit_immutable
  BEFORE UPDATE OR DELETE ON public.labour_audit_log
  FOR EACH ROW EXECUTE FUNCTION public.prevent_labour_audit_mutation();

-- ----------------------------------------------------------------------------
-- 6. Row Level Security & Strict Least-Privilege Grants (Admin-Only)
-- ----------------------------------------------------------------------------
ALTER TABLE public.labourers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.labour_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.labour_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.labour_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.labour_audit_log ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'labourers',
    'labour_attendance',
    'labour_adjustments',
    'labour_payments'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Admin manage %s" ON public.%I;', v_table, v_table);
    EXECUTE format(
      'CREATE POLICY "Admin manage %s" ON public.%I FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));',
      v_table, v_table
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role;', v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO authenticated;', v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role;', v_table);
  END LOOP;
END
$$;

DROP POLICY IF EXISTS "Admin view labour_audit_log" ON public.labour_audit_log;
CREATE POLICY "Admin view labour_audit_log"
  ON public.labour_audit_log
  FOR SELECT
  USING ((SELECT public.is_admin()));

REVOKE ALL ON TABLE public.labour_audit_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.labour_audit_log TO authenticated;
GRANT SELECT, INSERT ON TABLE public.labour_audit_log TO service_role;

REVOKE ALL ON SEQUENCE public.labour_code_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SEQUENCE public.labour_code_seq TO authenticated, service_role;

REVOKE ALL ON SEQUENCE public.labour_payment_receipt_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SEQUENCE public.labour_payment_receipt_seq TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.assign_default_labour_code() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_default_labour_code() TO service_role;

REVOKE ALL ON FUNCTION public.prepare_labour_attendance_row() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_labour_attendance_row() TO service_role;

REVOKE ALL ON FUNCTION public.prepare_labour_financial_row() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_labour_financial_row() TO service_role;

REVOKE ALL ON FUNCTION public.prevent_labour_history_delete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prevent_labour_history_delete() TO service_role;

REVOKE ALL ON FUNCTION public.prevent_labour_audit_mutation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prevent_labour_audit_mutation() TO service_role;

REVOKE ALL ON FUNCTION public.log_labour_audit_event() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_labour_audit_event() TO service_role;

COMMIT;
