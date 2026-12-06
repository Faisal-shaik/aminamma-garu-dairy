-- ============================================================================
-- Migration 014: Fix 42P17 Infinite Recursion on "Users update own profile"
-- Aminamma Garu Dairy
--
-- Root Cause:
--   "Users update own profile" on public.profiles (migrations 007-012)
--   evaluated 6 inline `SELECT ... FROM public.profiles` subqueries inside
--   its WITH CHECK clause. PostgreSQL raises error 42P17:
--     infinite recursion detected in policy for relation "profiles"
--   whenever a customer performs PATCH /profiles (updateOwnProfile).
--
-- Fix:
--   1. Introduce a STABLE SECURITY DEFINER helper
--      `public.check_own_profile_immutable(...)` owned by `postgres`
--      (`rolbypassrls = true`, table owner of `public.profiles` with
--      `relforcerowsecurity = false`) using `SET search_path = ''` and fully
--      schema-qualified object references (`public.profiles`, `auth.uid()`).
--   2. Lock ALL non-editable profile columns (`id`, `user_id`, `role_id`,
--      `is_active`, `customer_code`, `customer_type`, `preferred_language`,
--      `email`, `notes`, `google_maps_url`, `created_at`) so customers can
--      modify only the 12 intended editable columns (`full_name`, `mobile`,
--      `alt_mobile`, `house_no`, `street`, `village`, `town`, `city`,
--      `district`, `state`, `pincode`, `landmark`) plus trigger-managed
--      `updated_at`.
--   3. Preserves inactive-account blocking, admin profile management
--      ("Admin full access profiles"), and SQL Editor first-admin promotion.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.check_own_profile_immutable(
  p_id UUID,
  p_role_id UUID,
  p_is_active BOOLEAN,
  p_customer_code TEXT,
  p_customer_type TEXT,
  p_preferred_language TEXT,
  p_email TEXT,
  p_notes TEXT,
  p_google_maps_url TEXT,
  p_created_at TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE user_id = auth.uid()
      AND is_active = TRUE
      AND id = p_id
      AND role_id = p_role_id
      AND is_active = p_is_active
      AND customer_code = p_customer_code
      AND customer_type = p_customer_type
      AND preferred_language = p_preferred_language
      AND email IS NOT DISTINCT FROM p_email
      AND notes IS NOT DISTINCT FROM p_notes
      AND google_maps_url IS NOT DISTINCT FROM p_google_maps_url
      AND created_at = p_created_at
  );
$$;

ALTER FUNCTION public.check_own_profile_immutable(
  UUID, UUID, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.check_own_profile_immutable(
  UUID, UUID, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_own_profile_immutable(
  UUID, UUID, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ
) TO authenticated, service_role;

DROP POLICY IF EXISTS "Users update own profile" ON public.profiles;
CREATE POLICY "Users update own profile" ON public.profiles
  FOR UPDATE
  USING (
    user_id = (SELECT auth.uid())
    AND is_active = TRUE
  )
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND is_active = TRUE
    AND public.check_own_profile_immutable(
      id,
      role_id,
      is_active,
      customer_code,
      customer_type,
      preferred_language,
      email,
      notes,
      google_maps_url,
      created_at
    )
  );
