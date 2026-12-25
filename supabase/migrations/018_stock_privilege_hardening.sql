-- ============================================================================
-- Migration 018 (Prepared): Stock Inventory Privilege & Admin Function Hardening
-- Aminamma Gari Dairy
--
-- Purpose:
--   * Idempotently strips excess default table privileges (TRUNCATE, TRIGGER,
--     REFERENCES, MAINTAIN) granted by postgres/Supabase default ACLs to
--     authenticated on the 7 operational Stock Inventory tables.
--   * Preserves SELECT, INSERT, UPDATE, DELETE on those 7 tables for
--     authenticated and service_role.
--   * Preserves stock_transaction_audit, stock_item_locks, stock_item_code_seq,
--     all RLS policies, all triggers, and all 13 Stock functions untouched.
--   * Hardens public.is_admin() search_path to (pg_catalog, public, pg_temp)
--     in place without invalidating existing RLS policies or grants.
-- ============================================================================

BEGIN;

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
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated;', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated, service_role;', t);
  END LOOP;
END
$$;

ALTER FUNCTION public.is_admin()
  SET search_path = pg_catalog, public, pg_temp;

COMMIT;
