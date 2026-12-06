-- ============================================================================
-- Migration 003: Milk Collections, Quality Records, Rate Charts & Inventory
-- Aminamma Garu Dairy
-- ============================================================================

-- 10. Milk Collections table
CREATE TABLE IF NOT EXISTS public.milk_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_date DATE NOT NULL DEFAULT CURRENT_DATE,
  shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening')),
  milk_type TEXT NOT NULL CHECK (milk_type IN ('buffalo', 'cow')),
  quantity_litres NUMERIC(10, 3) NOT NULL CHECK (quantity_litres > 0),
  fat_percentage NUMERIC(5, 2) CHECK (fat_percentage >= 0 AND fat_percentage <= 20),
  snf_percentage NUMERIC(5, 2) CHECK (snf_percentage >= 0 AND snf_percentage <= 20),
  quality_remarks TEXT,
  notes TEXT,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_milk_collections_date ON public.milk_collections(collection_date DESC);
CREATE INDEX IF NOT EXISTS idx_milk_collections_type_shift ON public.milk_collections(milk_type, shift);

CREATE TRIGGER trg_milk_collections_updated_at
  BEFORE UPDATE ON public.milk_collections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 11. Milk Quality Records table (optional detailed lab/lactometer readings)
CREATE TABLE IF NOT EXISTS public.milk_quality_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id UUID REFERENCES public.milk_collections(id) ON DELETE CASCADE,
  test_date DATE NOT NULL DEFAULT CURRENT_DATE,
  shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening')),
  milk_type TEXT NOT NULL CHECK (milk_type IN ('buffalo', 'cow')),
  fat_percentage NUMERIC(5, 2) CHECK (fat_percentage >= 0 AND fat_percentage <= 20),
  snf_percentage NUMERIC(5, 2) CHECK (snf_percentage >= 0 AND snf_percentage <= 20),
  clr_reading NUMERIC(6, 2),
  temperature_c NUMERIC(5, 2),
  adulteration_check TEXT DEFAULT 'not_tested',
  remarks TEXT,
  tested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_milk_quality_records_updated_at
  BEFORE UPDATE ON public.milk_quality_records
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 12. Milk Rate Charts table (Fat & SNF quality-based rate configuration)
CREATE TABLE IF NOT EXISTS public.milk_rate_charts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  milk_type TEXT NOT NULL CHECK (milk_type IN ('buffalo', 'cow')),
  pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('fixed', 'fat_based', 'fat_snf_based')),
  base_rate NUMERIC(10, 2) NOT NULL CHECK (base_rate >= 0),
  min_fat NUMERIC(5, 2) DEFAULT 0,
  max_fat NUMERIC(5, 2) DEFAULT 12,
  fat_multiplier NUMERIC(10, 4) DEFAULT 0,
  min_snf NUMERIC(5, 2) DEFAULT 0,
  max_snf NUMERIC(5, 2) DEFAULT 12,
  snf_multiplier NUMERIC(10, 4) DEFAULT 0,
  formula_description TEXT,
  effective_date DATE NOT NULL DEFAULT CURRENT_DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_milk_rate_charts_active ON public.milk_rate_charts(milk_type, is_active, effective_date DESC);

CREATE TRIGGER trg_milk_rate_charts_updated_at
  BEFORE UPDATE ON public.milk_rate_charts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 13. Inventory Movements table (double-entry / idempotent ledger of stock)
CREATE TABLE IF NOT EXISTS public.inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  movement_date DATE NOT NULL DEFAULT CURRENT_DATE,
  shift TEXT CHECK (shift IN ('morning', 'evening', 'all')),
  milk_type TEXT NOT NULL CHECK (milk_type IN ('buffalo', 'cow', 'other')),
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  movement_type TEXT NOT NULL CHECK (
    movement_type IN (
      'collection',
      'subscription_allocation',
      'order_allocation',
      'order_release',
      'delivery_confirmed',
      'wastage',
      'adjustment'
    )
  ),
  quantity_change NUMERIC(10, 3) NOT NULL,
  reference_type TEXT NOT NULL,
  reference_id UUID,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_date ON public.inventory_movements(movement_date DESC, milk_type);
-- Prevent counting the same movement twice for the same source record
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_movement_ref
  ON public.inventory_movements(reference_type, reference_id, movement_type)
  WHERE reference_id IS NOT NULL;

-- Sync milk_collections inserts/updates/deletes with inventory_movements & product stock
CREATE OR REPLACE FUNCTION public.sync_collection_to_inventory()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_diff NUMERIC(10, 3);
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.inventory_movements (
      movement_date, shift, milk_type, movement_type, quantity_change,
      reference_type, reference_id, notes, created_by
    ) VALUES (
      NEW.collection_date, NEW.shift, NEW.milk_type, 'collection', NEW.quantity_litres,
      'milk_collections', NEW.id, 'Milk collection recorded', NEW.recorded_by
    );

    UPDATE public.products
    SET available_stock = GREATEST(0, available_stock + NEW.quantity_litres)
    WHERE milk_type = NEW.milk_type AND unit_type = 'litre';

    IF NEW.fat_percentage IS NOT NULL OR NEW.snf_percentage IS NOT NULL THEN
      INSERT INTO public.milk_quality_records (
        collection_id, test_date, shift, milk_type, fat_percentage, snf_percentage, remarks, tested_by
      ) VALUES (
        NEW.id, NEW.collection_date, NEW.shift, NEW.milk_type, NEW.fat_percentage, NEW.snf_percentage, NEW.quality_remarks, NEW.recorded_by
      );
    END IF;
    RETURN NEW;

  ELSIF TG_OP = 'UPDATE' THEN
    v_diff := NEW.quantity_litres - OLD.quantity_litres;
    UPDATE public.inventory_movements
    SET movement_date = NEW.collection_date,
        shift = NEW.shift,
        milk_type = NEW.milk_type,
        quantity_change = NEW.quantity_litres
    WHERE reference_type = 'milk_collections'
      AND reference_id = NEW.id
      AND movement_type = 'collection';

    IF NEW.milk_type = OLD.milk_type THEN
      UPDATE public.products
      SET available_stock = GREATEST(0, available_stock + v_diff)
      WHERE milk_type = NEW.milk_type AND unit_type = 'litre';
    ELSE
      UPDATE public.products
      SET available_stock = GREATEST(0, available_stock - OLD.quantity_litres)
      WHERE milk_type = OLD.milk_type AND unit_type = 'litre';
      UPDATE public.products
      SET available_stock = GREATEST(0, available_stock + NEW.quantity_litres)
      WHERE milk_type = NEW.milk_type AND unit_type = 'litre';
    END IF;
    RETURN NEW;

  ELSIF TG_OP = 'DELETE' THEN
    DELETE FROM public.inventory_movements
    WHERE reference_type = 'milk_collections'
      AND reference_id = OLD.id
      AND movement_type = 'collection';

    UPDATE public.products
    SET available_stock = GREATEST(0, available_stock - OLD.quantity_litres)
    WHERE milk_type = OLD.milk_type AND unit_type = 'litre';
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_collection_inventory ON public.milk_collections;
CREATE TRIGGER trg_sync_collection_inventory
  AFTER INSERT OR UPDATE OR DELETE ON public.milk_collections
  FOR EACH ROW EXECUTE FUNCTION public.sync_collection_to_inventory();

-- Admin RPC to record wastage or manual stock adjustment
CREATE OR REPLACE FUNCTION public.record_inventory_adjustment(
  p_milk_type TEXT,
  p_product_id UUID,
  p_movement_type TEXT,
  p_quantity_change NUMERIC,
  p_shift TEXT,
  p_movement_date DATE,
  p_notes TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_movement_id UUID;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin access required';
  END IF;

  IF p_movement_type NOT IN ('wastage', 'adjustment') THEN
    RAISE EXCEPTION 'Invalid adjustment type';
  END IF;

  INSERT INTO public.inventory_movements (
    movement_date, shift, milk_type, product_id, movement_type,
    quantity_change, reference_type, notes, created_by
  ) VALUES (
    COALESCE(p_movement_date, CURRENT_DATE),
    COALESCE(p_shift, 'all'),
    p_milk_type,
    p_product_id,
    p_movement_type,
    p_quantity_change,
    'manual_adjustment',
    p_notes,
    public.current_profile_id()
  )
  RETURNING id INTO v_movement_id;

  IF p_product_id IS NOT NULL THEN
    UPDATE public.products
    SET available_stock = GREATEST(0, available_stock + p_quantity_change)
    WHERE id = p_product_id;
  ELSIF p_milk_type IN ('buffalo', 'cow') THEN
    UPDATE public.products
    SET available_stock = GREATEST(0, available_stock + p_quantity_change)
    WHERE milk_type = p_milk_type AND unit_type = 'litre';
  END IF;

  RETURN v_movement_id;
END;
$$;
