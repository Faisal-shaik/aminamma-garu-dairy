-- ============================================================================
-- Migration 012: Backend Enforcement for Inactive / Deactivated Customers
-- Aminamma Garu Dairy
--
-- Strictly additive migration preserving migrations 001-011 and all tables.
-- Addresses backend authorization for deactivated customer accounts holding
-- an existing unexpired JWT:
--   1. Hardens public.current_profile_id() to require is_active = TRUE, causing
--      all customer-ownership RLS policies and customer-scoped RPCs to deny
--      access to deactivated accounts.
--   2. Hardens "Users update own profile" RLS policy on public.profiles so
--      deactivated users cannot mutate their profile via auth.uid(), while
--      preserving "Users read own profile" (auth bootstrap) and
--      "Admin full access profiles" (account reactivation by active admins).
--   3. Hardens public.place_order() so deactivated authenticated users are
--      explicitly rejected instead of falling back to guest checkout, while
--      preserving anonymous guest checkout (auth.uid() IS NULL).
--   4. Hardens public.update_subscription_state() and public.get_customer_balance()
--      with explicit upfront active-account enforcement.
--   5. Preserves is_admin() (is_active = TRUE), lookup_guest_order(), invoice
--      immutability, customer_ledger append-only protections, inventory
--      controls, and all SECURITY DEFINER EXECUTE grants.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Harden current_profile_id(): Return NULL unless profile is_active = TRUE
--    (Preserves auth bootstrap via "Users read own profile" which uses auth.uid())
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id
  FROM public.profiles
  WHERE user_id = auth.uid()
    AND is_active = TRUE
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_profile_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_profile_id() TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Harden "Users update own profile" RLS on public.profiles:
--    Prevent deactivated users from updating their own profile fields while
--    preserving admin reactivation via "Admin full access profiles".
-- ----------------------------------------------------------------------------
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
    AND role_id = (SELECT role_id FROM public.profiles WHERE user_id = (SELECT auth.uid()))
    AND is_active = (SELECT is_active FROM public.profiles WHERE user_id = (SELECT auth.uid()))
    AND customer_code = (SELECT customer_code FROM public.profiles WHERE user_id = (SELECT auth.uid()))
    AND customer_type = (SELECT customer_type FROM public.profiles WHERE user_id = (SELECT auth.uid()))
    AND email IS NOT DISTINCT FROM (SELECT email FROM public.profiles WHERE user_id = (SELECT auth.uid()))
    AND notes IS NOT DISTINCT FROM (SELECT notes FROM public.profiles WHERE user_id = (SELECT auth.uid()))
  );

-- ----------------------------------------------------------------------------
-- 3. Harden get_customer_balance(): Explicitly reject inactive accounts
--    (Preserves active customer own-balance read, active admin, and
--     trusted server / RPC callers such as service_role)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_customer_balance(p_customer_id UUID)
RETURNS NUMERIC
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance NUMERIC(12, 2);
  v_caller_profile_id UUID;
  v_is_trusted_server BOOLEAN := (
    COALESCE(auth.role(), '') = 'service_role'
    OR (auth.uid() IS NULL AND auth.role() IS NULL AND session_user IN ('postgres', 'supabase_admin'))
  );
BEGIN
  IF NOT v_is_trusted_server THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Unauthorized: authentication required';
    END IF;

    v_caller_profile_id := public.current_profile_id();
    IF NOT public.is_admin()
       AND (v_caller_profile_id IS NULL OR p_customer_id IS DISTINCT FROM v_caller_profile_id) THEN
      IF v_caller_profile_id IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: active customer account required';
      END IF;
      RAISE EXCEPTION 'Unauthorized: cannot access another customer balance';
    END IF;
  END IF;

  SELECT COALESCE(
    (
      SELECT balance_after
      FROM public.customer_ledger
      WHERE customer_id = p_customer_id
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    ),
    0.00
  ) INTO v_balance;

  RETURN v_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.get_customer_balance(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_customer_balance(UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Harden update_subscription_state(): Reject inactive users upfront
--    before touching subscription records; preserves active customer & active
--    admin checks and IST business date behavior from migration 010.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_subscription_state(
  p_subscription_id UUID,
  p_action TEXT,
  p_effective_date DATE DEFAULT (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE,
  p_new_quantity NUMERIC DEFAULT NULL,
  p_new_address TEXT DEFAULT NULL,
  p_paused_until DATE DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub RECORD;
  v_profile_id UUID;
  v_ist_today DATE := public.current_ist_date();
  v_eff_date DATE := COALESCE(p_effective_date, v_ist_today);
  v_min_qty NUMERIC(10, 3) := 0.250;
  v_max_qty NUMERIC(10, 3) := 20.000;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required';
  END IF;

  v_profile_id := public.current_profile_id();
  IF NOT public.is_admin() AND v_profile_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: active account required';
  END IF;

  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription not found';
  END IF;

  IF NOT public.is_admin()
     AND (v_profile_id IS NULL OR v_sub.customer_id IS DISTINCT FROM v_profile_id) THEN
    RAISE EXCEPTION 'Unauthorized to modify this subscription';
  END IF;

  IF NOT public.is_admin() AND v_eff_date < v_ist_today THEN
    RAISE EXCEPTION 'Effective date cannot be in the past';
  END IF;

  IF p_action = 'approve' THEN
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'Unauthorized: only admin can approve subscriptions';
    END IF;
    IF v_sub.status <> 'pending_approval' THEN
      RAISE EXCEPTION 'Only pending subscriptions can be approved';
    END IF;
    UPDATE public.subscriptions SET status = 'active' WHERE id = p_subscription_id;

  ELSIF p_action = 'pause' THEN
    IF v_sub.status <> 'active' THEN
      RAISE EXCEPTION 'Only active subscriptions can be paused';
    END IF;
    IF p_paused_until IS NOT NULL AND p_paused_until < v_eff_date THEN
      RAISE EXCEPTION 'Pause end date cannot be earlier than pause start date';
    END IF;
    IF v_eff_date <= v_ist_today THEN
      UPDATE public.subscriptions
      SET status = 'paused',
          paused_from = v_eff_date,
          paused_until = p_paused_until
      WHERE id = p_subscription_id;
    ELSE
      UPDATE public.subscriptions
      SET paused_from = v_eff_date,
          paused_until = p_paused_until
      WHERE id = p_subscription_id;
    END IF;

  ELSIF p_action = 'resume' THEN
    IF v_sub.status <> 'paused' AND NOT (v_sub.status = 'active' AND v_sub.paused_from IS NOT NULL) THEN
      RAISE EXCEPTION 'Only paused or scheduled-pause subscriptions can be resumed';
    END IF;
    UPDATE public.subscriptions
    SET status = 'active',
        paused_from = NULL,
        paused_until = NULL
    WHERE id = p_subscription_id;

  ELSIF p_action = 'cancel' THEN
    IF v_sub.status IN ('cancelled', 'completed') THEN
      RAISE EXCEPTION 'Subscription is already closed';
    END IF;
    IF v_eff_date <= v_ist_today THEN
      UPDATE public.subscriptions
      SET status = 'cancelled',
          end_date = GREATEST(v_sub.start_date, v_eff_date),
          scheduled_cancel_date = NULL,
          paused_from = NULL,
          paused_until = NULL
      WHERE id = p_subscription_id;
    ELSE
      UPDATE public.subscriptions
      SET scheduled_cancel_date = GREATEST(v_sub.start_date, v_eff_date)
      WHERE id = p_subscription_id;
    END IF;

  ELSIF p_action = 'update_quantity' THEN
    IF v_sub.status NOT IN ('pending_approval', 'active', 'paused') THEN
      RAISE EXCEPTION 'Cannot update quantity of a cancelled or completed subscription';
    END IF;
    IF v_sub.product_id IS NOT NULL THEN
      SELECT COALESCE(min_quantity, 0.250), COALESCE(max_quantity, 20.000)
      INTO v_min_qty, v_max_qty
      FROM public.products
      WHERE id = v_sub.product_id;
    END IF;
    IF p_new_quantity IS NULL OR p_new_quantity < v_min_qty OR p_new_quantity > v_max_qty THEN
      RAISE EXCEPTION 'Quantity must be between % and %', v_min_qty, v_max_qty;
    END IF;
    UPDATE public.subscriptions
    SET daily_quantity = p_new_quantity
    WHERE id = p_subscription_id;

  ELSIF p_action = 'update_address' THEN
    IF v_sub.status NOT IN ('pending_approval', 'active', 'paused') THEN
      RAISE EXCEPTION 'Cannot update address of a cancelled or completed subscription';
    END IF;
    IF p_new_address IS NULL OR LENGTH(TRIM(p_new_address)) < 5 THEN
      RAISE EXCEPTION 'Valid delivery address is required';
    END IF;
    UPDATE public.subscriptions
    SET delivery_address = TRIM(p_new_address)
    WHERE id = p_subscription_id;

  ELSE
    RAISE EXCEPTION 'Unsupported subscription action';
  END IF;

  INSERT INTO public.subscription_history (
    subscription_id, changed_by, change_type, effective_date, old_values, new_values, notes
  ) VALUES (
    p_subscription_id,
    v_profile_id,
    p_action,
    v_eff_date,
    jsonb_build_object(
      'status', v_sub.status,
      'daily_quantity', v_sub.daily_quantity,
      'delivery_address', v_sub.delivery_address,
      'paused_from', v_sub.paused_from,
      'paused_until', v_sub.paused_until,
      'scheduled_cancel_date', v_sub.scheduled_cancel_date
    ),
    jsonb_build_object(
      'action', p_action,
      'new_quantity', p_new_quantity,
      'new_address', p_new_address,
      'paused_until', p_paused_until
    ),
    p_notes
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_subscription_state(
  UUID, TEXT, DATE, NUMERIC, TEXT, DATE, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_subscription_state(
  UUID, TEXT, DATE, NUMERIC, TEXT, DATE, TEXT
) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. Harden place_order(): Reject deactivated authenticated users instead of
--    falling back to guest checkout, while preserving anonymous guest checkout
--    (auth.uid() IS NULL) and all migration 010 concurrency / IST guarantees.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.place_order(
  p_idempotency_key TEXT,
  p_items JSONB,
  p_customer_name TEXT,
  p_mobile TEXT,
  p_alt_mobile TEXT,
  p_house_no TEXT,
  p_street TEXT,
  p_village TEXT,
  p_town TEXT,
  p_city TEXT,
  p_district TEXT,
  p_state TEXT,
  p_pincode TEXT,
  p_landmark TEXT,
  p_delivery_instructions TEXT,
  p_delivery_address TEXT,
  p_google_maps_url TEXT,
  p_preferred_delivery_date DATE,
  p_preferred_delivery_shift TEXT,
  p_payment_method TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing RECORD;
  v_caller_profile RECORD;
  v_profile_id UUID;
  v_order_id UUID;
  v_order_number TEXT;
  v_lookup_token TEXT;
  v_subtotal NUMERIC(12, 2) := 0;
  v_delivery_charge NUMERIC(12, 2) := 0;
  v_free_threshold NUMERIC(12, 2) := 0;
  v_total NUMERIC(12, 2) := 0;
  v_item RECORD;
  v_product RECORD;
  v_qty NUMERIC(10, 3);
  v_line_total NUMERIC(12, 2);
  v_settings RECORD;
  v_order_item_id UUID;
  v_ist_today DATE := public.current_ist_date();
  v_del_date DATE := COALESCE(p_preferred_delivery_date, v_ist_today);
  v_del_shift TEXT := COALESCE(p_preferred_delivery_shift, 'morning');
  v_item_summary TEXT := '';
  v_total_qty NUMERIC(10, 3) := 0;
  v_clean_idem TEXT := NULLIF(TRIM(p_idempotency_key), '');
  v_unit_price NUMERIC(12, 2) := 0;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    SELECT id, is_active
    INTO v_caller_profile
    FROM public.profiles
    WHERE user_id = auth.uid()
    LIMIT 1;

    IF NOT FOUND OR v_caller_profile.is_active IS NOT TRUE THEN
      RAISE EXCEPTION 'Unauthorized: user account is inactive';
    END IF;

    v_profile_id := v_caller_profile.id;
  ELSE
    v_profile_id := NULL;
  END IF;

  IF v_clean_idem IS NOT NULL THEN
    SELECT id, order_number, lookup_token, total_amount, customer_id, is_guest, mobile, created_at
    INTO v_existing
    FROM public.orders
    WHERE idempotency_key = v_clean_idem
    LIMIT 1;

    IF FOUND THEN
      IF public.is_admin()
         OR (v_existing.customer_id IS NOT NULL AND v_profile_id IS NOT NULL AND v_existing.customer_id = v_profile_id)
         OR (v_existing.is_guest = TRUE AND v_existing.customer_id IS NULL AND v_profile_id IS NULL
             AND TRIM(p_mobile) = v_existing.mobile
             AND v_existing.created_at >= NOW() - INTERVAL '15 minutes') THEN
        RETURN jsonb_build_object(
          'order_id', v_existing.id,
          'order_number', v_existing.order_number,
          'lookup_token', v_existing.lookup_token,
          'total_amount', v_existing.total_amount,
          'duplicate', TRUE
        );
      END IF;

      RAISE EXCEPTION 'Duplicate idempotency key';
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cart cannot be empty';
  END IF;

  IF v_del_date < v_ist_today THEN
    RAISE EXCEPTION 'Delivery date cannot be in the past';
  END IF;

  SELECT default_delivery_charge, free_delivery_threshold
  INTO v_settings
  FROM public.dairy_settings
  LIMIT 1;

  FOR v_item IN
    SELECT
      (elem->>'product_id')::UUID AS product_id,
      SUM((elem->>'quantity')::NUMERIC(10, 3)) AS quantity
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::UUID
  LOOP
    v_qty := v_item.quantity;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Invalid product quantity';
    END IF;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_item.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product not found';
    END IF;

    IF NOT v_product.is_available THEN
      RAISE EXCEPTION 'Product "%" is currently unavailable', v_product.name;
    END IF;

    IF v_qty < v_product.min_quantity OR v_qty > v_product.max_quantity THEN
      RAISE EXCEPTION 'Quantity for "%" must be between % and %', v_product.name, v_product.min_quantity, v_product.max_quantity;
    END IF;

    IF v_product.available_stock < v_qty THEN
      RAISE EXCEPTION 'Insufficient stock for "%". Available: %', v_product.name, v_product.available_stock;
    END IF;

    v_line_total := ROUND(v_product.price_per_unit * v_qty, 2);
    v_subtotal := v_subtotal + v_line_total;
  END LOOP;

  v_delivery_charge := COALESCE(v_settings.default_delivery_charge, 0);
  v_free_threshold := COALESCE(v_settings.free_delivery_threshold, 0);
  IF v_free_threshold > 0 AND v_subtotal >= v_free_threshold THEN
    v_delivery_charge := 0;
  END IF;

  v_total := v_subtotal + v_delivery_charge;

  INSERT INTO public.orders (
    idempotency_key, customer_id, is_guest, customer_name, mobile, alt_mobile,
    house_no, street, village, town, city, district, state, pincode,
    landmark, delivery_instructions, delivery_address, google_maps_url,
    preferred_delivery_date, preferred_delivery_shift, payment_method,
    subtotal, delivery_charge, total_amount, status_history
  ) VALUES (
    v_clean_idem,
    v_profile_id,
    (v_profile_id IS NULL),
    TRIM(p_customer_name),
    TRIM(p_mobile),
    NULLIF(TRIM(p_alt_mobile), ''),
    TRIM(p_house_no),
    TRIM(p_street),
    NULLIF(TRIM(p_village), ''),
    NULLIF(TRIM(p_town), ''),
    TRIM(p_city),
    TRIM(p_district),
    COALESCE(NULLIF(TRIM(p_state), ''), 'Andhra Pradesh'),
    TRIM(p_pincode),
    NULLIF(TRIM(p_landmark), ''),
    NULLIF(TRIM(p_delivery_instructions), ''),
    TRIM(p_delivery_address),
    NULLIF(TRIM(p_google_maps_url), ''),
    v_del_date,
    v_del_shift,
    COALESCE(p_payment_method, 'cod'),
    v_subtotal,
    v_delivery_charge,
    v_total,
    jsonb_build_array(jsonb_build_object('status', 'pending', 'at', NOW(), 'note', 'Order placed'))
  )
  RETURNING id, order_number, lookup_token INTO v_order_id, v_order_number, v_lookup_token;

  FOR v_item IN
    SELECT
      (elem->>'product_id')::UUID AS product_id,
      SUM((elem->>'quantity')::NUMERIC(10, 3)) AS quantity
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::UUID
  LOOP
    v_qty := v_item.quantity;
    SELECT * INTO v_product FROM public.products WHERE id = v_item.product_id;
    v_line_total := ROUND(v_product.price_per_unit * v_qty, 2);

    INSERT INTO public.order_items (
      order_id, product_id, product_name, milk_type, unit_type, quantity, unit_price, line_total
    ) VALUES (
      v_order_id, v_product.id, v_product.name, v_product.milk_type, v_product.unit_type,
      v_qty, v_product.price_per_unit, v_line_total
    )
    RETURNING id INTO v_order_item_id;

    UPDATE public.products
    SET available_stock = available_stock - v_qty
    WHERE id = v_product.id;

    INSERT INTO public.inventory_movements (
      movement_date, shift, milk_type, product_id, movement_type,
      quantity_change, reference_type, reference_id, notes
    ) VALUES (
      v_del_date, v_del_shift, v_product.milk_type, v_product.id,
      'order_allocation', -v_qty, 'order_item', v_order_item_id,
      'Reserved for order ' || v_order_number
    )
    ON CONFLICT DO NOTHING;

    v_total_qty := v_total_qty + v_qty;
    v_item_summary := CASE
      WHEN v_item_summary = '' THEN v_product.milk_type || ' (' || v_qty || ' ' || v_product.unit_type || ')'
      ELSE v_item_summary || ', ' || v_product.milk_type || ' (' || v_qty || ' ' || v_product.unit_type || ')'
    END;
  END LOOP;

  IF v_del_date = v_ist_today THEN
    v_unit_price := CASE
      WHEN v_total_qty > 0 THEN ROUND(v_total / v_total_qty, 2)
      ELSE v_total
    END;

    INSERT INTO public.delivery_records (
      delivery_date, shift, source_type, order_id, customer_id,
      customer_name, mobile, delivery_address, area_name,
      milk_type, quantity, unit_price, total_amount, delivery_status
    ) VALUES (
      v_del_date, v_del_shift, 'order', v_order_id, v_profile_id,
      TRIM(p_customer_name), TRIM(p_mobile), TRIM(p_delivery_address),
      COALESCE(NULLIF(TRIM(p_village), ''), NULLIF(TRIM(p_town), ''), TRIM(p_city)),
      COALESCE(NULLIF(v_item_summary, ''), 'dairy'),
      GREATEST(v_total_qty, 1),
      v_unit_price,
      v_total,
      'scheduled'
    )
    ON CONFLICT (order_id) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'lookup_token', v_lookup_token,
    'subtotal', v_subtotal,
    'delivery_charge', v_delivery_charge,
    'total_amount', v_total,
    'duplicate', FALSE
  );
END;
$$;

REVOKE ALL ON FUNCTION public.place_order(
  TEXT, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.place_order(
  TEXT, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT
) TO anon, authenticated, service_role;
