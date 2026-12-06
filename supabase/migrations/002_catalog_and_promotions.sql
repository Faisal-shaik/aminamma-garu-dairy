-- ============================================================================
-- Migration 002: Categories, Products, Promotions, and Storage Bucket
-- Aminamma Garu Dairy
-- ============================================================================

-- 6. Categories table
CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  name_te TEXT,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.categories (name, name_te, slug, description, display_order) VALUES
  ('Buffalo Milk', 'గేదె పాలు', 'buffalo-milk', 'Rich, creamy farm-fresh buffalo milk collected daily.', 1),
  ('Cow Milk', 'ఆవు పాలు', 'cow-milk', 'Light, nutritious farm-fresh cow milk collected daily.', 2),
  ('Other Dairy Products', 'ఇతర పాల ఉత్పత్తులు', 'other-dairy-products', 'Fresh farm curd, ghee, paneer, and traditional dairy items.', 3)
ON CONFLICT (slug) DO NOTHING;

CREATE TRIGGER trg_categories_updated_at
  BEFORE UPDATE ON public.categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 7. Products table
CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  name_te TEXT,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  description_te TEXT,
  milk_type TEXT NOT NULL DEFAULT 'buffalo' CHECK (milk_type IN ('buffalo', 'cow', 'other')),
  unit_type TEXT NOT NULL DEFAULT 'litre' CHECK (unit_type IN ('litre', 'kg', 'pack', 'jar')),
  price_per_unit NUMERIC(12, 2) NOT NULL CHECK (price_per_unit >= 0),
  available_stock NUMERIC(10, 3) NOT NULL DEFAULT 0 CHECK (available_stock >= 0),
  show_stock_to_customer BOOLEAN NOT NULL DEFAULT TRUE,
  quality_details TEXT,
  quality_details_te TEXT,
  image_url TEXT,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  is_subscription_eligible BOOLEAN NOT NULL DEFAULT TRUE,
  allow_custom_quantity BOOLEAN NOT NULL DEFAULT TRUE,
  min_quantity NUMERIC(10, 3) NOT NULL DEFAULT 0.250,
  max_quantity NUMERIC(10, 3) NOT NULL DEFAULT 20.000,
  display_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_category_id ON public.products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_milk_type ON public.products(milk_type);
CREATE INDEX IF NOT EXISTS idx_products_available ON public.products(is_available);

CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Audit product price changes automatically
CREATE OR REPLACE FUNCTION public.audit_product_price_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.price_per_unit IS DISTINCT FROM NEW.price_per_unit THEN
    INSERT INTO public.audit_logs (
      actor_profile_id,
      action,
      entity_type,
      entity_id,
      old_values,
      new_values
    ) VALUES (
      public.current_profile_id(),
      'product_price_updated',
      'products',
      NEW.id,
      jsonb_build_object('price_per_unit', OLD.price_per_unit),
      jsonb_build_object('price_per_unit', NEW.price_per_unit)
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_products_price_audit
  AFTER UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.audit_product_price_change();

-- 8. Promotions table
CREATE TABLE IF NOT EXISTS public.promotions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  title_te TEXT,
  description TEXT,
  description_te TEXT,
  promo_code TEXT,
  discount_type TEXT DEFAULT 'info' CHECK (discount_type IN ('info', 'percentage', 'flat')),
  discount_value NUMERIC(10, 2) DEFAULT 0,
  banner_image_url TEXT,
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_promotions_active_dates ON public.promotions(is_active, start_date, end_date);

CREATE TRIGGER trg_promotions_updated_at
  BEFORE UPDATE ON public.promotions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 9. Supabase Storage Bucket for Product & Promotion Images
INSERT INTO storage.buckets (id, name, public)
VALUES ('dairy-media', 'dairy-media', TRUE)
ON CONFLICT (id) DO NOTHING;

-- Storage policies: public read, admin-only upload/update/delete
DROP POLICY IF EXISTS "Public read dairy media" ON storage.objects;
CREATE POLICY "Public read dairy media"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'dairy-media');

DROP POLICY IF EXISTS "Admin upload dairy media" ON storage.objects;
CREATE POLICY "Admin upload dairy media"
  ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'dairy-media' AND public.is_admin());

DROP POLICY IF EXISTS "Admin update dairy media" ON storage.objects;
CREATE POLICY "Admin update dairy media"
  ON storage.objects FOR UPDATE
  USING (bucket_id = 'dairy-media' AND public.is_admin());

DROP POLICY IF EXISTS "Admin delete dairy media" ON storage.objects;
CREATE POLICY "Admin delete dairy media"
  ON storage.objects FOR DELETE
  USING (bucket_id = 'dairy-media' AND public.is_admin());
