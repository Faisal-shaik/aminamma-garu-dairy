-- ============================================================================
-- Migration 015: Secure Customer Account Deletion & Personal Data Erasure
-- Aminamma Garu Dairy
--
-- Supports both customer self-deletion and admin deletion of customer accounts
-- via the `delete-account` Edge Function (`service_role` only):
--   1. Never deletes `admin` accounts.
--   2. Rejects already-deleted anonymized accounts and inactive self-delete callers.
--   3. Blocks deletion if unpaid dues exist (positive ledger balance, unpaid
--      finalized/partially_paid invoices, unbilled unpaid delivered orders,
--      or unbilled delivered subscription deliveries).
--   4. Blocks deletion while active orders or packed/out_for_delivery deliveries
--      are still in progress.
--   5. Cancels any open subscriptions (`pending_approval`, `active`, `paused`)
--      and future `'scheduled'` deliveries/delivery_records.
--   6. If the customer has ZERO orders, subscriptions, invoices, payments, or
--      ledger history: permanently hard-deletes the profile and addresses.
--      Otherwise: erases personal details on `profiles`, `addresses`, and
--      `subscriptions`, unlinks `user_id`, deactivates the profile, and logs an
--      anonymized audit entry while retaining immutable accounting records.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.delete_customer_account(
  p_target_profile_id UUID,
  p_actor_profile_id UUID DEFAULT NULL,
  p_is_self BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_target RECORD;
  v_target_role TEXT;
  v_auth_user_id UUID;
  v_ledger_balance NUMERIC(12, 2) := 0.00;
  v_unpaid_invoices INTEGER := 0;
  v_unpaid_delivered_orders INTEGER := 0;
  v_unbilled_sub_deliveries INTEGER := 0;
  v_active_orders INTEGER := 0;
  v_in_progress_deliveries INTEGER := 0;
  v_has_history BOOLEAN := FALSE;
  v_ist_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
  v_sub RECORD;
  v_mode TEXT;
BEGIN
  IF p_target_profile_id IS NULL THEN
    RAISE EXCEPTION 'Target account profile is required.';
  END IF;

  SELECT *
  INTO v_target
  FROM public.profiles
  WHERE id = p_target_profile_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account profile not found.';
  END IF;

  SELECT name
  INTO v_target_role
  FROM public.roles
  WHERE id = v_target.role_id;

  IF v_target_role = 'admin' THEN
    RAISE EXCEPTION 'Administrator accounts cannot be deleted.';
  END IF;

  IF v_target.is_active = FALSE
     AND v_target.user_id IS NULL
     AND v_target.mobile = 'DELETED'
     AND v_target.full_name = 'Deleted Customer' THEN
    RAISE EXCEPTION 'This account has already been deleted.';
  END IF;

  IF COALESCE(p_is_self, FALSE) AND v_target.is_active = FALSE THEN
    RAISE EXCEPTION 'Inactive accounts cannot perform self-service deletion. Please contact the dairy admin.';
  END IF;

  v_auth_user_id := v_target.user_id;

  -- 1. Check unpaid dues (ledger balance, unpaid invoices, unpaid delivered orders)
  SELECT COALESCE(
    (
      SELECT cl.balance_after
      FROM public.customer_ledger cl
      WHERE cl.customer_id = p_target_profile_id
      ORDER BY cl.created_at DESC, cl.id DESC
      LIMIT 1
    ),
    0.00
  )
  INTO v_ledger_balance;

  IF v_ledger_balance > 0 THEN
    RAISE EXCEPTION 'Cannot delete account: outstanding balance of Rs. % must be settled first.',
      TRIM(TO_CHAR(v_ledger_balance, 'FM999999990.00'));
  END IF;

  SELECT COUNT(*)
  INTO v_unpaid_invoices
  FROM public.invoices i
  WHERE i.customer_id = p_target_profile_id
    AND i.status IN ('finalized', 'partially_paid')
    AND i.outstanding_balance > 0;

  IF v_unpaid_invoices > 0 THEN
    RAISE EXCEPTION 'Cannot delete account: unpaid invoices exist and must be settled first.';
  END IF;

  SELECT COUNT(*)
  INTO v_unpaid_delivered_orders
  FROM public.orders o
  WHERE o.customer_id = p_target_profile_id
    AND o.order_status = 'delivered'
    AND o.payment_status <> 'paid'
    AND NOT EXISTS (
      SELECT 1
      FROM public.invoice_items ii
      JOIN public.invoices inv ON inv.id = ii.invoice_id
      WHERE ii.source_type = 'order'
        AND ii.source_id = o.id
        AND inv.status <> 'voided'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.customer_ledger cl
      WHERE cl.entry_type = 'order_charge'
        AND cl.reference_id = o.id
    );

  IF v_unpaid_delivered_orders > 0 THEN
    RAISE EXCEPTION 'Cannot delete account: unpaid delivered orders must be settled first.';
  END IF;

  SELECT COUNT(*)
  INTO v_unbilled_sub_deliveries
  FROM public.subscription_deliveries sd
  WHERE sd.customer_id = p_target_profile_id
    AND sd.status = 'delivered'
    AND (
      sd.billed_invoice_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.invoices inv
        WHERE inv.id = sd.billed_invoice_id
          AND inv.status = 'voided'
      )
    );

  IF v_unbilled_sub_deliveries > 0 THEN
    RAISE EXCEPTION 'Cannot delete account: unbilled delivered subscription deliveries exist and must be billed and settled first.';
  END IF;

  -- 2. Check active orders or in-progress deliveries
  SELECT COUNT(*)
  INTO v_active_orders
  FROM public.orders o
  WHERE o.customer_id = p_target_profile_id
    AND o.order_status IN ('pending', 'accepted', 'preparing', 'out_for_delivery');

  IF v_active_orders > 0 THEN
    RAISE EXCEPTION 'Cannot delete account while active orders are pending or out for delivery.';
  END IF;

  SELECT COUNT(*)
  INTO v_in_progress_deliveries
  FROM public.subscription_deliveries sd
  WHERE sd.customer_id = p_target_profile_id
    AND sd.status IN ('packed', 'out_for_delivery');

  IF v_in_progress_deliveries > 0 THEN
    RAISE EXCEPTION 'Cannot delete account while deliveries are packed or out for delivery.';
  END IF;

  -- 3. Cancel any remaining open subscriptions and scheduled future deliveries
  FOR v_sub IN
    SELECT s.*
    FROM public.subscriptions s
    WHERE s.customer_id = p_target_profile_id
      AND s.status IN ('pending_approval', 'active', 'paused')
    FOR UPDATE
  LOOP
    UPDATE public.subscriptions
    SET status = 'cancelled',
        end_date = GREATEST(v_sub.start_date, COALESCE(v_sub.end_date, v_ist_today)),
        scheduled_cancel_date = NULL,
        paused_from = NULL,
        paused_until = NULL
    WHERE id = v_sub.id;

    INSERT INTO public.subscription_history (
      subscription_id,
      changed_by,
      change_type,
      effective_date,
      old_values,
      new_values,
      notes
    ) VALUES (
      v_sub.id,
      COALESCE(p_actor_profile_id, p_target_profile_id),
      'cancelled',
      v_ist_today,
      JSONB_BUILD_OBJECT('status', v_sub.status),
      JSONB_BUILD_OBJECT(
        'status', 'cancelled',
        'end_date', GREATEST(v_sub.start_date, COALESCE(v_sub.end_date, v_ist_today))
      ),
      'Cancelled on account deletion'
    );
  END LOOP;

  UPDATE public.delivery_records dr
  SET delivery_status = 'cancelled',
      remarks = 'Cancelled on account deletion'
  FROM public.subscription_deliveries sd
  WHERE dr.subscription_delivery_id = sd.id
    AND sd.customer_id = p_target_profile_id
    AND sd.status = 'scheduled';

  UPDATE public.subscription_deliveries sd
  SET status = 'cancelled',
      remarks = 'Cancelled on account deletion'
  WHERE sd.customer_id = p_target_profile_id
    AND sd.status = 'scheduled';

  -- 4. Determine whether business/accounting history exists
  v_has_history :=
       EXISTS (SELECT 1 FROM public.invoices i WHERE i.customer_id = p_target_profile_id)
    OR EXISTS (SELECT 1 FROM public.payments p WHERE p.customer_id = p_target_profile_id)
    OR EXISTS (SELECT 1 FROM public.customer_ledger cl WHERE cl.customer_id = p_target_profile_id)
    OR EXISTS (SELECT 1 FROM public.orders o WHERE o.customer_id = p_target_profile_id)
    OR EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.customer_id = p_target_profile_id);

  -- Always remove saved customer addresses
  DELETE FROM public.addresses
  WHERE profile_id = p_target_profile_id;

  IF v_has_history THEN
    v_mode := 'anonymized';

    UPDATE public.subscriptions
    SET delivery_address = 'Removed on account deletion',
        area_name = NULL,
        google_maps_url = NULL,
        notes = NULL
    WHERE customer_id = p_target_profile_id;

    UPDATE public.profiles
    SET user_id = NULL,
        full_name = 'Deleted Customer',
        mobile = 'DELETED',
        alt_mobile = NULL,
        email = NULL,
        house_no = NULL,
        street = NULL,
        village = NULL,
        town = NULL,
        city = NULL,
        district = NULL,
        state = NULL,
        pincode = NULL,
        landmark = NULL,
        google_maps_url = NULL,
        is_active = FALSE,
        notes = 'Account deleted on ' || TO_CHAR(v_ist_today, 'YYYY-MM-DD')
    WHERE id = p_target_profile_id;

    INSERT INTO public.audit_logs (
      actor_profile_id,
      action,
      entity_type,
      entity_id,
      old_values,
      new_values
    ) VALUES (
      COALESCE(p_actor_profile_id, p_target_profile_id),
      'account_deleted_anonymized',
      'profiles',
      p_target_profile_id,
      NULL,
      JSONB_BUILD_OBJECT('mode', v_mode, 'self_service', COALESCE(p_is_self, FALSE))
    );
  ELSE
    v_mode := 'hard_deleted';

    INSERT INTO public.audit_logs (
      actor_profile_id,
      action,
      entity_type,
      entity_id,
      old_values,
      new_values
    ) VALUES (
      CASE WHEN COALESCE(p_is_self, FALSE) THEN NULL ELSE p_actor_profile_id END,
      'account_hard_deleted',
      'profiles',
      p_target_profile_id,
      NULL,
      JSONB_BUILD_OBJECT('mode', v_mode, 'self_service', COALESCE(p_is_self, FALSE))
    );

    DELETE FROM public.profiles
    WHERE id = p_target_profile_id;
  END IF;

  RETURN JSONB_BUILD_OBJECT(
    'deleted', TRUE,
    'mode', v_mode,
    'profile_id', p_target_profile_id,
    'auth_user_id', v_auth_user_id
  );
END;
$$;

ALTER FUNCTION public.delete_customer_account(UUID, UUID, BOOLEAN) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.delete_customer_account(UUID, UUID, BOOLEAN)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.delete_customer_account(UUID, UUID, BOOLEAN)
  TO service_role;
