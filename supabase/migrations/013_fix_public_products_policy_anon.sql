-- ============================================================================
-- Migration 013: Fix Anonymous Storefront SELECT on public.products
-- Aminamma Garu Dairy
--
-- Additive fix over migration 011:
--   Migration 011 restricted public.subscriptions SELECT to authenticated
--   (revoking from anon), while the unified "Public read products" RLS policy
--   on public.products still referenced `FROM public.subscriptions s` inside
--   an EXISTS branch. Because PostgreSQL checks table privileges for every
--   relation referenced in an applicable RLS policy at query planning time,
--   anonymous storefront queries on public.products failed with:
--     42501: permission denied for table subscriptions
--
--   Splitting SELECT policies by role preserves strict least privilege:
--     1. "Anon read available products" (TO anon): checks ONLY
--        is_available = TRUE (references no restricted tables).
--     2. "Authenticated read products" (TO authenticated): preserves admin
--        full visibility, active customer available-product visibility, and
--        authenticated subscriber visibility for existing subscriptions.
-- ============================================================================

DROP POLICY IF EXISTS "Public read products" ON public.products;
DROP POLICY IF EXISTS "Anon read available products" ON public.products;
DROP POLICY IF EXISTS "Authenticated read products" ON public.products;

CREATE POLICY "Anon read available products"
  ON public.products
  FOR SELECT
  TO anon
  USING (is_available = TRUE);

CREATE POLICY "Authenticated read products"
  ON public.products
  FOR SELECT
  TO authenticated
  USING (
    is_available = TRUE
    OR (SELECT public.is_admin())
    OR EXISTS (
      SELECT 1
      FROM public.subscriptions s
      WHERE s.product_id = products.id
        AND s.customer_id = (SELECT public.current_profile_id())
    )
  );
