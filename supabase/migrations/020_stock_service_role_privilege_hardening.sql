-- ============================================================================
-- Migration 020: Stock Inventory Service-Role Least-Privilege Hardening
-- Aminamma Gari Dairy
--
-- Purpose:
--   * Removes excess default table privileges (TRUNCATE, TRIGGER, REFERENCES,
--     MAINTAIN, and unintended UPDATE/DELETE on audit log) from service_role
--     on all 9 Stock Inventory tables created in Migration 017.
--   * Enforces exact intended privileges matching Migration 017 & 018:
--       - 7 operational stock tables: authenticated & service_role CRUD only
--         (SELECT, INSERT, UPDATE, DELETE); PUBLIC & anon none.
--       - stock_transaction_audit: authenticated SELECT only; service_role
--         SELECT, INSERT only; PUBLIC & anon none.
--       - stock_item_locks: authenticated, anon & PUBLIC none; service_role
--         SELECT, INSERT, UPDATE, DELETE only.
--   * Preserves all existing data, objects, triggers, RLS policies, Storage
--     policies/bucket, functions, and stock_item_code_seq permissions.
--   * Sequenced as 020 so version 019 remains reserved for Labour Management.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'stock_categories',
    'stock_units',
    'stock_items',
    'stock_unit_conversions',
    'stock_purchases',
    'stock_daily_usage',
    'stock_wastage_adjustments'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role;', v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated, service_role;', v_table);
  END LOOP;
END
$$;

REVOKE ALL ON TABLE public.stock_transaction_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.stock_transaction_audit TO authenticated;
GRANT SELECT, INSERT ON TABLE public.stock_transaction_audit TO service_role;

REVOKE ALL ON TABLE public.stock_item_locks FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.stock_item_locks TO service_role;

COMMIT;
