-- ============================================================================
-- Migration 011: Least-Privilege Table Grants, Column Security & Product RLS
-- Aminamma Garu Dairy
--
-- Additive hardening over migrations 001-010:
--   1. Revokes broad/unnecessary privileges (including TRUNCATE, REFERENCES,
--      TRIGGER and unneeded DML) from PUBLIC, anon, and authenticated on all
--      22 public tables without using GRANT ALL.
--   2. Explicitly preserves service_role SELECT/INSERT/UPDATE/DELETE privileges.
--   3. Applies explicit column-level SELECT grants for anon on public.products
--      and public.dairy_settings (hiding upi_id, public_app_url, slug, and
--      internal timestamps from anonymous callers, while keeping available_stock
--      and show_stock_to_customer on products per public stock-display and
--      guest cart/order validation requirements).
--   4. Applies minimum required table privileges for authenticated users across
--      all 22 tables, preserving customer ownership RLS, admin operations,
--      invoice immutability, customer_ledger append-only guarantees, and
--      SECURITY DEFINER RPC workflows.
--   5. Restricts public.products SELECT RLS so anonymous visitors can never
--      read unavailable products (is_available = FALSE).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Baseline Reset & Service Role Preservation (No GRANT ALL)
-- ----------------------------------------------------------------------------
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON ALL TABLES IN SCHEMA public
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
  ON ALL TABLES IN SCHEMA public
  TO service_role;

-- ----------------------------------------------------------------------------
-- 2. Anonymous Role (anon): Strict Read-Only Storefront Surface
--    - 18 tables remain completely inaccessible to anon (zero table privileges).
--    - categories & promotions allow SELECT (filtered by active RLS).
--    - products & dairy_settings use explicit column-level SELECT grants.
-- ----------------------------------------------------------------------------
GRANT SELECT ON TABLE public.categories TO anon;
GRANT SELECT ON TABLE public.promotions TO anon;

-- Storefront products columns for anon:
--   Omits admin-management/internal columns: slug, updated_at.
--   Includes available_stock & show_stock_to_customer because the storefront
--   public stock-display feature (dairy_settings.show_stock_to_customers AND
--   products.show_stock_to_customer) and guest cart/checkout stock validation
--   explicitly require them.
GRANT SELECT (
  id,
  category_id,
  name,
  name_te,
  description,
  description_te,
  milk_type,
  unit_type,
  price_per_unit,
  available_stock,
  show_stock_to_customer,
  quality_details,
  quality_details_te,
  image_url,
  is_available,
  is_subscription_eligible,
  allow_custom_quantity,
  min_quantity,
  max_quantity,
  display_order,
  created_at
) ON TABLE public.products TO anon;

-- Storefront dairy_settings columns for anon:
--   Omits upi_id (only exposed to authenticated users), id, public_app_url,
--   created_at, and updated_at.
GRANT SELECT (
  business_name,
  tagline,
  tagline_te,
  story_title,
  story_content,
  story_content_te,
  hygiene_info,
  quality_info,
  delivery_info,
  contact_phone,
  whatsapp_number,
  contact_email,
  business_address,
  google_maps_url,
  default_delivery_charge,
  free_delivery_threshold,
  morning_shift_label,
  evening_shift_label,
  hero_image_url,
  farm_image_url,
  show_stock_to_customers
) ON TABLE public.dairy_settings TO anon;

-- ----------------------------------------------------------------------------
-- 3. Authenticated Role (authenticated): Minimum Required Table Privileges
--    - RLS policies remain enforced on every granted table.
--    - audit_logs and milk_quality_records remain completely ungranted to
--      authenticated (zero privileges; written/read only via privileged paths).
-- ----------------------------------------------------------------------------

-- Read-only (SELECT only) for authenticated users; writes go through SECURITY
-- DEFINER RPCs or database triggers:
GRANT SELECT ON TABLE public.roles TO authenticated;
GRANT SELECT ON TABLE public.inventory_movements TO authenticated;
GRANT SELECT ON TABLE public.orders TO authenticated;
GRANT SELECT ON TABLE public.order_items TO authenticated;
GRANT SELECT ON TABLE public.subscription_history TO authenticated;
GRANT SELECT ON TABLE public.subscription_deliveries TO authenticated;
GRANT SELECT ON TABLE public.delivery_records TO authenticated;
GRANT SELECT ON TABLE public.invoices TO authenticated;
GRANT SELECT ON TABLE public.invoice_items TO authenticated;
GRANT SELECT ON TABLE public.payments TO authenticated;
GRANT SELECT ON TABLE public.customer_ledger TO authenticated;

-- Subscriptions: SELECT + INSERT only (all state transitions use
-- update_subscription_state() SECURITY DEFINER RPC):
GRANT SELECT, INSERT ON TABLE public.subscriptions TO authenticated;

-- Dairy Settings: SELECT (includes upi_id for customer pending-balance UI and
-- admin configuration) + UPDATE (guarded by Admin manage dairy settings RLS):
GRANT SELECT, UPDATE ON TABLE public.dairy_settings TO authenticated;

-- Profiles & Milk Rate Charts: SELECT, INSERT, UPDATE (no DELETE):
GRANT SELECT, INSERT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.milk_rate_charts TO authenticated;

-- Full row CRUD (subject to customer ownership / admin RLS policies):
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.addresses TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.categories TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.products TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.promotions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.milk_collections TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Product Visibility Hardening (Block Unavailable Products from anon)
--    - Anonymous callers only see rows with is_available = TRUE.
--    - Authenticated admins retain full read access to all products.
--    - Authenticated customers see available products plus any product already
--      linked to their own subscriptions so history/account views remain intact.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public read products" ON public.products;
CREATE POLICY "Public read products" ON public.products
  FOR SELECT
  USING (
    is_available = TRUE
    OR (SELECT public.is_admin())
    OR (
      (SELECT auth.uid()) IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.subscriptions s
        WHERE s.product_id = products.id
          AND s.customer_id = (SELECT public.current_profile_id())
      )
    )
  );
