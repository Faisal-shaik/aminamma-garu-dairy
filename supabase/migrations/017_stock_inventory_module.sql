-- ============================================================================
-- Migration 017: Stock Inventory Management Module (Admin-Only)
-- Aminamma Gari Dairy
--
-- COMPATIBILITY & SECURITY GUARANTEES:
--   * Strictly additive migration; does NOT alter, rename, or drop any existing
--     tables (including Milk Inventory tables from Migration 016).
--   * Wrapped in BEGIN ... COMMIT so schema, triggers, storage, and RLS apply atomically.
--   * Uses verified core helpers from Migrations 001–012:
--       - public.set_updated_at()
--       - public.is_admin()
--       - public.current_profile_id()
--   * Enforces Admin-Only RLS on all tables and revokes access from PUBLIC/anon.
--   * Concurrency-safe balance validation:
--       - Global BEFORE STATEMENT lock (pg_advisory_xact_lock) prevents lock-order deadlocks.
--       - Per-item stock_item_locks row anchor UPSERT forces REPEATABLE READ stale readers
--         to fail safely with SQLSTATE 40001 instead of double-consuming stock.
--       - AFTER STATEMENT triggers enforce Available Stock >= 0 across all multi-row
--         statements unless explicitly authorized on a stock correction override.
--   * Immutable audit trail:
--       - Transaction tables block DELETE so history cannot be erased; reversals and
--         adjustments are used instead, and every insert/update/reversal is logged
--         into public.stock_transaction_audit.
--   * Zero fake stock items, purchases, usage, or wastage rows are inserted.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Stock Categories (Pre-seeded neutral categories + custom admin categories)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CONSTRAINT chk_stock_category_name_nonempty CHECK (BTRIM(name) <> ''),
  description TEXT,
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_categories_name_normalized
  ON public.stock_categories (LOWER(BTRIM(name)));

DROP TRIGGER IF EXISTS trg_stock_categories_updated_at ON public.stock_categories;
CREATE TRIGGER trg_stock_categories_updated_at
  BEFORE UPDATE ON public.stock_categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.stock_categories (name, description, is_system)
VALUES
  ('Cattle Feed & Fodder', 'Dry fodder, green grass, concentrates, mineral mix', TRUE),
  ('Packaging & Containers', 'Milk cans, pouches, bottles, caps, labels', TRUE),
  ('Cleaning & Sanitization', 'Detergents, disinfectants, brushes, hygiene supplies', TRUE),
  ('Veterinary & Supplements', 'Calcium, vitamins, first-aid, farm medical consumables', TRUE),
  ('Equipment & Consumables', 'Milking liners, filters, fuel, farm consumables', TRUE)
ON CONFLICT DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Stock Units (Predefined units + custom admin units)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL CONSTRAINT chk_stock_unit_code_nonempty CHECK (BTRIM(code) <> ''),
  name TEXT NOT NULL CONSTRAINT chk_stock_unit_name_nonempty CHECK (BTRIM(name) <> ''),
  is_predefined BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_units_code_normalized
  ON public.stock_units (LOWER(BTRIM(code)));

DROP TRIGGER IF EXISTS trg_stock_units_updated_at ON public.stock_units;
CREATE TRIGGER trg_stock_units_updated_at
  BEFORE UPDATE ON public.stock_units
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.stock_units (code, name, is_predefined)
VALUES
  ('kg', 'Kilogram (kg)', TRUE),
  ('g', 'Gram (g)', TRUE),
  ('L', 'Litre (L)', TRUE),
  ('ml', 'Millilitre (ml)', TRUE),
  ('bundle', 'Bundle', TRUE),
  ('bag', 'Bag', TRUE),
  ('packet', 'Packet', TRUE),
  ('piece', 'Piece', TRUE),
  ('box', 'Box', TRUE),
  ('bottle', 'Bottle', TRUE),
  ('other', 'Other / Custom Unit', TRUE)
ON CONFLICT DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. Stock Items Master Registry
-- ----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.stock_item_code_seq START 1001;

CREATE TABLE IF NOT EXISTS public.stock_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_code TEXT NOT NULL CONSTRAINT chk_stock_item_code_nonempty CHECK (BTRIM(stock_code) <> ''),
  name TEXT NOT NULL CONSTRAINT chk_stock_item_name_nonempty CHECK (BTRIM(name) <> ''),
  category_id UUID REFERENCES public.stock_categories(id) ON DELETE SET NULL,
  category_name TEXT NOT NULL CONSTRAINT chk_stock_item_category_nonempty CHECK (BTRIM(category_name) <> ''),
  description TEXT,
  base_unit TEXT NOT NULL CONSTRAINT chk_stock_item_unit_nonempty CHECK (BTRIM(base_unit) <> ''),
  opening_quantity NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (opening_quantity >= 0),
  opening_rate NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (opening_rate >= 0),
  min_alert_quantity NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (min_alert_quantity >= 0),
  storage_location TEXT,
  supplier_name TEXT,
  supplier_contact TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  archived_at TIMESTAMPTZ,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_items_code_normalized
  ON public.stock_items (UPPER(BTRIM(stock_code)));

CREATE INDEX IF NOT EXISTS idx_stock_items_active_category
  ON public.stock_items (is_active, category_name, name);

CREATE OR REPLACE FUNCTION public.assign_default_stock_code()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NULLIF(BTRIM(COALESCE(NEW.stock_code, '')), '') IS NULL THEN
    NEW.stock_code := 'STK-' || LPAD(nextval('public.stock_item_code_seq')::TEXT, 4, '0');
  ELSE
    NEW.stock_code := UPPER(BTRIM(NEW.stock_code));
  END IF;
  NEW.name := BTRIM(NEW.name);
  NEW.category_name := BTRIM(NEW.category_name);
  NEW.base_unit := BTRIM(NEW.base_unit);

  IF TG_OP = 'UPDATE' AND LOWER(NEW.base_unit) IS DISTINCT FROM LOWER(BTRIM(OLD.base_unit)) THEN
    IF EXISTS (SELECT 1 FROM public.stock_purchases WHERE stock_item_id = OLD.id)
       OR EXISTS (SELECT 1 FROM public.stock_daily_usage WHERE stock_item_id = OLD.id)
       OR EXISTS (SELECT 1 FROM public.stock_wastage_adjustments WHERE stock_item_id = OLD.id) THEN
      RAISE EXCEPTION 'Cannot change base unit for "%" from "%" to "%" after stock movements exist.',
        OLD.name, OLD.base_unit, NEW.base_unit;
    END IF;
  END IF;

  IF NEW.is_active = FALSE AND NEW.archived_at IS NULL THEN
    NEW.archived_at := NOW();
  ELSIF NEW.is_active = TRUE THEN
    NEW.archived_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stock_items_default_code ON public.stock_items;
CREATE TRIGGER trg_stock_items_default_code
  BEFORE INSERT OR UPDATE ON public.stock_items
  FOR EACH ROW EXECUTE FUNCTION public.assign_default_stock_code();

DROP TRIGGER IF EXISTS trg_stock_items_updated_at ON public.stock_items;
CREATE TRIGGER trg_stock_items_updated_at
  BEFORE UPDATE ON public.stock_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Custom Per-Item Unit Conversions (Never assumed globally)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_unit_conversions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_item_id UUID NOT NULL REFERENCES public.stock_items(id) ON DELETE RESTRICT,
  from_unit TEXT NOT NULL CONSTRAINT chk_stock_conv_from_nonempty CHECK (BTRIM(from_unit) <> ''),
  to_unit TEXT NOT NULL CONSTRAINT chk_stock_conv_to_nonempty CHECK (BTRIM(to_unit) <> ''),
  conversion_factor NUMERIC(14, 6) NOT NULL CHECK (conversion_factor > 0),
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_stock_conv_distinct_units CHECK (LOWER(BTRIM(from_unit)) <> LOWER(BTRIM(to_unit)))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_conv_item_from_unit
  ON public.stock_unit_conversions (stock_item_id, LOWER(BTRIM(from_unit)));

DROP TRIGGER IF EXISTS trg_stock_unit_conversions_updated_at ON public.stock_unit_conversions;
CREATE TRIGGER trg_stock_unit_conversions_updated_at
  BEFORE UPDATE ON public.stock_unit_conversions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Stock Purchases (Immutable history — no DELETE; use reversal/adjustment)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_item_id UUID NOT NULL REFERENCES public.stock_items(id) ON DELETE RESTRICT,
  stock_item_name_snapshot TEXT NOT NULL,
  purchase_date DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::DATE),
  supplier_name TEXT NOT NULL CONSTRAINT chk_stock_purchase_supplier_nonempty CHECK (BTRIM(supplier_name) <> ''),
  invoice_number TEXT,
  quantity_entered NUMERIC(14, 4) NOT NULL CHECK (quantity_entered > 0),
  unit_entered TEXT NOT NULL CONSTRAINT chk_stock_purchase_unit_nonempty CHECK (BTRIM(unit_entered) <> ''),
  conversion_factor_used NUMERIC(14, 6) NOT NULL DEFAULT 1 CHECK (conversion_factor_used > 0),
  quantity_base NUMERIC(14, 4) NOT NULL CHECK (quantity_base > 0),
  base_unit_snapshot TEXT NOT NULL,
  price_per_entered_unit NUMERIC(12, 4) NOT NULL CHECK (price_per_entered_unit >= 0),
  additional_expenses NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (additional_expenses >= 0),
  subtotal_cost NUMERIC(14, 2) GENERATED ALWAYS AS (ROUND(quantity_entered * price_per_entered_unit, 2)) STORED,
  total_cost NUMERIC(14, 2) GENERATED ALWAYS AS (ROUND(quantity_entered * price_per_entered_unit + additional_expenses, 2)) STORED,
  payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'pending', 'partially_paid')),
  amount_paid NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  invoice_attachment_url TEXT,
  invoice_attachment_name TEXT,
  notes TEXT,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_edit_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_purchases_item_date
  ON public.stock_purchases (stock_item_id, purchase_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_stock_purchases_supplier
  ON public.stock_purchases (LOWER(BTRIM(supplier_name)), purchase_date DESC);

DROP TRIGGER IF EXISTS trg_stock_purchases_updated_at ON public.stock_purchases;
CREATE TRIGGER trg_stock_purchases_updated_at
  BEFORE UPDATE ON public.stock_purchases
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Daily Stock Usage (Multiple entries/day, audited updates, no DELETE)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_daily_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_item_id UUID NOT NULL REFERENCES public.stock_items(id) ON DELETE RESTRICT,
  stock_item_name_snapshot TEXT NOT NULL,
  usage_date DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::DATE),
  quantity_entered NUMERIC(14, 4) NOT NULL CHECK (quantity_entered > 0),
  unit_entered TEXT NOT NULL CONSTRAINT chk_stock_usage_unit_nonempty CHECK (BTRIM(unit_entered) <> ''),
  conversion_factor_used NUMERIC(14, 6) NOT NULL DEFAULT 1 CHECK (conversion_factor_used > 0),
  quantity_base NUMERIC(14, 4) NOT NULL CHECK (quantity_base > 0),
  base_unit_snapshot TEXT NOT NULL,
  purpose TEXT NOT NULL CONSTRAINT chk_stock_usage_purpose_nonempty CHECK (BTRIM(purpose) <> ''),
  used_where TEXT NOT NULL CONSTRAINT chk_stock_usage_where_nonempty CHECK (BTRIM(used_where) <> ''),
  recorded_by_name TEXT,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes TEXT,
  last_edit_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_usage_item_date
  ON public.stock_daily_usage (stock_item_id, usage_date DESC, created_at DESC);

DROP TRIGGER IF EXISTS trg_stock_daily_usage_updated_at ON public.stock_daily_usage;
CREATE TRIGGER trg_stock_daily_usage_updated_at
  BEFORE UPDATE ON public.stock_daily_usage
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. Stock Wastage & Adjustments (Includes returns & authorized corrections)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_wastage_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_item_id UUID NOT NULL REFERENCES public.stock_items(id) ON DELETE RESTRICT,
  stock_item_name_snapshot TEXT NOT NULL,
  transaction_date DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::DATE),
  transaction_type TEXT NOT NULL CHECK (
    transaction_type IN (
      'damaged',
      'expired',
      'spillage_wastage',
      'positive_adjustment',
      'negative_adjustment',
      'returned_to_supplier',
      'received_as_return'
    )
  ),
  quantity_entered NUMERIC(14, 4) NOT NULL CHECK (quantity_entered > 0),
  unit_entered TEXT NOT NULL CONSTRAINT chk_stock_adj_unit_nonempty CHECK (BTRIM(unit_entered) <> ''),
  conversion_factor_used NUMERIC(14, 6) NOT NULL DEFAULT 1 CHECK (conversion_factor_used > 0),
  quantity_base NUMERIC(14, 4) NOT NULL CHECK (quantity_base > 0),
  base_unit_snapshot TEXT NOT NULL,
  reason TEXT NOT NULL CONSTRAINT chk_stock_adj_reason_nonempty CHECK (BTRIM(reason) <> ''),
  allow_negative_override BOOLEAN NOT NULL DEFAULT FALSE,
  related_transaction_id UUID,
  recorded_by_name TEXT,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes TEXT,
  last_edit_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_stock_override_only_neg_adj CHECK (
    allow_negative_override = FALSE OR transaction_type = 'negative_adjustment'
  )
);

CREATE INDEX IF NOT EXISTS idx_stock_wastage_item_date
  ON public.stock_wastage_adjustments (stock_item_id, transaction_date DESC, created_at DESC);

DROP TRIGGER IF EXISTS trg_stock_wastage_adj_updated_at ON public.stock_wastage_adjustments;
CREATE TRIGGER trg_stock_wastage_adj_updated_at
  BEFORE UPDATE ON public.stock_wastage_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. Immutable Transaction Audit Trail (No FK cascade; preserves editor UUID)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_transaction_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name TEXT NOT NULL,
  record_id UUID NOT NULL,
  stock_item_id UUID NOT NULL,
  action_type TEXT NOT NULL CHECK (action_type IN ('INSERT', 'UPDATE', 'REVERSAL')),
  previous_data JSONB,
  new_data JSONB,
  reason TEXT,
  edited_by UUID,
  edited_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_audit_item_time
  ON public.stock_transaction_audit (stock_item_id, edited_at DESC);

CREATE INDEX IF NOT EXISTS idx_stock_audit_record
  ON public.stock_transaction_audit (table_name, record_id, edited_at DESC);

-- ----------------------------------------------------------------------------
-- 9. Concurrency Lock Anchor Table (REPEATABLE READ 40001 + Balance Guard)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_item_locks (
  stock_item_id UUID PRIMARY KEY,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.acquire_stock_inventory_balance_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- Canonical Level 0 lock acquired BEFORE STATEMENT on all stock balance tables
  PERFORM pg_advisory_xact_lock(hashtext('stock_inventory_balance_write'));
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.acquire_stock_item_lock(p_item_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF p_item_id IS NULL THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('stock_inventory_item:' || p_item_id::TEXT));
  INSERT INTO public.stock_item_locks (stock_item_id, updated_at)
  VALUES (p_item_id, NOW())
  ON CONFLICT (stock_item_id) DO UPDATE
    SET updated_at = EXCLUDED.updated_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.acquire_stock_balance_lock_on_profile_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- Canonical Level 0 lock before row locks on public.profiles trigger ON DELETE SET NULL cascades
  PERFORM pg_advisory_xact_lock(hashtext('stock_inventory_balance_write'));
  RETURN NULL;
END;
$$;

-- Server-side conversion validation & base quantity computation BEFORE INSERT/UPDATE
CREATE OR REPLACE FUNCTION public.prepare_stock_movement_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_item_name TEXT;
  v_base_unit TEXT;
  v_is_active BOOLEAN;
  v_factor NUMERIC(14, 6);
BEGIN
  -- Fix 5: Pure FK cleanup from profile deletion (only recorded_by -> NULL) exits cleanly
  IF TG_OP = 'UPDATE' AND OLD.recorded_by IS NOT NULL AND NEW.recorded_by IS NULL
     AND NEW.stock_item_id IS NOT DISTINCT FROM OLD.stock_item_id
     AND NEW.quantity_entered IS NOT DISTINCT FROM OLD.quantity_entered
     AND LOWER(BTRIM(NEW.unit_entered)) IS NOT DISTINCT FROM LOWER(BTRIM(OLD.unit_entered)) THEN
    RETURN NEW;
  END IF;

  PERFORM public.acquire_stock_item_lock(NEW.stock_item_id);

  IF TG_OP = 'UPDATE' AND OLD.stock_item_id IS DISTINCT FROM NEW.stock_item_id THEN
    PERFORM public.acquire_stock_item_lock(OLD.stock_item_id);
  END IF;

  SELECT name, base_unit, is_active
  INTO v_item_name, v_base_unit, v_is_active
  FROM public.stock_items
  WHERE id = NEW.stock_item_id;

  IF v_item_name IS NULL THEN
    RAISE EXCEPTION 'Invalid stock item reference (%): item does not exist.', NEW.stock_item_id;
  END IF;

  IF TG_OP = 'INSERT' AND v_is_active = FALSE THEN
    RAISE EXCEPTION 'Stock item "%" is archived. Reactivate it before recording new movements.', v_item_name;
  END IF;

  -- Fix 3: On UPDATE, preserve historical conversion snapshots unless item, entered quantity, or entered unit actually changed
  IF TG_OP = 'UPDATE'
     AND NEW.stock_item_id IS NOT DISTINCT FROM OLD.stock_item_id
     AND NEW.quantity_entered IS NOT DISTINCT FROM OLD.quantity_entered
     AND LOWER(BTRIM(NEW.unit_entered)) IS NOT DISTINCT FROM LOWER(BTRIM(OLD.unit_entered)) THEN
    NEW.stock_item_name_snapshot := OLD.stock_item_name_snapshot;
    NEW.base_unit_snapshot := OLD.base_unit_snapshot;
    NEW.unit_entered := OLD.unit_entered;
    NEW.conversion_factor_used := OLD.conversion_factor_used;
    NEW.quantity_base := OLD.quantity_base;
    RETURN NEW;
  END IF;

  NEW.stock_item_name_snapshot := v_item_name;
  NEW.base_unit_snapshot := v_base_unit;
  NEW.unit_entered := BTRIM(NEW.unit_entered);

  IF LOWER(BTRIM(NEW.unit_entered)) = LOWER(BTRIM(v_base_unit)) THEN
    v_factor := 1;
  ELSE
    SELECT conversion_factor
    INTO v_factor
    FROM public.stock_unit_conversions
    WHERE stock_item_id = NEW.stock_item_id
      AND LOWER(BTRIM(from_unit)) = LOWER(BTRIM(NEW.unit_entered))
      AND LOWER(BTRIM(to_unit)) = LOWER(BTRIM(v_base_unit))
      AND is_active = TRUE;

    IF v_factor IS NULL THEN
      RAISE EXCEPTION 'No unit conversion configured for "%" from "%" to "%". Configure conversion first.',
        v_item_name, NEW.unit_entered, v_base_unit;
    END IF;
  END IF;

  NEW.conversion_factor_used := v_factor;
  NEW.quantity_base := ROUND(NEW.quantity_entered * v_factor, 4);

  IF TG_OP = 'INSERT' THEN
    NEW.recorded_by := COALESCE(public.current_profile_id(), NEW.recorded_by);
  ELSIF NEW.recorded_by IS NULL THEN
    NEW.recorded_by := OLD.recorded_by;
  END IF;

  RETURN NEW;
END;
$$;

-- Prevent destructive deletion of movement history
CREATE OR REPLACE FUNCTION public.prevent_stock_history_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Stock transaction history cannot be deleted. Record a reversal or adjustment entry instead.';
END;
$$;

-- Fix 4: Enforce immutable append-only audit log
CREATE OR REPLACE FUNCTION public.prevent_stock_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Stock transaction audit log is immutable and cannot be modified or deleted.';
END;
$$;

-- Validate that non-override available stock never drops below zero
CREATE OR REPLACE FUNCTION public.validate_stock_item_balance(
  p_item_id UUID,
  p_allow_negative_override BOOLEAN DEFAULT FALSE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_item_name TEXT;
  v_opening NUMERIC(14, 4);
  v_purchases NUMERIC(14, 4);
  v_usage NUMERIC(14, 4);
  v_pos_adj NUMERIC(14, 4);
  v_neg_adj NUMERIC(14, 4);
  v_available NUMERIC(14, 4);
BEGIN
  IF p_item_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM public.acquire_stock_item_lock(p_item_id);

  SELECT name, opening_quantity
  INTO v_item_name, v_opening
  FROM public.stock_items
  WHERE id = p_item_id;

  IF v_item_name IS NULL THEN
    RETURN;
  END IF;

  SELECT COALESCE(SUM(quantity_base), 0)
  INTO v_purchases
  FROM public.stock_purchases
  WHERE stock_item_id = p_item_id;

  SELECT COALESCE(SUM(quantity_base), 0)
  INTO v_usage
  FROM public.stock_daily_usage
  WHERE stock_item_id = p_item_id;

  SELECT
    COALESCE(SUM(quantity_base) FILTER (WHERE transaction_type IN ('positive_adjustment', 'received_as_return')), 0),
    COALESCE(SUM(quantity_base) FILTER (WHERE transaction_type IN ('damaged', 'expired', 'spillage_wastage', 'negative_adjustment', 'returned_to_supplier')), 0)
  INTO v_pos_adj, v_neg_adj
  FROM public.stock_wastage_adjustments
  WHERE stock_item_id = p_item_id;

  v_available := v_opening + v_purchases + v_pos_adj - v_usage - v_neg_adj;

  IF v_available < 0 AND NOT COALESCE(p_allow_negative_override, FALSE) THEN
    RAISE EXCEPTION 'Insufficient stock for "%": resulting available stock (%) cannot be negative.',
      v_item_name, ROUND(v_available, 4);
  END IF;
END;
$$;

-- Fix 2: Scope balance validation on stock_items updates strictly to opening_quantity reductions
CREATE OR REPLACE FUNCTION public.guard_stock_items_after()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_item_id UUID;
BEGIN
  FOR v_item_id IN (
    SELECT DISTINCT nr.id
    FROM new_rows nr
    JOIN old_rows o ON o.id = nr.id
    WHERE nr.opening_quantity < o.opening_quantity
  ) LOOP
    PERFORM public.validate_stock_item_balance(v_item_id, FALSE);
  END LOOP;
  RETURN NULL;
END;
$$;

-- Statement-level balance guards (support multi-row INSERT/UPDATE cleanly)
CREATE OR REPLACE FUNCTION public.guard_stock_purchases_after()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_item_id UUID;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    FOR v_item_id IN (
      SELECT o.stock_item_id
      FROM old_rows o
      JOIN new_rows nr ON nr.id = o.id
      WHERE nr.quantity_base IS DISTINCT FROM o.quantity_base
         OR nr.stock_item_id IS DISTINCT FROM o.stock_item_id
      UNION
      SELECT nr.stock_item_id
      FROM old_rows o
      JOIN new_rows nr ON nr.id = o.id
      WHERE nr.quantity_base IS DISTINCT FROM o.quantity_base
         OR nr.stock_item_id IS DISTINCT FROM o.stock_item_id
    ) LOOP
      PERFORM public.validate_stock_item_balance(v_item_id, FALSE);
    END LOOP;
  ELSE
    FOR v_item_id IN (
      SELECT DISTINCT stock_item_id FROM new_rows
    ) LOOP
      PERFORM public.validate_stock_item_balance(v_item_id, FALSE);
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_stock_usage_after()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_item_id UUID;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    FOR v_item_id IN (
      SELECT o.stock_item_id
      FROM old_rows o
      JOIN new_rows nr ON nr.id = o.id
      WHERE nr.quantity_base IS DISTINCT FROM o.quantity_base
         OR nr.stock_item_id IS DISTINCT FROM o.stock_item_id
      UNION
      SELECT nr.stock_item_id
      FROM old_rows o
      JOIN new_rows nr ON nr.id = o.id
      WHERE nr.quantity_base IS DISTINCT FROM o.quantity_base
         OR nr.stock_item_id IS DISTINCT FROM o.stock_item_id
    ) LOOP
      PERFORM public.validate_stock_item_balance(v_item_id, FALSE);
    END LOOP;
  ELSE
    FOR v_item_id IN (
      SELECT DISTINCT stock_item_id FROM new_rows
    ) LOOP
      PERFORM public.validate_stock_item_balance(v_item_id, FALSE);
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_stock_adjustments_after()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_rec RECORD;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    FOR v_rec IN (
      WITH changed_rows AS (
        SELECT
          o.stock_item_id AS old_item_id,
          o.transaction_type AS old_type,
          o.quantity_base AS old_qty,
          o.allow_negative_override AS old_override,
          nr.stock_item_id AS new_item_id,
          nr.transaction_type AS new_type,
          nr.quantity_base AS new_qty,
          nr.allow_negative_override AS new_override
        FROM old_rows o
        JOIN new_rows nr ON nr.id = o.id
        WHERE nr.quantity_base IS DISTINCT FROM o.quantity_base
           OR nr.stock_item_id IS DISTINCT FROM o.stock_item_id
           OR nr.transaction_type IS DISTINCT FROM o.transaction_type
           OR nr.allow_negative_override IS DISTINCT FROM o.allow_negative_override
      ),
      affected_items AS (
        SELECT old_item_id AS stock_item_id FROM changed_rows
        UNION
        SELECT new_item_id AS stock_item_id FROM changed_rows
      )
      SELECT
        a.stock_item_id,
        (
          COALESCE(BOOL_OR(c.new_item_id = a.stock_item_id AND c.new_override AND c.new_type = 'negative_adjustment'), FALSE)
          AND NOT COALESCE(
            BOOL_OR(
              c.new_item_id = a.stock_item_id
              AND (
                c.new_type IN ('damaged', 'expired', 'spillage_wastage', 'returned_to_supplier')
                OR (c.new_type = 'negative_adjustment' AND NOT c.new_override)
              )
              AND (
                c.old_item_id IS DISTINCT FROM c.new_item_id
                OR c.old_type IS DISTINCT FROM c.new_type
                OR c.old_override IS DISTINCT FROM c.new_override
                OR c.new_qty > c.old_qty
              )
            ),
            FALSE
          )
        ) AS allow_override
      FROM affected_items a
      LEFT JOIN changed_rows c ON c.old_item_id = a.stock_item_id OR c.new_item_id = a.stock_item_id
      GROUP BY a.stock_item_id
    ) LOOP
      PERFORM public.validate_stock_item_balance(v_rec.stock_item_id, v_rec.allow_override);
    END LOOP;
  ELSE
    FOR v_rec IN (
      SELECT
        nr.stock_item_id,
        (
          COALESCE(BOOL_OR(nr.allow_negative_override AND nr.transaction_type = 'negative_adjustment'), FALSE)
          AND NOT COALESCE(
            BOOL_OR(
              nr.transaction_type IN ('damaged', 'expired', 'spillage_wastage', 'returned_to_supplier')
              OR (nr.transaction_type = 'negative_adjustment' AND NOT nr.allow_negative_override)
            ),
            FALSE
          )
        ) AS allow_override
      FROM new_rows nr
      GROUP BY nr.stock_item_id
    ) LOOP
      PERFORM public.validate_stock_item_balance(v_rec.stock_item_id, v_rec.allow_override);
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;

-- Fix 1 & Fix 5: Table-agnostic JSONB audit logging trigger (avoids 42703 on missing fields and skips profile-delete SET NULL noise)
CREATE OR REPLACE FUNCTION public.log_stock_transaction_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_editor_id UUID;
  v_reason TEXT;
  v_action TEXT;
  v_new_json JSONB;
  v_old_json JSONB;
  v_related_tx TEXT;
  v_adj_reason TEXT;
BEGIN
  v_new_json := to_jsonb(NEW);
  v_editor_id := COALESCE(public.current_profile_id(), NEW.recorded_by);

  IF TG_OP = 'INSERT' THEN
    IF TG_TABLE_NAME = 'stock_wastage_adjustments' THEN
      v_related_tx := NULLIF(BTRIM(COALESCE(v_new_json ->> 'related_transaction_id', '')), '');
      v_adj_reason := NULLIF(BTRIM(COALESCE(v_new_json ->> 'reason', '')), '');
      v_action := CASE WHEN v_related_tx IS NOT NULL THEN 'REVERSAL' ELSE 'INSERT' END;
      v_reason := COALESCE(v_adj_reason, 'Wastage / adjustment entry');
    ELSE
      v_action := 'INSERT';
      v_reason := COALESCE(NULLIF(BTRIM(COALESCE(v_new_json ->> 'notes', '')), ''), 'Initial entry');
    END IF;

    INSERT INTO public.stock_transaction_audit (
      table_name, record_id, stock_item_id, action_type, previous_data, new_data, reason, edited_by
    ) VALUES (
      TG_TABLE_NAME, NEW.id, NEW.stock_item_id, v_action, NULL, v_new_json, v_reason, v_editor_id
    );
  ELSIF TG_OP = 'UPDATE' THEN
    v_old_json := to_jsonb(OLD);
    IF (v_old_json - 'recorded_by' - 'updated_at') = (v_new_json - 'recorded_by' - 'updated_at')
       AND OLD.recorded_by IS NOT NULL
       AND NEW.recorded_by IS NULL THEN
      RETURN NEW;
    END IF;

    v_reason := COALESCE(
      NULLIF(BTRIM(COALESCE(v_new_json ->> 'last_edit_reason', '')), ''),
      'Updated by administrator'
    );
    INSERT INTO public.stock_transaction_audit (
      table_name, record_id, stock_item_id, action_type, previous_data, new_data, reason, edited_by
    ) VALUES (
      TG_TABLE_NAME, NEW.id, NEW.stock_item_id, 'UPDATE', v_old_json, v_new_json, v_reason, v_editor_id
    );
  END IF;
  RETURN NEW;
END;
$$;

-- Wire Triggers Across All Balance Tables (Canonical Order: Lock -> Prepare -> Audit -> Statement Guard)
DROP TRIGGER IF EXISTS trg_profiles_stock_balance_lock_delete ON public.profiles;
CREATE TRIGGER trg_profiles_stock_balance_lock_delete
  BEFORE DELETE ON public.profiles
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_stock_balance_lock_on_profile_delete();

DROP TRIGGER IF EXISTS trg_stock_items_balance_lock ON public.stock_items;
CREATE TRIGGER trg_stock_items_balance_lock
  BEFORE INSERT OR UPDATE OR DELETE ON public.stock_items
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_stock_inventory_balance_lock();

DROP TRIGGER IF EXISTS trg_stock_purchases_balance_lock ON public.stock_purchases;
CREATE TRIGGER trg_stock_purchases_balance_lock
  BEFORE INSERT OR UPDATE OR DELETE ON public.stock_purchases
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_stock_inventory_balance_lock();

DROP TRIGGER IF EXISTS trg_stock_usage_balance_lock ON public.stock_daily_usage;
CREATE TRIGGER trg_stock_usage_balance_lock
  BEFORE INSERT OR UPDATE OR DELETE ON public.stock_daily_usage
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_stock_inventory_balance_lock();

DROP TRIGGER IF EXISTS trg_stock_adj_balance_lock ON public.stock_wastage_adjustments;
CREATE TRIGGER trg_stock_adj_balance_lock
  BEFORE INSERT OR UPDATE OR DELETE ON public.stock_wastage_adjustments
  FOR EACH STATEMENT EXECUTE FUNCTION public.acquire_stock_inventory_balance_lock();

-- Prepare & Prevent Delete
DROP TRIGGER IF EXISTS trg_stock_purchases_prepare ON public.stock_purchases;
CREATE TRIGGER trg_stock_purchases_prepare
  BEFORE INSERT OR UPDATE ON public.stock_purchases
  FOR EACH ROW EXECUTE FUNCTION public.prepare_stock_movement_row();

DROP TRIGGER IF EXISTS trg_stock_usage_prepare ON public.stock_daily_usage;
CREATE TRIGGER trg_stock_usage_prepare
  BEFORE INSERT OR UPDATE ON public.stock_daily_usage
  FOR EACH ROW EXECUTE FUNCTION public.prepare_stock_movement_row();

DROP TRIGGER IF EXISTS trg_stock_adj_prepare ON public.stock_wastage_adjustments;
CREATE TRIGGER trg_stock_adj_prepare
  BEFORE INSERT OR UPDATE ON public.stock_wastage_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.prepare_stock_movement_row();

DROP TRIGGER IF EXISTS trg_stock_purchases_no_delete ON public.stock_purchases;
CREATE TRIGGER trg_stock_purchases_no_delete
  BEFORE DELETE ON public.stock_purchases
  FOR EACH ROW EXECUTE FUNCTION public.prevent_stock_history_delete();

DROP TRIGGER IF EXISTS trg_stock_usage_no_delete ON public.stock_daily_usage;
CREATE TRIGGER trg_stock_usage_no_delete
  BEFORE DELETE ON public.stock_daily_usage
  FOR EACH ROW EXECUTE FUNCTION public.prevent_stock_history_delete();

DROP TRIGGER IF EXISTS trg_stock_adj_no_delete ON public.stock_wastage_adjustments;
CREATE TRIGGER trg_stock_adj_no_delete
  BEFORE DELETE ON public.stock_wastage_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.prevent_stock_history_delete();

-- Statement-level balance checks
DROP TRIGGER IF EXISTS trg_stock_items_update_after ON public.stock_items;
CREATE TRIGGER trg_stock_items_update_after
  AFTER UPDATE ON public.stock_items
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_stock_items_after();

DROP TRIGGER IF EXISTS trg_stock_purchases_insert_after ON public.stock_purchases;
CREATE TRIGGER trg_stock_purchases_insert_after
  AFTER INSERT ON public.stock_purchases
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_stock_purchases_after();

DROP TRIGGER IF EXISTS trg_stock_purchases_update_after ON public.stock_purchases;
CREATE TRIGGER trg_stock_purchases_update_after
  AFTER UPDATE ON public.stock_purchases
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_stock_purchases_after();

DROP TRIGGER IF EXISTS trg_stock_usage_insert_after ON public.stock_daily_usage;
CREATE TRIGGER trg_stock_usage_insert_after
  AFTER INSERT ON public.stock_daily_usage
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_stock_usage_after();

DROP TRIGGER IF EXISTS trg_stock_usage_update_after ON public.stock_daily_usage;
CREATE TRIGGER trg_stock_usage_update_after
  AFTER UPDATE ON public.stock_daily_usage
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_stock_usage_after();

DROP TRIGGER IF EXISTS trg_stock_adj_insert_after ON public.stock_wastage_adjustments;
CREATE TRIGGER trg_stock_adj_insert_after
  AFTER INSERT ON public.stock_wastage_adjustments
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_stock_adjustments_after();

DROP TRIGGER IF EXISTS trg_stock_adj_update_after ON public.stock_wastage_adjustments;
CREATE TRIGGER trg_stock_adj_update_after
  AFTER UPDATE ON public.stock_wastage_adjustments
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_stock_adjustments_after();

-- Audit logging triggers
DROP TRIGGER IF EXISTS trg_stock_purchases_audit ON public.stock_purchases;
CREATE TRIGGER trg_stock_purchases_audit
  AFTER INSERT OR UPDATE ON public.stock_purchases
  FOR EACH ROW EXECUTE FUNCTION public.log_stock_transaction_audit();

DROP TRIGGER IF EXISTS trg_stock_usage_audit ON public.stock_daily_usage;
CREATE TRIGGER trg_stock_usage_audit
  AFTER INSERT OR UPDATE ON public.stock_daily_usage
  FOR EACH ROW EXECUTE FUNCTION public.log_stock_transaction_audit();

DROP TRIGGER IF EXISTS trg_stock_adj_audit ON public.stock_wastage_adjustments;
CREATE TRIGGER trg_stock_adj_audit
  AFTER INSERT OR UPDATE ON public.stock_wastage_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.log_stock_transaction_audit();

DROP TRIGGER IF EXISTS trg_stock_audit_immutable ON public.stock_transaction_audit;
CREATE TRIGGER trg_stock_audit_immutable
  BEFORE UPDATE OR DELETE ON public.stock_transaction_audit
  FOR EACH ROW EXECUTE FUNCTION public.prevent_stock_audit_mutation();

-- ----------------------------------------------------------------------------
-- 10. Private Storage Bucket for Purchase Invoice Attachments (Admin-Only)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'stock-invoices',
  'stock-invoices',
  FALSE,
  5242880,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
  SET public = FALSE,
      file_size_limit = 5242880,
      allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS "Admin read stock invoices" ON storage.objects;
CREATE POLICY "Admin read stock invoices"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'stock-invoices' AND (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin upload stock invoices" ON storage.objects;
CREATE POLICY "Admin upload stock invoices"
  ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'stock-invoices' AND (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin update stock invoices" ON storage.objects;
CREATE POLICY "Admin update stock invoices"
  ON storage.objects FOR UPDATE
  USING (bucket_id = 'stock-invoices' AND (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin delete stock invoices" ON storage.objects;
CREATE POLICY "Admin delete stock invoices"
  ON storage.objects FOR DELETE
  USING (bucket_id = 'stock-invoices' AND (SELECT public.is_admin()));

-- ----------------------------------------------------------------------------
-- 11. Row Level Security & Least-Privilege Grants (STRICTLY ADMIN-ONLY)
-- ----------------------------------------------------------------------------
ALTER TABLE public.stock_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_unit_conversions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_daily_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_wastage_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transaction_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_item_locks ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'stock_categories',
    'stock_units',
    'stock_items',
    'stock_unit_conversions',
    'stock_purchases',
    'stock_daily_usage',
    'stock_wastage_adjustments',
    'stock_transaction_audit',
    'stock_item_locks'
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

-- Audit table strictly read-only via RLS & grants (SECURITY DEFINER triggers write audit entries)
DROP POLICY IF EXISTS "Admin manage stock_transaction_audit" ON public.stock_transaction_audit;
DROP POLICY IF EXISTS "Admin view stock_transaction_audit" ON public.stock_transaction_audit;
CREATE POLICY "Admin view stock_transaction_audit"
  ON public.stock_transaction_audit
  FOR SELECT
  USING ((SELECT public.is_admin()));

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'stock_categories',
    'stock_units',
    'stock_items',
    'stock_unit_conversions',
    'stock_purchases',
    'stock_daily_usage',
    'stock_wastage_adjustments'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon;', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated, service_role;', t);
  END LOOP;
END
$$;

REVOKE ALL ON TABLE public.stock_transaction_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.stock_transaction_audit TO authenticated;
GRANT SELECT, INSERT ON TABLE public.stock_transaction_audit TO service_role;

REVOKE ALL ON TABLE public.stock_item_locks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.stock_item_locks TO service_role;

REVOKE USAGE ON SEQUENCE public.stock_item_code_seq FROM PUBLIC, anon;
GRANT USAGE ON SEQUENCE public.stock_item_code_seq TO authenticated, service_role;

-- Internal triggers/helpers blocked from direct PostgREST RPC invocation
REVOKE ALL ON FUNCTION public.assign_default_stock_code() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_default_stock_code() TO service_role;

REVOKE ALL ON FUNCTION public.acquire_stock_inventory_balance_lock() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_stock_inventory_balance_lock() TO service_role;

REVOKE ALL ON FUNCTION public.acquire_stock_item_lock(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_stock_item_lock(UUID) TO service_role;

REVOKE ALL ON FUNCTION public.prepare_stock_movement_row() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_stock_movement_row() TO service_role;

REVOKE ALL ON FUNCTION public.prevent_stock_history_delete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prevent_stock_history_delete() TO service_role;

REVOKE ALL ON FUNCTION public.prevent_stock_audit_mutation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prevent_stock_audit_mutation() TO service_role;

REVOKE ALL ON FUNCTION public.acquire_stock_balance_lock_on_profile_delete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_stock_balance_lock_on_profile_delete() TO service_role;

REVOKE ALL ON FUNCTION public.validate_stock_item_balance(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_stock_item_balance(UUID, BOOLEAN) TO service_role;

REVOKE ALL ON FUNCTION public.guard_stock_items_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_stock_items_after() TO service_role;

REVOKE ALL ON FUNCTION public.guard_stock_purchases_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_stock_purchases_after() TO service_role;

REVOKE ALL ON FUNCTION public.guard_stock_usage_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_stock_usage_after() TO service_role;

REVOKE ALL ON FUNCTION public.guard_stock_adjustments_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_stock_adjustments_after() TO service_role;

REVOKE ALL ON FUNCTION public.log_stock_transaction_audit() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_stock_transaction_audit() TO service_role;

COMMIT;
