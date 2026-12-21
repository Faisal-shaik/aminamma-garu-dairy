-- ============================================================================
-- Migration 016: Milk Inventory, Buffaloes, Batches, Health/Vaccinations &
--                Shift Milk Distribution Module (Admin-Only)
-- Aminamma Gari Dairy
--
-- COMPATIBILITY & VERIFIED CORE HELPERS (from Migrations 001–015):
--   * Strictly additive migration; does NOT alter, rename, or drop existing
--     tables (including existing public.milk_collections & inventory_movements).
--   * Wrapped in BEGIN ... COMMIT so schema, triggers, and RLS apply atomically.
--   * Verified existing helper functions:
--       - public.set_updated_at()      (001, hardened search_path in 009)
--       - public.is_admin()            (001, SECURITY DEFINER, grants in 009)
--       - public.current_profile_id()  (001, hardened active-only in 012)
--   * All tables enforce Admin-Only RLS via public.is_admin() and revoke all
--     privileges from PUBLIC and anon.
--   * Zero fake/sample buffalo, batch, collection, health, or distribution
--     records are inserted (seeds only system distribution destination types).
-- ============================================================================

BEGIN;

-- 1. Buffaloes Master Table (Unlimited herd size, customizable buffalo numbers)
CREATE TABLE IF NOT EXISTS public.buffaloes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  buffalo_number TEXT NOT NULL CONSTRAINT chk_buffalo_number_nonempty CHECK (BTRIM(buffalo_number) <> ''),
  buffalo_name TEXT,
  breed TEXT NOT NULL DEFAULT 'Murrah',
  date_of_birth DATE,
  approx_age_months INTEGER CHECK (approx_age_months IS NULL OR approx_age_months >= 0),
  date_acquired DATE,
  purchase_price NUMERIC(12, 2) CHECK (purchase_price IS NULL OR purchase_price >= 0),
  health_status TEXT NOT NULL DEFAULT 'healthy'
    CHECK (health_status IN ('healthy', 'under_observation', 'sick', 'recovering')),
  general_notes TEXT,
  photo_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  archived_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_buffaloes_number_normalized
  ON public.buffaloes (UPPER(BTRIM(buffalo_number)));

CREATE INDEX IF NOT EXISTS idx_buffaloes_active
  ON public.buffaloes (is_active, buffalo_number);

DROP TRIGGER IF EXISTS trg_buffaloes_updated_at ON public.buffaloes;
CREATE TRIGGER trg_buffaloes_updated_at
  BEFORE UPDATE ON public.buffaloes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. Buffalo Batches (Customizable farm groups with flexible herd counts)
CREATE TABLE IF NOT EXISTS public.buffalo_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CONSTRAINT chk_buffalo_batch_name_nonempty CHECK (BTRIM(name) <> ''),
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  archived_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_buffalo_batches_name_normalized
  ON public.buffalo_batches (LOWER(BTRIM(name)));

DROP TRIGGER IF EXISTS trg_buffalo_batches_updated_at ON public.buffalo_batches;
CREATE TRIGGER trg_buffalo_batches_updated_at
  BEFORE UPDATE ON public.buffalo_batches
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Historical & Current Buffalo Batch Assignments (History-Preserving)
CREATE TABLE IF NOT EXISTS public.buffalo_batch_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- ON DELETE SET NULL + batch_name_snapshot preserve historical assignment logs
  -- even on direct DELETE FROM public.buffalo_batches; ON DELETE RESTRICT on
  -- buffalo_id prevents deleting buffaloes with history (archive via is_active = FALSE).
  batch_id UUID REFERENCES public.buffalo_batches(id) ON DELETE SET NULL,
  buffalo_id UUID NOT NULL REFERENCES public.buffaloes(id) ON DELETE RESTRICT,
  batch_name_snapshot TEXT NOT NULL,
  buffalo_number_snapshot TEXT NOT NULL,
  assigned_from DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::DATE),
  assigned_to DATE,
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT,
  assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_batch_member_dates CHECK (assigned_to IS NULL OR assigned_to >= assigned_from),
  CONSTRAINT chk_batch_member_active_fk CHECK (is_current = FALSE OR batch_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_buffalo_one_active_batch
  ON public.buffalo_batch_members (buffalo_id)
  WHERE is_current = TRUE;

CREATE INDEX IF NOT EXISTS idx_batch_members_batch_current
  ON public.buffalo_batch_members (batch_id, is_current);

CREATE INDEX IF NOT EXISTS idx_batch_members_buffalo_history
  ON public.buffalo_batch_members (buffalo_id, assigned_from DESC);

-- Authoritatively validates FK references & resolves snapshots ONLY on creation or intentional target changes
CREATE OR REPLACE FUNCTION public.populate_batch_member_snapshots()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_batch_name TEXT;
  v_batch_active BOOLEAN;
  v_buffalo_num TEXT;
  v_buffalo_active BOOLEAN;
BEGIN
  SELECT buffalo_number, is_active INTO v_buffalo_num, v_buffalo_active
  FROM public.buffaloes
  WHERE id = NEW.buffalo_id;

  IF v_buffalo_num IS NULL THEN
    RAISE EXCEPTION 'Invalid batch assignment: buffalo (%) does not exist.', NEW.buffalo_id;
  END IF;

  -- Prevent new active batch assignments for archived buffaloes unless explicitly closed (is_current = FALSE)
  IF NEW.is_current = TRUE
     AND v_buffalo_active = FALSE
     AND (TG_OP = 'INSERT'
          OR NEW.buffalo_id IS DISTINCT FROM OLD.buffalo_id
          OR COALESCE(OLD.is_current, FALSE) = FALSE) THEN
    RAISE EXCEPTION 'Cannot assign archived buffalo (%) to an active batch. Reactivate the buffalo first.', v_buffalo_num;
  END IF;

  -- Preserve historical buffalo_number_snapshot on unrelated updates (e.g. closing membership, editing notes)
  IF TG_OP = 'INSERT'
     OR NEW.buffalo_id IS DISTINCT FROM OLD.buffalo_id
     OR NULLIF(BTRIM(OLD.buffalo_number_snapshot), '') IS NULL THEN
    NEW.buffalo_number_snapshot := v_buffalo_num;
  ELSE
    NEW.buffalo_number_snapshot := OLD.buffalo_number_snapshot;
  END IF;

  IF NEW.batch_id IS NOT NULL THEN
    SELECT name, is_active INTO v_batch_name, v_batch_active
    FROM public.buffalo_batches
    WHERE id = NEW.batch_id;

    IF v_batch_name IS NULL THEN
      RAISE EXCEPTION 'Invalid batch assignment: batch (%) does not exist.', NEW.batch_id;
    END IF;
    IF NEW.is_current = TRUE
       AND v_batch_active = FALSE
       AND (TG_OP = 'INSERT'
            OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
            OR COALESCE(OLD.is_current, FALSE) = FALSE) THEN
      RAISE EXCEPTION 'Cannot assign buffalo (%) as active member of archived batch "%".', v_buffalo_num, v_batch_name;
    END IF;

    -- Preserve historical batch_name_snapshot on unrelated updates even if the batch was later renamed/archived
    IF TG_OP = 'INSERT'
       OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
       OR NULLIF(BTRIM(OLD.batch_name_snapshot), '') IS NULL THEN
      NEW.batch_name_snapshot := v_batch_name;
    ELSE
      NEW.batch_name_snapshot := OLD.batch_name_snapshot;
    END IF;
  ELSIF NEW.is_current = TRUE THEN
    RAISE EXCEPTION 'Active batch membership (is_current = TRUE) requires a valid batch_id.';
  ELSE
    IF TG_OP = 'UPDATE' AND NULLIF(BTRIM(OLD.batch_name_snapshot), '') IS NOT NULL THEN
      NEW.batch_name_snapshot := COALESCE(NULLIF(BTRIM(NEW.batch_name_snapshot), ''), OLD.batch_name_snapshot);
    END IF;
    IF NEW.batch_name_snapshot IS NULL OR BTRIM(NEW.batch_name_snapshot) = '' THEN
      RAISE EXCEPTION 'Historical batch membership requires a non-empty batch_name_snapshot.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_populate_batch_member_snapshots ON public.buffalo_batch_members;
CREATE TRIGGER trg_populate_batch_member_snapshots
  BEFORE INSERT OR UPDATE ON public.buffalo_batch_members
  FOR EACH ROW EXECUTE FUNCTION public.populate_batch_member_snapshots();

DROP TRIGGER IF EXISTS trg_buffalo_batch_members_updated_at ON public.buffalo_batch_members;
CREATE TRIGGER trg_buffalo_batch_members_updated_at
  BEFORE UPDATE ON public.buffalo_batch_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Buffalo Health & Treatment Records
CREATE TABLE IF NOT EXISTS public.buffalo_health_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  buffalo_id UUID NOT NULL REFERENCES public.buffaloes(id) ON DELETE RESTRICT,
  record_date DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::DATE),
  record_type TEXT NOT NULL DEFAULT 'checkup'
    CHECK (record_type IN ('checkup', 'treatment', 'illness', 'recovery', 'note')),
  title TEXT NOT NULL,
  symptoms TEXT,
  treatment_given TEXT,
  veterinarian_name TEXT,
  veterinarian_contact TEXT,
  notes TEXT,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_buffalo_health_buffalo_date
  ON public.buffalo_health_records (buffalo_id, record_date DESC);

DROP TRIGGER IF EXISTS trg_buffalo_health_records_updated_at ON public.buffalo_health_records;
CREATE TRIGGER trg_buffalo_health_records_updated_at
  BEFORE UPDATE ON public.buffalo_health_records
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Buffalo Vaccination Log
CREATE TABLE IF NOT EXISTS public.buffalo_vaccinations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  buffalo_id UUID NOT NULL REFERENCES public.buffaloes(id) ON DELETE RESTRICT,
  vaccine_name TEXT NOT NULL,
  vaccination_date DATE NOT NULL,
  vaccination_time TIME,
  next_due_date DATE,
  veterinarian_name TEXT,
  veterinarian_contact TEXT,
  notes TEXT,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_vaccination_due_after_date
    CHECK (next_due_date IS NULL OR next_due_date >= vaccination_date)
);

CREATE INDEX IF NOT EXISTS idx_buffalo_vaccinations_buffalo_date
  ON public.buffalo_vaccinations (buffalo_id, vaccination_date DESC);

CREATE INDEX IF NOT EXISTS idx_buffalo_vaccinations_next_due
  ON public.buffalo_vaccinations (next_due_date)
  WHERE next_due_date IS NOT NULL;

DROP TRIGGER IF EXISTS trg_buffalo_vaccinations_updated_at ON public.buffalo_vaccinations;
CREATE TRIGGER trg_buffalo_vaccinations_updated_at
  BEFORE UPDATE ON public.buffalo_vaccinations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 6. Daily Buffalo Milk Collection (Morning & Evening Shifts)
CREATE TABLE IF NOT EXISTS public.buffalo_milk_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_date DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::DATE),
  shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening')),
  buffalo_id UUID NOT NULL REFERENCES public.buffaloes(id) ON DELETE RESTRICT,
  batch_id UUID REFERENCES public.buffalo_batches(id) ON DELETE SET NULL,
  batch_name_snapshot TEXT,
  quantity_litres NUMERIC(10, 3) NOT NULL CHECK (quantity_litres >= 0),
  collection_time TIME,
  notes TEXT,
  last_edit_reason TEXT,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_buffalo_collection_date_shift UNIQUE (buffalo_id, collection_date, shift)
);

CREATE INDEX IF NOT EXISTS idx_buffalo_milk_date_shift
  ON public.buffalo_milk_collections (collection_date DESC, shift);

CREATE INDEX IF NOT EXISTS idx_buffalo_milk_buffalo_date
  ON public.buffalo_milk_collections (buffalo_id, collection_date DESC);

CREATE INDEX IF NOT EXISTS idx_buffalo_milk_batch_date
  ON public.buffalo_milk_collections (batch_id, collection_date DESC);

-- Validate buffalo active status on new collections & preserve historical batch_name_snapshot on unrelated edits
CREATE OR REPLACE FUNCTION public.populate_collection_batch_snapshot()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_batch_name TEXT;
  v_buffalo_num TEXT;
  v_buffalo_active BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' OR NEW.buffalo_id IS DISTINCT FROM OLD.buffalo_id THEN
    SELECT buffalo_number, is_active INTO v_buffalo_num, v_buffalo_active
    FROM public.buffaloes
    WHERE id = NEW.buffalo_id;

    IF v_buffalo_num IS NULL THEN
      RAISE EXCEPTION 'Invalid milk collection: buffalo (%) does not exist.', NEW.buffalo_id;
    END IF;
    IF v_buffalo_active = FALSE THEN
      RAISE EXCEPTION 'Cannot record milk collection for archived buffalo (%). Reactivate the buffalo first.', v_buffalo_num;
    END IF;
  END IF;

  IF NEW.batch_id IS NOT NULL THEN

    IF TG_OP = 'INSERT'
       OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
       OR NULLIF(BTRIM(OLD.batch_name_snapshot), '') IS NULL THEN

      SELECT name
      INTO v_batch_name
      FROM public.buffalo_batches
      WHERE id = NEW.batch_id;

      IF v_batch_name IS NULL THEN
        RAISE EXCEPTION
          'Invalid collection batch reference (%): batch does not exist.',
          NEW.batch_id;
      END IF;

      NEW.batch_name_snapshot := v_batch_name;

    ELSE
      NEW.batch_name_snapshot := OLD.batch_name_snapshot;
    END IF;

  ELSE
    IF TG_OP = 'UPDATE'
       AND NULLIF(BTRIM(OLD.batch_name_snapshot), '') IS NOT NULL THEN

      NEW.batch_name_snapshot := OLD.batch_name_snapshot;

    ELSIF TG_OP = 'INSERT' THEN

      NEW.batch_name_snapshot := NULL;

    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_populate_collection_batch_snapshot ON public.buffalo_milk_collections;
CREATE TRIGGER trg_populate_collection_batch_snapshot
  BEFORE INSERT OR UPDATE ON public.buffalo_milk_collections
  FOR EACH ROW EXECUTE FUNCTION public.populate_collection_batch_snapshot();

DROP TRIGGER IF EXISTS trg_buffalo_milk_collections_updated_at ON public.buffalo_milk_collections;
CREATE TRIGGER trg_buffalo_milk_collections_updated_at
  BEFORE UPDATE ON public.buffalo_milk_collections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Preserves batch history on BOTH RPC deletion and direct SQL DELETE FROM public.buffalo_batches:
-- Closes active memberships with assigned_to + snapshots BEFORE Postgres applies ON DELETE SET NULL,
-- preventing chk_batch_member_active_fk violations and ensuring zero orphaned current flags.
CREATE OR REPLACE FUNCTION public.preserve_batch_history_on_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
BEGIN
  UPDATE public.buffalo_batch_members
  SET is_current = FALSE,
      assigned_to = COALESCE(assigned_to, GREATEST(assigned_from, v_today)),
      batch_name_snapshot = COALESCE(NULLIF(BTRIM(batch_name_snapshot), ''), OLD.name),
      batch_id = NULL
  WHERE batch_id = OLD.id;

  UPDATE public.buffalo_milk_collections
  SET batch_name_snapshot = COALESCE(NULLIF(BTRIM(batch_name_snapshot), ''), OLD.name),
      batch_id = NULL
  WHERE batch_id = OLD.id;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_preserve_batch_history_on_delete ON public.buffalo_batches;
CREATE TRIGGER trg_preserve_batch_history_on_delete
  BEFORE DELETE ON public.buffalo_batches
  FOR EACH ROW EXECUTE FUNCTION public.preserve_batch_history_on_delete();

-- 7. Milk Collection Correction Audit Trail (Full Field Coverage + Active Editor + Delete Audit)
CREATE TABLE IF NOT EXISTS public.milk_collection_edits_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Stored as NOT NULL historical identifier (no FK/CASCADE) so audit history always survives parent deletion.
  collection_id UUID NOT NULL,
  action_type TEXT NOT NULL DEFAULT 'UPDATE' CHECK (action_type IN ('UPDATE', 'DELETE')),
  -- Immutable historical IDs stored without FK constraints so audit rows never fail
  -- with 23503 during parent batch/profile cleanup or archiving.
  previous_buffalo_id UUID,
  new_buffalo_id UUID,
  previous_batch_id UUID,
  new_batch_id UUID,
  previous_batch_name TEXT,
  new_batch_name TEXT,
  previous_collection_date DATE NOT NULL,
  new_collection_date DATE,
  previous_shift TEXT NOT NULL,
  new_shift TEXT,
  previous_quantity NUMERIC(10, 3) NOT NULL,
  new_quantity NUMERIC(10, 3),
  previous_collection_time TIME,
  new_collection_time TIME,
  previous_notes TEXT,
  new_notes TEXT,
  previous_recorded_by UUID,
  new_recorded_by UUID,
  previous_edit_reason TEXT,
  new_edit_reason TEXT,
  reason TEXT,
  edited_by UUID,
  edited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_milk_col_audit_update_fields CHECK (
    action_type = 'DELETE'
    OR (new_collection_date IS NOT NULL AND new_shift IS NOT NULL AND new_quantity IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_milk_col_audit_collection
  ON public.milk_collection_edits_audit (collection_id, edited_at DESC);

CREATE OR REPLACE FUNCTION public.audit_buffalo_milk_collection_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_editor_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_editor_id := COALESCE(public.current_profile_id(), OLD.recorded_by);

    INSERT INTO public.milk_collection_edits_audit (
      collection_id,
      action_type,
      previous_buffalo_id,
      new_buffalo_id,
      previous_batch_id,
      new_batch_id,
      previous_batch_name,
      new_batch_name,
      previous_collection_date,
      new_collection_date,
      previous_shift,
      new_shift,
      previous_quantity,
      new_quantity,
      previous_collection_time,
      new_collection_time,
      previous_notes,
      new_notes,
      previous_recorded_by,
      new_recorded_by,
      previous_edit_reason,
      new_edit_reason,
      reason,
      edited_by
    ) VALUES (
      OLD.id,
      'DELETE',
      OLD.buffalo_id,
      NULL,
      OLD.batch_id,
      NULL,
      OLD.batch_name_snapshot,
      NULL,
      OLD.collection_date,
      NULL,
      OLD.shift,
      NULL,
      OLD.quantity_litres,
      NULL,
      OLD.collection_time,
      NULL,
      OLD.notes,
      NULL,
      OLD.recorded_by,
      NULL,
      OLD.last_edit_reason,
      NULL,
      COALESCE(NULLIF(BTRIM(OLD.last_edit_reason), ''), 'Record deleted'),
      v_editor_id
    );
    RETURN OLD;
  END IF;

  IF (OLD.buffalo_id IS DISTINCT FROM NEW.buffalo_id)
     OR (OLD.batch_id IS DISTINCT FROM NEW.batch_id)
     OR (OLD.batch_name_snapshot IS DISTINCT FROM NEW.batch_name_snapshot)
     OR (OLD.collection_date IS DISTINCT FROM NEW.collection_date)
     OR (OLD.shift IS DISTINCT FROM NEW.shift)
     OR (OLD.quantity_litres IS DISTINCT FROM NEW.quantity_litres)
     OR (OLD.collection_time IS DISTINCT FROM NEW.collection_time)
     OR (OLD.notes IS DISTINCT FROM NEW.notes)
     OR (OLD.recorded_by IS DISTINCT FROM NEW.recorded_by)
     OR (OLD.last_edit_reason IS DISTINCT FROM NEW.last_edit_reason) THEN

    v_editor_id := COALESCE(public.current_profile_id(), NEW.recorded_by, OLD.recorded_by);

    INSERT INTO public.milk_collection_edits_audit (
      collection_id,
      action_type,
      previous_buffalo_id,
      new_buffalo_id,
      previous_batch_id,
      new_batch_id,
      previous_batch_name,
      new_batch_name,
      previous_collection_date,
      new_collection_date,
      previous_shift,
      new_shift,
      previous_quantity,
      new_quantity,
      previous_collection_time,
      new_collection_time,
      previous_notes,
      new_notes,
      previous_recorded_by,
      new_recorded_by,
      previous_edit_reason,
      new_edit_reason,
      reason,
      edited_by
    ) VALUES (
      NEW.id,
      'UPDATE',
      OLD.buffalo_id,
      NEW.buffalo_id,
      OLD.batch_id,
      NEW.batch_id,
      OLD.batch_name_snapshot,
      NEW.batch_name_snapshot,
      OLD.collection_date,
      NEW.collection_date,
      OLD.shift,
      NEW.shift,
      OLD.quantity_litres,
      NEW.quantity_litres,
      OLD.collection_time,
      NEW.collection_time,
      OLD.notes,
      NEW.notes,
      OLD.recorded_by,
      NEW.recorded_by,
      OLD.last_edit_reason,
      NEW.last_edit_reason,
      NEW.last_edit_reason,
      v_editor_id
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_buffalo_milk_edit ON public.buffalo_milk_collections;
CREATE TRIGGER trg_audit_buffalo_milk_edit
  AFTER UPDATE OR DELETE ON public.buffalo_milk_collections
  FOR EACH ROW EXECUTE FUNCTION public.audit_buffalo_milk_collection_update();

-- 8. Milk Distribution Destinations
CREATE TABLE IF NOT EXISTS public.milk_distribution_destinations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE,
  name TEXT NOT NULL CONSTRAINT chk_milk_dist_dest_name_nonempty CHECK (BTRIM(name) <> ''),
  category TEXT NOT NULL DEFAULT 'custom'
    CHECK (category IN ('customer_sales', 'dairy_shop', 'household_use', 'other', 'custom')),
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_milk_dist_dest_name_normalized
  ON public.milk_distribution_destinations (LOWER(BTRIM(name)));

DROP TRIGGER IF EXISTS trg_milk_dist_dest_updated_at ON public.milk_distribution_destinations;
CREATE TRIGGER trg_milk_dist_dest_updated_at
  BEFORE UPDATE ON public.milk_distribution_destinations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.milk_distribution_destinations (code, name, category, is_system, is_active) VALUES
  ('customer_sales', 'Customer Sales', 'customer_sales', TRUE, TRUE),
  ('dairy_shop', 'Dairy Shop', 'dairy_shop', TRUE, TRUE),
  ('household_use', 'Household Use', 'household_use', TRUE, TRUE),
  ('other', 'Other', 'other', TRUE, TRUE)
ON CONFLICT (code) DO NOTHING;

-- 9. Morning & Evening Milk Distribution Ledger
CREATE TABLE IF NOT EXISTS public.milk_distribution (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  distribution_date DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::DATE),
  shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening')),
  destination_id UUID NOT NULL REFERENCES public.milk_distribution_destinations(id) ON DELETE RESTRICT,
  destination_name_snapshot TEXT NOT NULL,
  quantity_litres NUMERIC(10, 3) NOT NULL CHECK (quantity_litres > 0),
  distribution_time TIME,
  notes TEXT,
  last_edit_reason TEXT,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_milk_distribution_date_shift
  ON public.milk_distribution (distribution_date DESC, shift);

CREATE INDEX IF NOT EXISTS idx_milk_distribution_dest
  ON public.milk_distribution (destination_id, distribution_date DESC);

DROP TRIGGER IF EXISTS trg_milk_distribution_updated_at ON public.milk_distribution;
CREATE TRIGGER trg_milk_distribution_updated_at
  BEFORE UPDATE ON public.milk_distribution
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Distribution Correction Audit Trail (Full Field Coverage + Active Editor + Delete Audit)
CREATE TABLE IF NOT EXISTS public.milk_distribution_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Stored as NOT NULL historical identifier (no FK/CASCADE) so audit history always survives parent deletion.
  distribution_id UUID NOT NULL,
  action_type TEXT NOT NULL DEFAULT 'UPDATE' CHECK (action_type IN ('UPDATE', 'DELETE')),
  previous_destination_id UUID,
  new_destination_id UUID,
  previous_destination_name TEXT,
  new_destination_name TEXT,
  previous_distribution_date DATE NOT NULL,
  new_distribution_date DATE,
  previous_shift TEXT NOT NULL,
  new_shift TEXT,
  previous_quantity NUMERIC(10, 3) NOT NULL,
  new_quantity NUMERIC(10, 3),
  previous_distribution_time TIME,
  new_distribution_time TIME,
  previous_notes TEXT,
  new_notes TEXT,
  previous_recorded_by UUID,
  new_recorded_by UUID,
  previous_edit_reason TEXT,
  new_edit_reason TEXT,
  reason TEXT,
  edited_by UUID,
  edited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_milk_dist_audit_update_fields CHECK (
    action_type = 'DELETE'
    OR (new_distribution_date IS NOT NULL AND new_shift IS NOT NULL AND new_quantity IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_milk_dist_audit_distribution
  ON public.milk_distribution_audit (distribution_id, edited_at DESC);

CREATE OR REPLACE FUNCTION public.audit_milk_distribution_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_editor_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_editor_id := COALESCE(public.current_profile_id(), OLD.recorded_by);

    INSERT INTO public.milk_distribution_audit (
      distribution_id,
      action_type,
      previous_destination_id,
      new_destination_id,
      previous_destination_name,
      new_destination_name,
      previous_distribution_date,
      new_distribution_date,
      previous_shift,
      new_shift,
      previous_quantity,
      new_quantity,
      previous_distribution_time,
      new_distribution_time,
      previous_notes,
      new_notes,
      previous_recorded_by,
      new_recorded_by,
      previous_edit_reason,
      new_edit_reason,
      reason,
      edited_by
    ) VALUES (
      OLD.id,
      'DELETE',
      OLD.destination_id,
      NULL,
      OLD.destination_name_snapshot,
      NULL,
      OLD.distribution_date,
      NULL,
      OLD.shift,
      NULL,
      OLD.quantity_litres,
      NULL,
      OLD.distribution_time,
      NULL,
      OLD.notes,
      NULL,
      OLD.recorded_by,
      NULL,
      OLD.last_edit_reason,
      NULL,
      COALESCE(NULLIF(BTRIM(OLD.last_edit_reason), ''), 'Record deleted'),
      v_editor_id
    );
    RETURN OLD;
  END IF;

  IF (OLD.destination_id IS DISTINCT FROM NEW.destination_id)
     OR (OLD.destination_name_snapshot IS DISTINCT FROM NEW.destination_name_snapshot)
     OR (OLD.distribution_date IS DISTINCT FROM NEW.distribution_date)
     OR (OLD.shift IS DISTINCT FROM NEW.shift)
     OR (OLD.quantity_litres IS DISTINCT FROM NEW.quantity_litres)
     OR (OLD.distribution_time IS DISTINCT FROM NEW.distribution_time)
     OR (OLD.notes IS DISTINCT FROM NEW.notes)
     OR (OLD.recorded_by IS DISTINCT FROM NEW.recorded_by)
     OR (OLD.last_edit_reason IS DISTINCT FROM NEW.last_edit_reason) THEN

    v_editor_id := COALESCE(public.current_profile_id(), NEW.recorded_by, OLD.recorded_by);

    INSERT INTO public.milk_distribution_audit (
      distribution_id,
      action_type,
      previous_destination_id,
      new_destination_id,
      previous_destination_name,
      new_destination_name,
      previous_distribution_date,
      new_distribution_date,
      previous_shift,
      new_shift,
      previous_quantity,
      new_quantity,
      previous_distribution_time,
      new_distribution_time,
      previous_notes,
      new_notes,
      previous_recorded_by,
      new_recorded_by,
      previous_edit_reason,
      new_edit_reason,
      reason,
      edited_by
    ) VALUES (
      NEW.id,
      'UPDATE',
      OLD.destination_id,
      NEW.destination_id,
      OLD.destination_name_snapshot,
      NEW.destination_name_snapshot,
      OLD.distribution_date,
      NEW.distribution_date,
      OLD.shift,
      NEW.shift,
      OLD.quantity_litres,
      NEW.quantity_litres,
      OLD.distribution_time,
      NEW.distribution_time,
      OLD.notes,
      NEW.notes,
      OLD.recorded_by,
      NEW.recorded_by,
      OLD.last_edit_reason,
      NEW.last_edit_reason,
      NEW.last_edit_reason,
      v_editor_id
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_milk_distribution_edit ON public.milk_distribution;
CREATE TRIGGER trg_audit_milk_distribution_edit
  AFTER UPDATE OR DELETE ON public.milk_distribution
  FOR EACH ROW EXECUTE FUNCTION public.audit_milk_distribution_update();

-- 10. Unified Shift Concurrency Lock Anchor & Validation Protocol
-- Ensures BOTH advisory serialization (for READ COMMITTED) and single-statement
-- atomic ON CONFLICT DO UPDATE anchor upsert (so first-time lock-anchor creation
-- and subsequent anchor updates raise SQLSTATE 40001 under REPEATABLE READ if a
-- concurrent writer committed to the same (date, shift) after snapshot start).
CREATE TABLE IF NOT EXISTS public.milk_shift_locks (
  shift_date DATE NOT NULL,
  shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (shift_date, shift)
);

CREATE OR REPLACE FUNCTION public.acquire_milk_shift_lock(
  p_date_a DATE,
  p_shift_a TEXT,
  p_date_b DATE DEFAULT NULL,
  p_shift_b TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_key_a TEXT;
  v_key_b TEXT;
  v_date_1 DATE;
  v_shift_1 TEXT;
  v_date_2 DATE;
  v_shift_2 TEXT;
BEGIN
  v_key_a := p_date_a::TEXT || ':' || p_shift_a;
  v_key_b := COALESCE(p_date_b::TEXT || ':' || p_shift_b, v_key_a);

  IF v_key_a <= v_key_b THEN
    v_date_1 := p_date_a; v_shift_1 := p_shift_a;
    v_date_2 := COALESCE(p_date_b, p_date_a); v_shift_2 := COALESCE(p_shift_b, p_shift_a);
  ELSE
    v_date_1 := p_date_b; v_shift_1 := p_shift_b;
    v_date_2 := p_date_a; v_shift_2 := p_shift_a;
  END IF;

  -- Canonical advisory xact lock prevents deadlocks across multi-slot moves.
  -- Single-statement UPSERT (ON CONFLICT DO UPDATE) ensures even first-time
  -- anchor creation conflicts under REPEATABLE READ (raising SQLSTATE 40001)
  -- instead of being skipped silently by ON CONFLICT DO NOTHING + missed UPDATE.
  PERFORM pg_advisory_xact_lock(hashtext('milk_dist:' || v_date_1::TEXT || ':' || v_shift_1));
  INSERT INTO public.milk_shift_locks (shift_date, shift, updated_at)
  VALUES (v_date_1, v_shift_1, NOW())
  ON CONFLICT (shift_date, shift) DO UPDATE
    SET updated_at = NOW();

  IF (v_date_2, v_shift_2) IS DISTINCT FROM (v_date_1, v_shift_1) THEN
    PERFORM pg_advisory_xact_lock(hashtext('milk_dist:' || v_date_2::TEXT || ':' || v_shift_2));
    INSERT INTO public.milk_shift_locks (shift_date, shift, updated_at)
    VALUES (v_date_2, v_shift_2, NOW())
    ON CONFLICT (shift_date, shift) DO UPDATE
      SET updated_at = NOW();
  END IF;
END;
$$;

-- Global BEFORE STATEMENT balance-write lock:
-- Enforces Canonical Lock Hierarchy Level 0 across ALL 8 Milk Inventory operational
-- tables that carry module foreign keys (including buffalo_health_records and
-- buffalo_vaccinations, whose buffalo_id FKs acquire FOR KEY SHARE on buffaloes),
-- PLUS BEFORE DELETE on public.profiles (whose 8 ON DELETE SET NULL FKs cascade
-- updates into Milk Inventory tables), BEFORE any row scan, tuple lock, or FK lock.
-- SELECT reads, profile INSERT/UPDATE, and unrelated Dairy tables remain unlocked.
--
-- CANONICAL LOCK HIERARCHY (Strictly Top-Down):
--   Level 0: pg_advisory_xact_lock(hashtext('milk_inventory_balance_write'))
--   Level 1: Parent/profile rows (public.profiles on DELETE, buffaloes, buffalo_batches, milk_distribution_destinations)
--   Level 2: Herd/membership/health rows (buffalo_batch_members, buffalo_health_records, buffalo_vaccinations)
--   Level 3: Milk ledger rows (buffalo_milk_collections, milk_distribution) + append-only audits
--   Level 4: Shift lock anchors (milk_shift_locks, ordered BY shift_date ASC, shift ASC)
CREATE OR REPLACE FUNCTION public.acquire_milk_inventory_balance_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('milk_inventory_balance_write'));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_lock_profiles_before_delete_stmt ON public.profiles;
CREATE TRIGGER trg_lock_profiles_before_delete_stmt
  BEFORE DELETE ON public.profiles
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_milk_inventory_balance_lock();

DROP TRIGGER IF EXISTS trg_lock_buffaloes_before_stmt ON public.buffaloes;
CREATE TRIGGER trg_lock_buffaloes_before_stmt
  BEFORE INSERT OR UPDATE OR DELETE ON public.buffaloes
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_milk_inventory_balance_lock();

DROP TRIGGER IF EXISTS trg_lock_buffalo_batches_before_stmt ON public.buffalo_batches;
CREATE TRIGGER trg_lock_buffalo_batches_before_stmt
  BEFORE INSERT OR UPDATE OR DELETE ON public.buffalo_batches
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_milk_inventory_balance_lock();

DROP TRIGGER IF EXISTS trg_lock_buffalo_batch_members_before_stmt ON public.buffalo_batch_members;
CREATE TRIGGER trg_lock_buffalo_batch_members_before_stmt
  BEFORE INSERT OR UPDATE OR DELETE ON public.buffalo_batch_members
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_milk_inventory_balance_lock();

DROP TRIGGER IF EXISTS trg_lock_buffalo_health_records_before_stmt ON public.buffalo_health_records;
CREATE TRIGGER trg_lock_buffalo_health_records_before_stmt
  BEFORE INSERT OR UPDATE OR DELETE ON public.buffalo_health_records
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_milk_inventory_balance_lock();

DROP TRIGGER IF EXISTS trg_lock_buffalo_vaccinations_before_stmt ON public.buffalo_vaccinations;
CREATE TRIGGER trg_lock_buffalo_vaccinations_before_stmt
  BEFORE INSERT OR UPDATE OR DELETE ON public.buffalo_vaccinations
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_milk_inventory_balance_lock();

DROP TRIGGER IF EXISTS trg_lock_milk_dist_dest_before_stmt ON public.milk_distribution_destinations;
CREATE TRIGGER trg_lock_milk_dist_dest_before_stmt
  BEFORE INSERT OR UPDATE OR DELETE ON public.milk_distribution_destinations
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_milk_inventory_balance_lock();

DROP TRIGGER IF EXISTS trg_lock_milk_distribution_before_stmt ON public.milk_distribution;
CREATE TRIGGER trg_lock_milk_distribution_before_stmt
  BEFORE INSERT OR UPDATE OR DELETE ON public.milk_distribution
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_milk_inventory_balance_lock();

DROP TRIGGER IF EXISTS trg_lock_milk_collection_before_stmt ON public.buffalo_milk_collections;
CREATE TRIGGER trg_lock_milk_collection_before_stmt
  BEFORE INSERT OR UPDATE OR DELETE ON public.buffalo_milk_collections
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_milk_inventory_balance_lock();

-- Unified statement-level slot anchor upsert + post-statement aggregate balance validator:
-- 1) Refreshes/upserts milk_shift_locks for (p_shift_date, p_shift) via ON CONFLICT DO UPDATE
--    so stale REPEATABLE READ transactions reliably raise SQLSTATE 40001
-- 2) Verifies post-statement SUM(milk_distribution) <= SUM(buffalo_milk_collections)
CREATE OR REPLACE FUNCTION public.validate_milk_shift_slot_balance(
  p_shift_date DATE,
  p_shift TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_collected NUMERIC(12, 3);
  v_distributed NUMERIC(12, 3);
BEGIN
  PERFORM public.acquire_milk_shift_lock(p_shift_date, p_shift);

  SELECT COALESCE(SUM(quantity_litres), 0)
  INTO v_collected
  FROM public.buffalo_milk_collections
  WHERE collection_date = p_shift_date
    AND shift = p_shift;

  SELECT COALESCE(SUM(quantity_litres), 0)
  INTO v_distributed
  FROM public.milk_distribution
  WHERE distribution_date = p_shift_date
    AND shift = p_shift;

  IF v_distributed > v_collected THEN
    RAISE EXCEPTION 'Milk balance exceeded for % (% shift): distributed total (% L) exceeds collected milk (% L).',
      p_shift_date, p_shift, v_distributed, v_collected;
  END IF;
END;
$$;

-- BEFORE ROW trigger on milk_distribution:
-- 1) Preserves destination_name_snapshot on unrelated edits even if destination is renamed/deactivated
-- 2) Blocks INSERT or destination_id switch to a deactivated/missing destination
-- NOTE: Aggregate quantity validation is intentionally deferred to AFTER STATEMENT
-- transition-table triggers so multi-row INSERT/UPDATE operations (e.g. swapping
-- 30L+70L -> 70L+30L in one statement) are validated against final post-statement totals.
CREATE OR REPLACE FUNCTION public.validate_milk_distribution_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_dest_name TEXT;
  v_dest_active BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' OR NEW.destination_id IS DISTINCT FROM OLD.destination_id THEN
    SELECT name, is_active INTO v_dest_name, v_dest_active
    FROM public.milk_distribution_destinations
    WHERE id = NEW.destination_id;

    IF v_dest_name IS NULL THEN
      RAISE EXCEPTION 'Selected distribution destination (%) does not exist.', NEW.destination_id;
    END IF;
    IF v_dest_active = FALSE THEN
      RAISE EXCEPTION 'Selected distribution destination "%" is deactivated.', v_dest_name;
    END IF;
    NEW.destination_name_snapshot := v_dest_name;
  ELSIF NULLIF(BTRIM(OLD.destination_name_snapshot), '') IS NOT NULL THEN
    -- Preserve historical snapshot when editing an existing distribution whose destination was later renamed or deactivated
    NEW.destination_name_snapshot := OLD.destination_name_snapshot;
  ELSE
    SELECT name INTO v_dest_name
    FROM public.milk_distribution_destinations
    WHERE id = NEW.destination_id;
    NEW.destination_name_snapshot := COALESCE(v_dest_name, NEW.destination_name_snapshot);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_milk_distribution ON public.milk_distribution;
CREATE TRIGGER trg_validate_milk_distribution
  BEFORE INSERT OR UPDATE ON public.milk_distribution
  FOR EACH ROW EXECUTE FUNCTION public.validate_milk_distribution_limit();

-- Remove superseded row-level distribution/collection lock/guard triggers if present
DROP TRIGGER IF EXISTS trg_guard_milk_distribution_total_after ON public.milk_distribution;
DROP TRIGGER IF EXISTS trg_lock_collection_shift_before_write ON public.buffalo_milk_collections;
DROP TRIGGER IF EXISTS trg_guard_collection_vs_distribution ON public.buffalo_milk_collections;
DROP FUNCTION IF EXISTS public.guard_milk_distribution_total_after();
DROP FUNCTION IF EXISTS public.lock_collection_shift_before_write();
DROP FUNCTION IF EXISTS public.guard_collection_reduction_below_distribution();

-- AFTER INSERT STATEMENT trigger on milk_distribution (uses NEW TABLE):
-- Locks affected slots in canonical (shift_date, shift) order and validates final totals.
CREATE OR REPLACE FUNCTION public.guard_milk_distribution_insert_after()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_slot RECORD;
BEGIN
  FOR v_slot IN
    SELECT DISTINCT distribution_date AS shift_date, shift
    FROM new_rows
    ORDER BY shift_date ASC, shift ASC
  LOOP
    PERFORM public.validate_milk_shift_slot_balance(v_slot.shift_date, v_slot.shift);
  END LOOP;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_milk_distribution_insert_after ON public.milk_distribution;
CREATE TRIGGER trg_guard_milk_distribution_insert_after
  AFTER INSERT ON public.milk_distribution
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_milk_distribution_insert_after();

-- AFTER UPDATE STATEMENT trigger on milk_distribution (uses OLD TABLE + NEW TABLE):
-- Locks ALL affected OLD and NEW slots in canonical order (avoiding multi-slot deadlocks)
-- and validates post-statement totals across every affected slot.
CREATE OR REPLACE FUNCTION public.guard_milk_distribution_update_after()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_slot RECORD;
BEGIN
  FOR v_slot IN
    SELECT DISTINCT shift_date, shift
    FROM (
      SELECT distribution_date AS shift_date, shift FROM old_rows
      UNION
      SELECT distribution_date AS shift_date, shift FROM new_rows
    ) affected_slots
    ORDER BY shift_date ASC, shift ASC
  LOOP
    PERFORM public.validate_milk_shift_slot_balance(v_slot.shift_date, v_slot.shift);
  END LOOP;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_milk_distribution_update_after ON public.milk_distribution;
CREATE TRIGGER trg_guard_milk_distribution_update_after
  AFTER UPDATE ON public.milk_distribution
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_milk_distribution_update_after();

-- AFTER DELETE STATEMENT trigger on milk_distribution (uses OLD TABLE):
-- Touches milk_shift_locks in canonical slot order so REPEATABLE READ transactions
-- see consistent slot serialization across all 6 write operations.
CREATE OR REPLACE FUNCTION public.guard_milk_distribution_delete_after()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_slot RECORD;
BEGIN
  FOR v_slot IN
    SELECT DISTINCT distribution_date AS shift_date, shift
    FROM old_rows
    ORDER BY shift_date ASC, shift ASC
  LOOP
    PERFORM public.validate_milk_shift_slot_balance(v_slot.shift_date, v_slot.shift);
  END LOOP;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_milk_distribution_delete_after ON public.milk_distribution;
CREATE TRIGGER trg_guard_milk_distribution_delete_after
  AFTER DELETE ON public.milk_distribution
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_milk_distribution_delete_after();

-- AFTER INSERT STATEMENT trigger on buffalo_milk_collections (uses NEW TABLE):
-- Acquires canonical shift lock anchors on collection creation.
CREATE OR REPLACE FUNCTION public.guard_collection_insert_after()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_slot RECORD;
BEGIN
  FOR v_slot IN
    SELECT DISTINCT collection_date AS shift_date, shift
    FROM new_rows
    ORDER BY shift_date ASC, shift ASC
  LOOP
    PERFORM public.acquire_milk_shift_lock(v_slot.shift_date, v_slot.shift);
  END LOOP;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_collection_insert_after ON public.buffalo_milk_collections;
CREATE TRIGGER trg_guard_collection_insert_after
  AFTER INSERT ON public.buffalo_milk_collections
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_collection_insert_after();

-- AFTER UPDATE STATEMENT trigger on buffalo_milk_collections (uses OLD TABLE + NEW TABLE):
-- Locks BOTH OLD and NEW slots in canonical order and validates post-statement totals.
CREATE OR REPLACE FUNCTION public.guard_collection_update_after()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_slot RECORD;
BEGIN
  FOR v_slot IN
    SELECT DISTINCT shift_date, shift
    FROM (
      SELECT collection_date AS shift_date, shift FROM old_rows
      UNION
      SELECT collection_date AS shift_date, shift FROM new_rows
    ) affected_slots
    ORDER BY shift_date ASC, shift ASC
  LOOP
    PERFORM public.validate_milk_shift_slot_balance(v_slot.shift_date, v_slot.shift);
  END LOOP;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_collection_update_after ON public.buffalo_milk_collections;
CREATE TRIGGER trg_guard_collection_update_after
  AFTER UPDATE ON public.buffalo_milk_collections
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_collection_update_after();

-- AFTER DELETE STATEMENT trigger on buffalo_milk_collections (uses OLD TABLE):
-- Locks all affected slots in canonical order and blocks reductions below distributed totals.
CREATE OR REPLACE FUNCTION public.guard_collection_delete_after()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_slot RECORD;
BEGIN
  FOR v_slot IN
    SELECT DISTINCT collection_date AS shift_date, shift
    FROM old_rows
    ORDER BY shift_date ASC, shift ASC
  LOOP
    PERFORM public.validate_milk_shift_slot_balance(v_slot.shift_date, v_slot.shift);
  END LOOP;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_collection_delete_after ON public.buffalo_milk_collections;
CREATE TRIGGER trg_guard_collection_delete_after
  AFTER DELETE ON public.buffalo_milk_collections
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_collection_delete_after();

-- 11. Safe Admin RPCs for Batch Assignment & Batch Removal
CREATE OR REPLACE FUNCTION public.assign_buffalo_to_batch(
  p_buffalo_id UUID,
  p_batch_id UUID,
  p_effective_date DATE DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_today DATE := COALESCE(p_effective_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE);
  v_member_id UUID;
  v_batch_name TEXT;
  v_buffalo_num TEXT;
  v_buffalo_active BOOLEAN;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin access required';
  END IF;

  -- Level 0 lock before parent/membership row locks
  PERFORM pg_advisory_xact_lock(hashtext('milk_inventory_balance_write'));

  SELECT buffalo_number, is_active INTO v_buffalo_num, v_buffalo_active
  FROM public.buffaloes
  WHERE id = p_buffalo_id
  FOR UPDATE;

  IF v_buffalo_num IS NULL THEN
    RAISE EXCEPTION 'Buffalo not found';
  END IF;

  IF p_batch_id IS NOT NULL AND v_buffalo_active = FALSE THEN
    RAISE EXCEPTION 'Cannot assign archived buffalo (%) to a batch. Reactivate the buffalo first.', v_buffalo_num;
  END IF;

  IF p_batch_id IS NOT NULL THEN
    SELECT name INTO v_batch_name
    FROM public.buffalo_batches
    WHERE id = p_batch_id AND is_active = TRUE
    FOR SHARE;

    IF v_batch_name IS NULL THEN
      RAISE EXCEPTION 'Target batch not found or archived';
    END IF;
  END IF;

  UPDATE public.buffalo_batch_members
  SET is_current = FALSE,
      assigned_to = GREATEST(assigned_from, v_today)
  WHERE buffalo_id = p_buffalo_id
    AND is_current = TRUE;

  IF p_batch_id IS NULL THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.buffalo_batch_members (
    batch_id,
    buffalo_id,
    batch_name_snapshot,
    buffalo_number_snapshot,
    assigned_from,
    is_current,
    notes,
    assigned_by
  ) VALUES (
    p_batch_id,
    p_buffalo_id,
    v_batch_name,
    v_buffalo_num,
    v_today,
    TRUE,
    p_notes,
    public.current_profile_id()
  )
  RETURNING id INTO v_member_id;

  RETURN v_member_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.safely_delete_or_archive_batch(
  p_batch_id UUID,
  p_hard_delete BOOLEAN DEFAULT FALSE
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
  v_batch_name TEXT;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin access required';
  END IF;

  -- Canonical lock order matching direct DELETE FROM public.buffalo_batches:
  -- Level 0 (balance write lock) -> Level 1 (buffalo_batches FOR UPDATE) ->
  -- Level 2 (buffalo_batch_members) -> Level 3 (buffalo_milk_collections) -> Level 4 (milk_shift_locks).
  PERFORM pg_advisory_xact_lock(hashtext('milk_inventory_balance_write'));

  SELECT name INTO v_batch_name
  FROM public.buffalo_batches
  WHERE id = p_batch_id
  FOR UPDATE;

  IF v_batch_name IS NULL THEN
    RAISE EXCEPTION 'Batch not found';
  END IF;

  UPDATE public.buffalo_batch_members
  SET is_current = FALSE,
      assigned_to = COALESCE(assigned_to, GREATEST(assigned_from, v_today)),
      batch_name_snapshot = COALESCE(NULLIF(BTRIM(batch_name_snapshot), ''), v_batch_name)
  WHERE batch_id = p_batch_id;

  UPDATE public.buffalo_milk_collections
  SET batch_name_snapshot = COALESCE(NULLIF(BTRIM(batch_name_snapshot), ''), v_batch_name)
  WHERE batch_id = p_batch_id;

  IF p_hard_delete THEN
    DELETE FROM public.buffalo_batches WHERE id = p_batch_id;
    RETURN 'deleted_with_history_preserved';
  END IF;

  UPDATE public.buffalo_batches
  SET is_active = FALSE,
      archived_at = NOW()
  WHERE id = p_batch_id;
  RETURN 'archived';
END;
$$;

-- 12. Row Level Security & Least-Privilege Grants (STRICTLY ADMIN-ONLY)
ALTER TABLE public.buffaloes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buffalo_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buffalo_batch_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buffalo_health_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buffalo_vaccinations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buffalo_milk_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.milk_collection_edits_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.milk_distribution_destinations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.milk_distribution ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.milk_distribution_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.milk_shift_locks ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'buffaloes',
    'buffalo_batches',
    'buffalo_batch_members',
    'buffalo_health_records',
    'buffalo_vaccinations',
    'buffalo_milk_collections',
    'milk_collection_edits_audit',
    'milk_distribution_destinations',
    'milk_distribution',
    'milk_distribution_audit',
    'milk_shift_locks'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Admin manage %s" ON public.%I;', t, t);
    EXECUTE format(
      'CREATE POLICY "Admin manage %s" ON public.%I FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));',
      t, t
    );
  END LOOP;
END
$$;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'buffaloes',
    'buffalo_batches',
    'buffalo_batch_members',
    'buffalo_health_records',
    'buffalo_vaccinations',
    'buffalo_milk_collections',
    'milk_collection_edits_audit',
    'milk_distribution_destinations',
    'milk_distribution',
    'milk_distribution_audit'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon;', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated, service_role;', t);
  END LOOP;
END
$$;

-- Lock anchor table: no direct table writes from PUBLIC, anon, or authenticated clients;
-- accessed strictly inside SECURITY DEFINER trigger functions & service_role.
REVOKE ALL ON TABLE public.milk_shift_locks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.milk_shift_locks TO service_role;

-- Internal helpers & trigger functions: blocked from direct PostgREST RPC invocation
REVOKE ALL ON FUNCTION public.populate_batch_member_snapshots() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.populate_batch_member_snapshots() TO service_role;

REVOKE ALL ON FUNCTION public.populate_collection_batch_snapshot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.populate_collection_batch_snapshot() TO service_role;

REVOKE ALL ON FUNCTION public.preserve_batch_history_on_delete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preserve_batch_history_on_delete() TO service_role;

REVOKE ALL ON FUNCTION public.audit_buffalo_milk_collection_update() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_buffalo_milk_collection_update() TO service_role;

REVOKE ALL ON FUNCTION public.audit_milk_distribution_update() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_milk_distribution_update() TO service_role;

REVOKE ALL ON FUNCTION public.acquire_milk_shift_lock(DATE, TEXT, DATE, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_milk_shift_lock(DATE, TEXT, DATE, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.acquire_milk_inventory_balance_lock() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_milk_inventory_balance_lock() TO service_role;

REVOKE ALL ON FUNCTION public.validate_milk_distribution_limit() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_milk_distribution_limit() TO service_role;

REVOKE ALL ON FUNCTION public.validate_milk_shift_slot_balance(DATE, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_milk_shift_slot_balance(DATE, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.guard_milk_distribution_insert_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_milk_distribution_insert_after() TO service_role;

REVOKE ALL ON FUNCTION public.guard_milk_distribution_update_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_milk_distribution_update_after() TO service_role;

REVOKE ALL ON FUNCTION public.guard_milk_distribution_delete_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_milk_distribution_delete_after() TO service_role;

REVOKE ALL ON FUNCTION public.guard_collection_insert_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_collection_insert_after() TO service_role;

REVOKE ALL ON FUNCTION public.guard_collection_update_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_collection_update_after() TO service_role;

REVOKE ALL ON FUNCTION public.guard_collection_delete_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_collection_delete_after() TO service_role;

-- Admin RPCs: granted strictly to authenticated (enforced via public.is_admin()) and service_role
REVOKE ALL ON FUNCTION public.assign_buffalo_to_batch(UUID, UUID, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_buffalo_to_batch(UUID, UUID, DATE, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.safely_delete_or_archive_batch(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.safely_delete_or_archive_batch(UUID, BOOLEAN) TO authenticated, service_role;

COMMIT;
