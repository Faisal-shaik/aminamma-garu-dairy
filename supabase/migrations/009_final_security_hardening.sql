-- ============================================================================
-- Migration 009: Final Security, Authorization, Immutability & Inventory Hardening
-- Aminamma Garu Dairy
-- Strictly additive migration preserving migrations 001-008 and all tables.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Additive Schema Support for Future-Dated Subscription Cancellations
-- ----------------------------------------------------------------------------
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS scheduled_cancel_date DATE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'chk_subscriptions_scheduled_cancel_date'
      AND table_schema = 'public'
      AND table_name = 'subscriptions'
  ) THEN
    ALTER TABLE public.subscriptions
      ADD CONSTRAINT chk_subscriptions_scheduled_cancel_date
      CHECK (scheduled_cancel_date IS NULL OR scheduled_cancel_date >= start_date);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. Harden set_updated_at() with explicit search_path
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Harden Finalized Invoice Immutability (UPDATE & DELETE) + search_path
--    Allows legitimate payment updates ONLY from record_customer_payment()
--    via transaction-local GUC `app.invoice_payment_context`.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_finalized_invoice()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_in_payment_ctx BOOLEAN := (
    COALESCE(current_setting('app.invoice_payment_context', TRUE), '') = 'record_customer_payment'
  );
BEGIN
  IF OLD.is_immutable = TRUE OR OLD.status IN ('finalized', 'partially_paid', 'paid', 'voided') THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.invoice_number IS DISTINCT FROM OLD.invoice_number
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.billing_period_start IS DISTINCT FROM OLD.billing_period_start
       OR NEW.billing_period_end IS DISTINCT FROM OLD.billing_period_end
       OR NEW.billing_cycle IS DISTINCT FROM OLD.billing_cycle
       OR NEW.previous_balance IS DISTINCT FROM OLD.previous_balance
       OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
       OR NEW.delivery_charges IS DISTINCT FROM OLD.delivery_charges
       OR NEW.adjustments IS DISTINCT FROM OLD.adjustments
       OR NEW.current_bill_total IS DISTINCT FROM OLD.current_bill_total
       OR NEW.total_payable IS DISTINCT FROM OLD.total_payable
       OR NEW.is_immutable IS DISTINCT FROM OLD.is_immutable
       OR NEW.generated_by IS DISTINCT FROM OLD.generated_by
       OR NEW.finalized_at IS DISTINCT FROM OLD.finalized_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Finalized invoices are immutable. Create an adjustment or credit note instead.';
    END IF;

    IF NOT v_in_payment_ctx THEN
      IF NEW.amount_paid IS DISTINCT FROM OLD.amount_paid
         OR NEW.outstanding_balance IS DISTINCT FROM OLD.outstanding_balance
         OR NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Finalized invoice payment fields can only be updated by record_customer_payment().';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_finalized_invoice_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.is_immutable = TRUE OR OLD.status IN ('finalized', 'partially_paid', 'paid', 'voided') THEN
    RAISE EXCEPTION 'Finalized, partially paid, paid, or voided invoices cannot be deleted.';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_finalized_invoice_delete ON public.invoices;
CREATE TRIGGER trg_prevent_finalized_invoice_delete
  BEFORE DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.prevent_finalized_invoice_delete();

-- ----------------------------------------------------------------------------
-- 3. Customer Ledger Immutability Trigger (block all UPDATE / DELETE)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Customer ledger entries are immutable and cannot be updated or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_ledger_mutation ON public.customer_ledger;
CREATE TRIGGER trg_prevent_ledger_mutation
  BEFORE UPDATE OR DELETE ON public.customer_ledger
  FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_mutation();

-- ----------------------------------------------------------------------------
-- 4. Fix get_customer_balance(): reject anon & NULL-profile cross-access,
--    while preserving admin, owning customer, and trusted server/RPC calls.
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

-- ----------------------------------------------------------------------------
-- 5. Fix update_subscription_state():
--    * Reject auth.uid() IS NULL and NULL profile IDs for customer operations
--    * Use IS DISTINCT FROM instead of <>
--    * Support future-dated pauses/cancellations without premature cutoff
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_subscription_state(
  p_subscription_id UUID,
  p_action TEXT,
  p_effective_date DATE DEFAULT CURRENT_DATE,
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
  v_eff_date DATE := COALESCE(p_effective_date, CURRENT_DATE);
  v_min_qty NUMERIC(10, 3) := 0.250;
  v_max_qty NUMERIC(10, 3) := 20.000;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required';
  END IF;

  v_profile_id := public.current_profile_id();

  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription not found';
  END IF;

  IF NOT public.is_admin()
     AND (v_profile_id IS NULL OR v_sub.customer_id IS DISTINCT FROM v_profile_id) THEN
    RAISE EXCEPTION 'Unauthorized to modify this subscription';
  END IF;

  IF NOT public.is_admin() AND v_eff_date < CURRENT_DATE THEN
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
    IF v_eff_date <= CURRENT_DATE THEN
      UPDATE public.subscriptions
      SET status = 'paused',
          paused_from = v_eff_date,
          paused_until = p_paused_until
      WHERE id = p_subscription_id;
    ELSE
      -- Future-dated pause: remain active until v_eff_date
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
    IF v_eff_date <= CURRENT_DATE THEN
      UPDATE public.subscriptions
      SET status = 'cancelled',
          end_date = GREATEST(v_sub.start_date, v_eff_date),
          scheduled_cancel_date = NULL,
          paused_from = NULL,
          paused_until = NULL
      WHERE id = p_subscription_id;
    ELSE
      -- Future-dated cancellation: keep delivering until v_eff_date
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

-- ----------------------------------------------------------------------------
-- 6. Harden place_order():
--    * Prevent cross-caller idempotency replay token disclosure
--    * Compute accurate per-unit price for delivery_records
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
  v_del_date DATE := COALESCE(p_preferred_delivery_date, CURRENT_DATE);
  v_del_shift TEXT := COALESCE(p_preferred_delivery_shift, 'morning');
  v_item_summary TEXT := '';
  v_total_qty NUMERIC(10, 3) := 0;
  v_clean_idem TEXT := NULLIF(TRIM(p_idempotency_key), '');
  v_unit_price NUMERIC(12, 2) := 0;
BEGIN
  v_profile_id := public.current_profile_id();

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

  IF v_del_date < CURRENT_DATE THEN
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

  IF v_del_date = CURRENT_DATE THEN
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

-- ----------------------------------------------------------------------------
-- 7. Harden generate_daily_deliveries():
--    * Allow only Admin OR trusted server/cron (service_role / postgres)
--    * Auto-pause, auto-resume after paused_until, and process future cancellations
--    * Preserve FOR UPDATE locking, exact stock checks, and idempotency
--    * Fix order delivery_records.unit_price calculation
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_daily_deliveries(
  p_target_date DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub RECORD;
  v_ord RECORD;
  v_shifts TEXT[];
  v_shift TEXT;
  v_sub_del_id UUID;
  v_created_subs INTEGER := 0;
  v_created_orders INTEGER := 0;
  v_skipped_insufficient INTEGER := 0;
  v_insufficient_details JSONB := '[]'::JSONB;
  v_dow INTEGER;
  v_dom INTEGER;
  v_current_price NUMERIC(12, 2);
  v_target_product RECORD;
  v_is_trusted_server BOOLEAN := (
    COALESCE(auth.role(), '') = 'service_role'
    OR (auth.uid() IS NULL AND auth.role() IS NULL AND session_user IN ('postgres', 'supabase_admin'))
  );
BEGIN
  IF NOT v_is_trusted_server THEN
    IF auth.uid() IS NULL OR NOT public.is_admin() THEN
      RAISE EXCEPTION 'Unauthorized: admin or scheduled server access required';
    END IF;
  END IF;

  -- 1. Process scheduled cancellations whose effective date has arrived
  FOR v_sub IN
    SELECT * FROM public.subscriptions
    WHERE status IN ('active', 'paused')
      AND scheduled_cancel_date IS NOT NULL
      AND scheduled_cancel_date <= p_target_date
    FOR UPDATE
  LOOP
    UPDATE public.subscriptions
    SET status = 'cancelled',
        end_date = GREATEST(start_date, v_sub.scheduled_cancel_date),
        scheduled_cancel_date = NULL,
        paused_from = NULL,
        paused_until = NULL
    WHERE id = v_sub.id;

    INSERT INTO public.subscription_history (
      subscription_id, changed_by, change_type, effective_date, old_values, new_values, notes
    ) VALUES (
      v_sub.id, NULL, 'auto_cancel', v_sub.scheduled_cancel_date,
      jsonb_build_object('status', v_sub.status, 'scheduled_cancel_date', v_sub.scheduled_cancel_date),
      jsonb_build_object('status', 'cancelled'),
      'Scheduled cancellation applied'
    );
  END LOOP;

  -- 2. Auto-resume paused subscriptions whose pause window has ended
  FOR v_sub IN
    SELECT * FROM public.subscriptions
    WHERE status = 'paused'
      AND paused_until IS NOT NULL
      AND paused_until < p_target_date
    FOR UPDATE
  LOOP
    UPDATE public.subscriptions
    SET status = 'active',
        paused_from = NULL,
        paused_until = NULL
    WHERE id = v_sub.id;

    INSERT INTO public.subscription_history (
      subscription_id, changed_by, change_type, effective_date, old_values, new_values, notes
    ) VALUES (
      v_sub.id, NULL, 'auto_resume', p_target_date,
      jsonb_build_object('status', 'paused', 'paused_from', v_sub.paused_from, 'paused_until', v_sub.paused_until),
      jsonb_build_object('status', 'active'),
      'Automatically resumed after pause end date'
    );
  END LOOP;

  -- 3. Auto-pause active subscriptions whose scheduled pause start has arrived
  FOR v_sub IN
    SELECT * FROM public.subscriptions
    WHERE status = 'active'
      AND paused_from IS NOT NULL
      AND paused_from <= p_target_date
      AND (paused_until IS NULL OR p_target_date <= paused_until)
    FOR UPDATE
  LOOP
    UPDATE public.subscriptions
    SET status = 'paused'
    WHERE id = v_sub.id;

    INSERT INTO public.subscription_history (
      subscription_id, changed_by, change_type, effective_date, old_values, new_values, notes
    ) VALUES (
      v_sub.id, NULL, 'auto_pause', v_sub.paused_from,
      jsonb_build_object('status', 'active'),
      jsonb_build_object('status', 'paused', 'paused_from', v_sub.paused_from, 'paused_until', v_sub.paused_until),
      'Scheduled pause activated'
    );
  END LOOP;

  v_dow := EXTRACT(DOW FROM p_target_date)::INTEGER;
  v_dom := EXTRACT(DAY FROM p_target_date)::INTEGER;

  FOR v_sub IN
    SELECT s.*, p.full_name, p.mobile, p.village, p.town, p.city
    FROM public.subscriptions s
    JOIN public.profiles p ON p.id = s.customer_id
    WHERE s.status = 'active'
      AND s.start_date <= p_target_date
      AND (s.end_date IS NULL OR s.end_date >= p_target_date)
      AND (s.scheduled_cancel_date IS NULL OR s.scheduled_cancel_date > p_target_date)
      AND NOT (
        s.paused_from IS NOT NULL
        AND p_target_date >= s.paused_from
        AND (s.paused_until IS NULL OR p_target_date <= s.paused_until)
      )
    ORDER BY s.created_at ASC
  LOOP
    IF v_sub.frequency = 'weekly' AND v_sub.weekly_days IS NOT NULL AND NOT (v_dow = ANY(v_sub.weekly_days)) THEN
      CONTINUE;
    END IF;
    IF v_sub.frequency = 'monthly' AND EXTRACT(DAY FROM v_sub.start_date)::INTEGER <> v_dom THEN
      CONTINUE;
    END IF;

    IF v_sub.delivery_shift = 'both' THEN
      v_shifts := ARRAY['morning', 'evening'];
    ELSE
      v_shifts := ARRAY[v_sub.delivery_shift];
    END IF;

    FOREACH v_shift IN ARRAY v_shifts
    LOOP
      IF EXISTS (
        SELECT 1 FROM public.subscription_deliveries
        WHERE subscription_id = v_sub.id
          AND delivery_date = p_target_date
          AND shift = v_shift
      ) THEN
        CONTINUE;
      END IF;

      v_target_product := NULL;
      IF v_sub.product_id IS NOT NULL THEN
        SELECT * INTO v_target_product
        FROM public.products
        WHERE id = v_sub.product_id
        FOR UPDATE;
      ELSE
        SELECT * INTO v_target_product
        FROM public.products
        WHERE milk_type = v_sub.milk_type
          AND unit_type = 'litre'
          AND is_available = TRUE
        ORDER BY display_order ASC, created_at ASC
        LIMIT 1
        FOR UPDATE;
      END IF;

      IF v_target_product.id IS NULL
         OR NOT v_target_product.is_available
         OR v_target_product.available_stock < v_sub.daily_quantity THEN
        v_skipped_insufficient := v_skipped_insufficient + 1;
        v_insufficient_details := v_insufficient_details || jsonb_build_array(
          jsonb_build_object(
            'subscription_id', v_sub.id,
            'subscription_code', v_sub.subscription_code,
            'customer_name', v_sub.full_name,
            'milk_type', v_sub.milk_type,
            'shift', v_shift,
            'required_qty', v_sub.daily_quantity,
            'available_stock', COALESCE(v_target_product.available_stock, 0),
            'reason', CASE
              WHEN v_target_product.id IS NULL THEN 'no_matching_product'
              WHEN NOT v_target_product.is_available THEN 'product_unavailable'
              ELSE 'insufficient_stock'
            END
          )
        );

        INSERT INTO public.audit_logs (
          actor_profile_id, action, entity_type, entity_id, new_values
        ) VALUES (
          public.current_profile_id(),
          'subscription_delivery_skipped_insufficient_stock',
          'subscriptions',
          v_sub.id,
          jsonb_build_object(
            'delivery_date', p_target_date,
            'shift', v_shift,
            'milk_type', v_sub.milk_type,
            'required_qty', v_sub.daily_quantity,
            'available_stock', COALESCE(v_target_product.available_stock, 0),
            'product_id', v_target_product.id
          )
        );
        CONTINUE;
      END IF;

      v_current_price := COALESCE(v_target_product.price_per_unit, v_sub.price_per_litre);

      INSERT INTO public.subscription_deliveries (
        subscription_id, customer_id, delivery_date, shift, milk_type,
        quantity, unit_price, line_amount, status
      ) VALUES (
        v_sub.id, v_sub.customer_id, p_target_date, v_shift, v_sub.milk_type,
        v_sub.daily_quantity, v_current_price, ROUND(v_sub.daily_quantity * v_current_price, 2), 'scheduled'
      )
      ON CONFLICT (subscription_id, delivery_date, shift) DO NOTHING
      RETURNING id INTO v_sub_del_id;

      IF v_sub_del_id IS NOT NULL THEN
        v_created_subs := v_created_subs + 1;

        INSERT INTO public.delivery_records (
          delivery_date, shift, source_type, subscription_delivery_id,
          customer_id, customer_name, mobile, delivery_address, area_name,
          milk_type, quantity, unit_price, total_amount, delivery_status
        ) VALUES (
          p_target_date, v_shift, 'subscription', v_sub_del_id,
          v_sub.customer_id, v_sub.full_name, v_sub.mobile, v_sub.delivery_address,
          COALESCE(v_sub.area_name, v_sub.village, v_sub.town, v_sub.city),
          v_sub.milk_type, v_sub.daily_quantity, v_current_price,
          ROUND(v_sub.daily_quantity * v_current_price, 2), 'scheduled'
        )
        ON CONFLICT (subscription_delivery_id) DO NOTHING;

        INSERT INTO public.inventory_movements (
          movement_date, shift, milk_type, product_id, movement_type,
          quantity_change, reference_type, reference_id, notes
        ) VALUES (
          p_target_date, v_shift, v_sub.milk_type, v_target_product.id, 'subscription_allocation',
          -v_sub.daily_quantity, 'subscription_delivery', v_sub_del_id,
          'Allocated for subscription ' || v_sub.subscription_code
        )
        ON CONFLICT DO NOTHING;

        IF FOUND THEN
          UPDATE public.products
          SET available_stock = available_stock - v_sub.daily_quantity
          WHERE id = v_target_product.id
            AND available_stock >= v_sub.daily_quantity;
        END IF;
      END IF;
    END LOOP;
  END LOOP;

  FOR v_ord IN
    SELECT o.*,
           COALESCE(STRING_AGG(oi.milk_type || ' (' || oi.quantity || ' ' || oi.unit_type || ')', ', '), 'dairy') AS item_summary,
           COALESCE(SUM(oi.quantity), 1) AS total_qty
    FROM public.orders o
    LEFT JOIN public.order_items oi ON oi.order_id = o.id
    WHERE o.preferred_delivery_date = p_target_date
      AND o.order_status IN ('pending', 'accepted', 'preparing', 'out_for_delivery', 'delivered')
    GROUP BY o.id
  LOOP
    INSERT INTO public.delivery_records (
      delivery_date, shift, source_type, order_id,
      customer_id, customer_name, mobile, delivery_address, area_name,
      milk_type, quantity, unit_price, total_amount, delivery_status
    ) VALUES (
      v_ord.preferred_delivery_date,
      v_ord.preferred_delivery_shift,
      'order',
      v_ord.id,
      v_ord.customer_id,
      v_ord.customer_name,
      v_ord.mobile,
      v_ord.delivery_address,
      COALESCE(v_ord.village, v_ord.town, v_ord.city),
      v_ord.item_summary,
      v_ord.total_qty,
      CASE WHEN v_ord.total_qty > 0 THEN ROUND(v_ord.total_amount / v_ord.total_qty, 2) ELSE v_ord.total_amount END,
      v_ord.total_amount,
      CASE v_ord.order_status
        WHEN 'delivered' THEN 'delivered'
        WHEN 'out_for_delivery' THEN 'out_for_delivery'
        WHEN 'preparing' THEN 'packed'
        ELSE 'scheduled'
      END
    )
    ON CONFLICT (order_id) DO NOTHING;

    IF FOUND THEN
      v_created_orders := v_created_orders + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'target_date', p_target_date,
    'subscription_deliveries_created', v_created_subs,
    'order_deliveries_synced', v_created_orders,
    'skipped_insufficient_stock', v_skipped_insufficient,
    'insufficient_details', v_insufficient_details
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. Fix mark_delivery_status():
--    * Terminal delivery status check for BOTH subscription and order records
--    * Accurate handling of 'scheduled' and 'skipped' order deliveries
--    * Keep delivery_records and orders synchronized + one-time stock restore
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_delivery_status(
  p_delivery_record_id UUID,
  p_new_status TEXT,
  p_remarks TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec RECORD;
  v_sub_del RECORD;
  v_sub RECORD;
  v_target_product_id UUID;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin access required';
  END IF;

  IF p_new_status NOT IN ('scheduled', 'packed', 'out_for_delivery', 'delivered', 'skipped', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid delivery status';
  END IF;

  SELECT * INTO v_rec FROM public.delivery_records WHERE id = p_delivery_record_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delivery record not found';
  END IF;

  IF v_rec.delivery_status = p_new_status AND p_remarks IS NULL THEN
    RETURN;
  END IF;

  IF v_rec.delivery_status IN ('delivered', 'skipped', 'cancelled') THEN
    RAISE EXCEPTION 'Cannot change status of a delivery that is already %', v_rec.delivery_status;
  END IF;

  IF v_rec.source_type = 'subscription' AND v_rec.subscription_delivery_id IS NOT NULL THEN
    SELECT * INTO v_sub_del
    FROM public.subscription_deliveries
    WHERE id = v_rec.subscription_delivery_id
    FOR UPDATE;

    IF v_sub_del.billed_invoice_id IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot change status of a delivery already billed on an invoice';
    END IF;

    IF v_sub_del.status IN ('delivered', 'skipped', 'cancelled') THEN
      RAISE EXCEPTION 'Cannot change status of a delivery that is already %', v_sub_del.status;
    END IF;

    SELECT * INTO v_sub FROM public.subscriptions WHERE id = v_sub_del.subscription_id;
    v_target_product_id := COALESCE(
      v_sub.product_id,
      (
        SELECT id FROM public.products
        WHERE milk_type = v_sub_del.milk_type AND unit_type = 'litre'
        ORDER BY is_available DESC, display_order ASC, created_at ASC
        LIMIT 1
      )
    );

    IF p_new_status IN ('skipped', 'cancelled') THEN
      IF v_target_product_id IS NOT NULL THEN
        PERFORM 1 FROM public.products WHERE id = v_target_product_id FOR UPDATE;
      END IF;

      INSERT INTO public.inventory_movements (
        movement_date, shift, milk_type, product_id, movement_type,
        quantity_change, reference_type, reference_id, notes, created_by
      ) VALUES (
        v_sub_del.delivery_date,
        v_sub_del.shift,
        v_sub_del.milk_type,
        v_target_product_id,
        'order_release',
        v_sub_del.quantity,
        'subscription_delivery_release',
        v_sub_del.id,
        'Stock restored for ' || p_new_status || ' subscription delivery',
        public.current_profile_id()
      )
      ON CONFLICT DO NOTHING;

      IF FOUND AND v_target_product_id IS NOT NULL THEN
        UPDATE public.products
        SET available_stock = available_stock + v_sub_del.quantity
        WHERE id = v_target_product_id;
      END IF;
    END IF;

    UPDATE public.delivery_records
    SET delivery_status = p_new_status,
        remarks = COALESCE(p_remarks, remarks),
        delivered_at = CASE WHEN p_new_status = 'delivered' THEN NOW() ELSE delivered_at END,
        updated_by = public.current_profile_id()
    WHERE id = p_delivery_record_id;

    UPDATE public.subscription_deliveries
    SET status = p_new_status,
        remarks = COALESCE(p_remarks, remarks)
    WHERE id = v_rec.subscription_delivery_id;

  ELSIF v_rec.source_type = 'order' AND v_rec.order_id IS NOT NULL THEN
    IF p_new_status IN ('delivered', 'out_for_delivery', 'packed', 'cancelled') THEN
      PERFORM public.update_order_status(
        v_rec.order_id,
        CASE p_new_status
          WHEN 'delivered' THEN 'delivered'
          WHEN 'out_for_delivery' THEN 'out_for_delivery'
          WHEN 'packed' THEN 'preparing'
          WHEN 'cancelled' THEN 'cancelled'
        END,
        p_remarks
      );

      IF p_remarks IS NOT NULL THEN
        UPDATE public.delivery_records
        SET remarks = p_remarks,
            updated_by = public.current_profile_id()
        WHERE id = p_delivery_record_id;
      END IF;
    ELSE
      -- 'scheduled' or 'skipped': update delivery_records without mutating orders.order_status to 'accepted'
      UPDATE public.delivery_records
      SET delivery_status = p_new_status,
          remarks = COALESCE(p_remarks, remarks),
          updated_by = public.current_profile_id()
      WHERE id = p_delivery_record_id;

      INSERT INTO public.audit_logs (
        actor_profile_id, action, entity_type, entity_id, old_values, new_values
      ) VALUES (
        public.current_profile_id(),
        'order_delivery_status_updated',
        'delivery_records',
        p_delivery_record_id,
        jsonb_build_object('delivery_status', v_rec.delivery_status),
        jsonb_build_object('delivery_status', p_new_status, 'order_id', v_rec.order_id, 'remarks', p_remarks)
      );
    END IF;
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. Update record_customer_payment() to set transaction-local GUC so
--    protect_finalized_invoice() permits legitimate payment status updates.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_customer_payment(
  p_customer_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_payment_date DATE DEFAULT CURRENT_DATE,
  p_invoice_id UUID DEFAULT NULL,
  p_order_id UUID DEFAULT NULL,
  p_reference_number TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing RECORD;
  v_payment_id UUID;
  v_receipt_number TEXT;
  v_prev_balance NUMERIC(12, 2);
  v_new_balance NUMERIC(12, 2);
  v_inv RECORD;
  v_ord RECORD;
  v_remaining NUMERIC(12, 2);
  v_apply NUMERIC(12, 2);
  v_new_paid NUMERIC(12, 2);
  v_total_order_paid NUMERIC(12, 2);
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin access required';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero';
  END IF;

  IF p_idempotency_key IS NOT NULL AND LENGTH(TRIM(p_idempotency_key)) > 0 THEN
    SELECT id, receipt_number INTO v_existing
    FROM public.payments WHERE idempotency_key = p_idempotency_key LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('payment_id', v_existing.id, 'receipt_number', v_existing.receipt_number, 'duplicate', TRUE);
    END IF;
  END IF;

  IF p_invoice_id IS NOT NULL THEN
    SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
    IF NOT FOUND OR v_inv.customer_id <> p_customer_id OR v_inv.status = 'voided' THEN
      RAISE EXCEPTION 'Invalid or voided invoice for this customer';
    END IF;
  END IF;

  IF p_order_id IS NOT NULL THEN
    SELECT * INTO v_ord FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND OR v_ord.customer_id IS DISTINCT FROM p_customer_id OR v_ord.order_status = 'cancelled' THEN
      RAISE EXCEPTION 'Invalid or cancelled order for this customer';
    END IF;
  END IF;

  INSERT INTO public.payments (
    idempotency_key, customer_id, invoice_id, order_id, payment_date,
    amount, payment_method, reference_number, notes, recorded_by
  ) VALUES (
    NULLIF(TRIM(p_idempotency_key), ''),
    p_customer_id,
    p_invoice_id,
    p_order_id,
    COALESCE(p_payment_date, CURRENT_DATE),
    p_amount,
    p_payment_method,
    NULLIF(TRIM(p_reference_number), ''),
    NULLIF(TRIM(p_notes), ''),
    public.current_profile_id()
  )
  RETURNING id, receipt_number INTO v_payment_id, v_receipt_number;

  v_prev_balance := public.get_customer_balance(p_customer_id);

  IF p_order_id IS NOT NULL THEN
    SELECT * INTO v_ord FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF FOUND THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.invoice_items WHERE source_type = 'order' AND source_id = p_order_id
      ) AND NOT EXISTS (
        SELECT 1 FROM public.customer_ledger WHERE entry_type = 'order_charge' AND reference_id = p_order_id
      ) THEN
        v_prev_balance := v_prev_balance + v_ord.total_amount;
        INSERT INTO public.customer_ledger (
          customer_id, entry_date, entry_type, reference_type, reference_id,
          description, debit_amount, credit_amount, balance_after, created_by
        ) VALUES (
          p_customer_id,
          v_ord.preferred_delivery_date,
          'order_charge',
          'orders',
          p_order_id,
          'Order ' || v_ord.order_number,
          v_ord.total_amount,
          0.00,
          v_prev_balance,
          public.current_profile_id()
        );
      END IF;
    END IF;
  END IF;

  v_new_balance := v_prev_balance - p_amount;

  INSERT INTO public.customer_ledger (
    customer_id, entry_date, entry_type, reference_type, reference_id,
    description, debit_amount, credit_amount, balance_after, created_by
  ) VALUES (
    p_customer_id,
    COALESCE(p_payment_date, CURRENT_DATE),
    'payment',
    'payments',
    v_payment_id,
    'Payment ' || v_receipt_number || ' via ' || UPPER(p_payment_method),
    0.00,
    p_amount,
    v_new_balance,
    public.current_profile_id()
  );

  PERFORM set_config('app.invoice_payment_context', 'record_customer_payment', TRUE);

  v_remaining := p_amount;

  IF p_invoice_id IS NOT NULL THEN
    SELECT * INTO v_inv FROM public.invoices
    WHERE id = p_invoice_id AND customer_id = p_customer_id AND status IN ('finalized', 'partially_paid')
    FOR UPDATE;
    IF FOUND AND v_inv.outstanding_balance > 0 THEN
      v_apply := LEAST(v_remaining, v_inv.outstanding_balance);
      v_new_paid := v_inv.amount_paid + v_apply;
      UPDATE public.invoices
      SET amount_paid = v_new_paid,
          outstanding_balance = GREATEST(0, current_bill_total - v_new_paid),
          status = CASE
            WHEN v_new_paid >= current_bill_total THEN 'paid'
            WHEN v_new_paid > 0 THEN 'partially_paid'
            ELSE status
          END
      WHERE id = v_inv.id;
      v_remaining := v_remaining - v_apply;
    END IF;
  END IF;

  IF v_remaining > 0 AND p_order_id IS NULL THEN
    FOR v_inv IN
      SELECT * FROM public.invoices
      WHERE customer_id = p_customer_id
        AND status IN ('finalized', 'partially_paid')
        AND outstanding_balance > 0
      ORDER BY billing_period_end ASC, created_at ASC
      FOR UPDATE
    LOOP
      EXIT WHEN v_remaining <= 0;
      v_apply := LEAST(v_remaining, v_inv.outstanding_balance);
      v_new_paid := v_inv.amount_paid + v_apply;
      UPDATE public.invoices
      SET amount_paid = v_new_paid,
          outstanding_balance = GREATEST(0, current_bill_total - v_new_paid),
          status = CASE
            WHEN v_new_paid >= current_bill_total THEN 'paid'
            WHEN v_new_paid > 0 THEN 'partially_paid'
            ELSE status
          END
      WHERE id = v_inv.id;
      v_remaining := v_remaining - v_apply;
    END LOOP;
  END IF;

  PERFORM set_config('app.invoice_payment_context', '', TRUE);

  IF p_order_id IS NOT NULL AND v_ord.id IS NOT NULL THEN
    SELECT COALESCE(SUM(amount), 0) INTO v_total_order_paid
    FROM public.payments
    WHERE order_id = p_order_id;

    UPDATE public.orders
    SET payment_status = CASE
      WHEN v_total_order_paid >= v_ord.total_amount THEN 'paid'
      WHEN v_total_order_paid > 0 THEN 'partially_paid'
      ELSE payment_status
    END
    WHERE id = p_order_id;
  END IF;

  INSERT INTO public.audit_logs (
    actor_profile_id, action, entity_type, entity_id, new_values
  ) VALUES (
    public.current_profile_id(),
    'payment_recorded',
    'payments',
    v_payment_id,
    jsonb_build_object('receipt_number', v_receipt_number, 'amount', p_amount, 'method', p_payment_method)
  );

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'receipt_number', v_receipt_number,
    'balance_after', v_new_balance,
    'duplicate', FALSE
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 10. Fix sync_collection_to_inventory():
--     * Eliminate silent GREATEST(0, ...) clamping & phantom stock creation
--     * Lock product rows FOR UPDATE in deterministic order
--     * Reject edits/deletes when collected stock has already been allocated
--     * Preserve accurate inventory_movements history
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_collection_to_inventory()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_diff NUMERIC(10, 3);
  v_old_product_id UUID;
  v_new_product_id UUID;
  v_old_stock NUMERIC(10, 3);
  v_lock_id UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT id INTO v_new_product_id
    FROM public.products
    WHERE milk_type = NEW.milk_type AND unit_type = 'litre'
    ORDER BY is_available DESC, display_order ASC, created_at ASC
    LIMIT 1
    FOR UPDATE;

    INSERT INTO public.inventory_movements (
      movement_date, shift, milk_type, product_id, movement_type, quantity_change,
      reference_type, reference_id, notes, created_by
    ) VALUES (
      NEW.collection_date, NEW.shift, NEW.milk_type, v_new_product_id, 'collection', NEW.quantity_litres,
      'milk_collections', NEW.id, 'Milk collection recorded', NEW.recorded_by
    );

    IF v_new_product_id IS NOT NULL THEN
      UPDATE public.products
      SET available_stock = available_stock + NEW.quantity_litres
      WHERE id = v_new_product_id;
    END IF;

    IF NEW.fat_percentage IS NOT NULL OR NEW.snf_percentage IS NOT NULL THEN
      INSERT INTO public.milk_quality_records (
        collection_id, test_date, shift, milk_type, fat_percentage, snf_percentage, remarks, tested_by
      ) VALUES (
        NEW.id, NEW.collection_date, NEW.shift, NEW.milk_type, NEW.fat_percentage, NEW.snf_percentage, NEW.quality_remarks, NEW.recorded_by
      );
    END IF;
    RETURN NEW;

  ELSIF TG_OP = 'UPDATE' THEN
    SELECT product_id INTO v_old_product_id
    FROM public.inventory_movements
    WHERE reference_type = 'milk_collections'
      AND reference_id = NEW.id
      AND movement_type = 'collection'
    LIMIT 1;

    IF v_old_product_id IS NULL THEN
      SELECT id INTO v_old_product_id
      FROM public.products
      WHERE milk_type = OLD.milk_type AND unit_type = 'litre'
      ORDER BY is_available DESC, display_order ASC, created_at ASC
      LIMIT 1;
    END IF;

    IF NEW.milk_type = OLD.milk_type THEN
      v_diff := NEW.quantity_litres - OLD.quantity_litres;
      IF v_old_product_id IS NOT NULL THEN
        SELECT available_stock INTO v_old_stock
        FROM public.products
        WHERE id = v_old_product_id
        FOR UPDATE;

        IF v_diff < 0 AND (v_old_stock + v_diff) < 0 THEN
          RAISE EXCEPTION 'Cannot reduce milk collection by % L: only % L unallocated stock remains', ABS(v_diff), v_old_stock;
        END IF;

        UPDATE public.products
        SET available_stock = available_stock + v_diff
        WHERE id = v_old_product_id;
      END IF;

      UPDATE public.inventory_movements
      SET movement_date = NEW.collection_date,
          shift = NEW.shift,
          milk_type = NEW.milk_type,
          product_id = COALESCE(product_id, v_old_product_id),
          quantity_change = NEW.quantity_litres
      WHERE reference_type = 'milk_collections'
        AND reference_id = NEW.id
        AND movement_type = 'collection';
    ELSE
      SELECT id INTO v_new_product_id
      FROM public.products
      WHERE milk_type = NEW.milk_type AND unit_type = 'litre'
      ORDER BY is_available DESC, display_order ASC, created_at ASC
      LIMIT 1;

      -- Deterministic row-lock order to prevent deadlocks
      FOR v_lock_id IN
        SELECT id FROM public.products
        WHERE id IN (v_old_product_id, v_new_product_id)
        ORDER BY id ASC
      LOOP
        PERFORM 1 FROM public.products WHERE id = v_lock_id FOR UPDATE;
      END LOOP;

      IF v_old_product_id IS NOT NULL THEN
        SELECT available_stock INTO v_old_stock FROM public.products WHERE id = v_old_product_id;
        IF v_old_stock < OLD.quantity_litres THEN
          RAISE EXCEPTION 'Cannot change milk type: % L already allocated or sold (available: % L)', OLD.quantity_litres, v_old_stock;
        END IF;

        UPDATE public.products
        SET available_stock = available_stock - OLD.quantity_litres
        WHERE id = v_old_product_id;
      END IF;

      IF v_new_product_id IS NOT NULL THEN
        UPDATE public.products
        SET available_stock = available_stock + NEW.quantity_litres
        WHERE id = v_new_product_id;
      END IF;

      UPDATE public.inventory_movements
      SET movement_date = NEW.collection_date,
          shift = NEW.shift,
          milk_type = NEW.milk_type,
          product_id = v_new_product_id,
          quantity_change = NEW.quantity_litres
      WHERE reference_type = 'milk_collections'
        AND reference_id = NEW.id
        AND movement_type = 'collection';
    END IF;
    RETURN NEW;

  ELSIF TG_OP = 'DELETE' THEN
    SELECT product_id INTO v_old_product_id
    FROM public.inventory_movements
    WHERE reference_type = 'milk_collections'
      AND reference_id = OLD.id
      AND movement_type = 'collection'
    LIMIT 1;

    IF v_old_product_id IS NULL THEN
      SELECT id INTO v_old_product_id
      FROM public.products
      WHERE milk_type = OLD.milk_type AND unit_type = 'litre'
      ORDER BY is_available DESC, display_order ASC, created_at ASC
      LIMIT 1;
    END IF;

    IF v_old_product_id IS NOT NULL THEN
      SELECT available_stock INTO v_old_stock
      FROM public.products
      WHERE id = v_old_product_id
      FOR UPDATE;

      IF v_old_stock < OLD.quantity_litres THEN
        RAISE EXCEPTION 'Cannot delete milk collection: % L already allocated or sold (available: % L)', OLD.quantity_litres, v_old_stock;
      END IF;

      UPDATE public.products
      SET available_stock = available_stock - OLD.quantity_litres
      WHERE id = v_old_product_id;
    END IF;

    -- Record reversing movement to preserve full inventory movement history
    INSERT INTO public.inventory_movements (
      movement_date, shift, milk_type, product_id, movement_type,
      quantity_change, reference_type, reference_id, notes, created_by
    ) VALUES (
      OLD.collection_date, OLD.shift, OLD.milk_type, v_old_product_id, 'adjustment',
      -OLD.quantity_litres, 'milk_collection_deleted', OLD.id,
      'Reversal for deleted milk collection ' || OLD.id,
      public.current_profile_id()
    )
    ON CONFLICT DO NOTHING;

    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

-- ----------------------------------------------------------------------------
-- 11. RLS Policy Hardening & initPlan Optimization + Staff Role Documentation
--     Note on 'staff' role:
--       'staff' is intentionally seeded in public.roles (migration 001) as a
--       reserved future role and currently grants NO admin, billing, inventory,
--       or cross-customer privileges (is_admin() strictly checks r.name = 'admin').
-- ----------------------------------------------------------------------------

-- Roles
DROP POLICY IF EXISTS "Admin manage roles" ON public.roles;
CREATE POLICY "Admin manage roles" ON public.roles
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Profiles
DROP POLICY IF EXISTS "Users read own profile" ON public.profiles;
CREATE POLICY "Users read own profile" ON public.profiles
  FOR SELECT USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Users update own profile" ON public.profiles;
CREATE POLICY "Users update own profile" ON public.profiles
  FOR UPDATE USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND role_id = (SELECT role_id FROM public.profiles WHERE user_id = (SELECT auth.uid()))
    AND is_active = (SELECT is_active FROM public.profiles WHERE user_id = (SELECT auth.uid()))
    AND customer_code = (SELECT customer_code FROM public.profiles WHERE user_id = (SELECT auth.uid()))
    AND customer_type = (SELECT customer_type FROM public.profiles WHERE user_id = (SELECT auth.uid()))
    AND email IS NOT DISTINCT FROM (SELECT email FROM public.profiles WHERE user_id = (SELECT auth.uid()))
    AND notes IS NOT DISTINCT FROM (SELECT notes FROM public.profiles WHERE user_id = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "Admin full access profiles" ON public.profiles;
CREATE POLICY "Admin full access profiles" ON public.profiles
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Addresses
DROP POLICY IF EXISTS "Customer manage own addresses" ON public.addresses;
CREATE POLICY "Customer manage own addresses" ON public.addresses
  FOR ALL USING (profile_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin()))
  WITH CHECK (profile_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin()));

-- Dairy Settings
DROP POLICY IF EXISTS "Admin update dairy settings" ON public.dairy_settings;
CREATE POLICY "Admin update dairy settings" ON public.dairy_settings
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Audit Logs
DROP POLICY IF EXISTS "Admin read audit logs" ON public.audit_logs;
CREATE POLICY "Admin read audit logs" ON public.audit_logs
  FOR SELECT USING ((SELECT public.is_admin()));

-- Categories
DROP POLICY IF EXISTS "Public read categories" ON public.categories;
CREATE POLICY "Public read categories" ON public.categories
  FOR SELECT USING (is_active = TRUE OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin manage categories" ON public.categories;
CREATE POLICY "Admin manage categories" ON public.categories
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Products
DROP POLICY IF EXISTS "Admin manage products" ON public.products;
CREATE POLICY "Admin manage products" ON public.products
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Promotions
DROP POLICY IF EXISTS "Public read promotions" ON public.promotions;
CREATE POLICY "Public read promotions" ON public.promotions
  FOR SELECT USING (is_active = TRUE OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin manage promotions" ON public.promotions;
CREATE POLICY "Admin manage promotions" ON public.promotions
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Milk Collections, Quality, Rate Charts, Inventory Movements
DROP POLICY IF EXISTS "Admin manage milk collections" ON public.milk_collections;
CREATE POLICY "Admin manage milk collections" ON public.milk_collections
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin manage milk quality" ON public.milk_quality_records;
CREATE POLICY "Admin manage milk quality" ON public.milk_quality_records
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin manage rate charts" ON public.milk_rate_charts;
CREATE POLICY "Admin manage rate charts" ON public.milk_rate_charts
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin manage inventory movements" ON public.inventory_movements;
CREATE POLICY "Admin manage inventory movements" ON public.inventory_movements
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Orders & Order Items
DROP POLICY IF EXISTS "Customer read own orders" ON public.orders;
CREATE POLICY "Customer read own orders" ON public.orders
  FOR SELECT USING (customer_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin manage orders" ON public.orders;
CREATE POLICY "Admin manage orders" ON public.orders
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Customer read own order items" ON public.order_items;
CREATE POLICY "Customer read own order items" ON public.order_items
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_id AND (o.customer_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin()))
    )
  );

DROP POLICY IF EXISTS "Admin manage order items" ON public.order_items;
CREATE POLICY "Admin manage order items" ON public.order_items
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Subscriptions, History, Deliveries
DROP POLICY IF EXISTS "Customer read own subscriptions" ON public.subscriptions;
CREATE POLICY "Customer read own subscriptions" ON public.subscriptions
  FOR SELECT USING (customer_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Customer create own subscription" ON public.subscriptions;
CREATE POLICY "Customer create own subscription" ON public.subscriptions
  FOR INSERT WITH CHECK (
    (customer_id = (SELECT public.current_profile_id()) AND status = 'pending_approval')
    OR (SELECT public.is_admin())
  );

DROP POLICY IF EXISTS "Admin manage subscriptions" ON public.subscriptions;
CREATE POLICY "Admin manage subscriptions" ON public.subscriptions
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Customer read own subscription history" ON public.subscription_history;
CREATE POLICY "Customer read own subscription history" ON public.subscription_history
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.subscriptions s
      WHERE s.id = subscription_id AND (s.customer_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin()))
    )
  );

DROP POLICY IF EXISTS "Admin manage subscription history" ON public.subscription_history;
CREATE POLICY "Admin manage subscription history" ON public.subscription_history
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Customer read own sub deliveries" ON public.subscription_deliveries;
CREATE POLICY "Customer read own sub deliveries" ON public.subscription_deliveries
  FOR SELECT USING (customer_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin manage sub deliveries" ON public.subscription_deliveries;
CREATE POLICY "Admin manage sub deliveries" ON public.subscription_deliveries
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Customer read own delivery records" ON public.delivery_records;
CREATE POLICY "Customer read own delivery records" ON public.delivery_records
  FOR SELECT USING (customer_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin manage delivery records" ON public.delivery_records;
CREATE POLICY "Admin manage delivery records" ON public.delivery_records
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Invoices (restrict direct admin mutation to draft-only; finalized rows managed via RPCs)
DROP POLICY IF EXISTS "Customer read own invoices" ON public.invoices;
CREATE POLICY "Customer read own invoices" ON public.invoices
  FOR SELECT USING (customer_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin manage invoices" ON public.invoices;
DROP POLICY IF EXISTS "Admin insert draft invoices" ON public.invoices;
CREATE POLICY "Admin insert draft invoices" ON public.invoices
  FOR INSERT WITH CHECK ((SELECT public.is_admin()) AND status = 'draft' AND is_immutable = FALSE);

DROP POLICY IF EXISTS "Admin update draft invoices" ON public.invoices;
CREATE POLICY "Admin update draft invoices" ON public.invoices
  FOR UPDATE USING ((SELECT public.is_admin()) AND status = 'draft' AND is_immutable = FALSE)
  WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin delete draft invoices" ON public.invoices;
CREATE POLICY "Admin delete draft invoices" ON public.invoices
  FOR DELETE USING ((SELECT public.is_admin()) AND status = 'draft' AND is_immutable = FALSE);

DROP POLICY IF EXISTS "Customer read own invoice items" ON public.invoice_items;
CREATE POLICY "Customer read own invoice items" ON public.invoice_items
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.invoices i
      WHERE i.id = invoice_id AND (i.customer_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin()))
    )
  );

DROP POLICY IF EXISTS "Admin manage invoice items" ON public.invoice_items;
CREATE POLICY "Admin manage invoice items" ON public.invoice_items
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Payments
DROP POLICY IF EXISTS "Customer read own payments" ON public.payments;
CREATE POLICY "Customer read own payments" ON public.payments
  FOR SELECT USING (customer_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin manage payments" ON public.payments;
CREATE POLICY "Admin manage payments" ON public.payments
  FOR ALL USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Customer Ledger (append-only: remove direct UPDATE/DELETE under RLS in addition to trigger)
DROP POLICY IF EXISTS "Customer read own ledger" ON public.customer_ledger;
CREATE POLICY "Customer read own ledger" ON public.customer_ledger
  FOR SELECT USING (customer_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin manage ledger" ON public.customer_ledger;
DROP POLICY IF EXISTS "Admin insert ledger" ON public.customer_ledger;
CREATE POLICY "Admin insert ledger" ON public.customer_ledger
  FOR INSERT WITH CHECK ((SELECT public.is_admin()));

-- ----------------------------------------------------------------------------
-- 12. Explicit EXECUTE Permission Hardening Across All Functions (001-009)
-- ----------------------------------------------------------------------------

-- A. Internal trigger functions: not directly callable by API roles
--    (PostgreSQL triggers execute independently of caller EXECUTE grants.)
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.audit_product_price_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_collection_to_inventory() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_subscription_defaults() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_finalized_invoice() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_finalized_invoice_delete() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_ledger_mutation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.audit_milk_collection_changes() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.audit_admin_config_changes() FROM PUBLIC, anon, authenticated;

-- B. RLS helper functions: needed by RLS expressions for anon & authenticated
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.current_profile_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_profile_id() TO anon, authenticated, service_role;

-- C. Intentionally public storefront / guest RPCs
REVOKE ALL ON FUNCTION public.place_order(
  TEXT, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.place_order(
  TEXT, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT
) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.lookup_guest_order(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_guest_order(TEXT, TEXT) TO anon, authenticated, service_role;

-- D. Authenticated customer / admin RPCs (explicitly revoked from PUBLIC & anon)
REVOKE ALL ON FUNCTION public.update_subscription_state(
  UUID, TEXT, DATE, NUMERIC, TEXT, DATE, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_subscription_state(
  UUID, TEXT, DATE, NUMERIC, TEXT, DATE, TEXT
) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_customer_balance(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_customer_balance(UUID) TO authenticated, service_role;

-- E. Admin & trusted server/cron RPCs (explicitly revoked from PUBLIC & anon)
REVOKE ALL ON FUNCTION public.generate_daily_deliveries(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_daily_deliveries(DATE) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.mark_delivery_status(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_delivery_status(UUID, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.update_order_status(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_order_status(UUID, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.record_inventory_adjustment(
  TEXT, UUID, TEXT, NUMERIC, TEXT, DATE, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_inventory_adjustment(
  TEXT, UUID, TEXT, NUMERIC, TEXT, DATE, TEXT
) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.generate_customer_invoice(
  UUID, DATE, DATE, TEXT, NUMERIC, NUMERIC, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_customer_invoice(
  UUID, DATE, DATE, TEXT, NUMERIC, NUMERIC, TEXT
) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.record_customer_payment(
  UUID, NUMERIC, TEXT, DATE, UUID, UUID, TEXT, TEXT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_customer_payment(
  UUID, NUMERIC, TEXT, DATE, UUID, UUID, TEXT, TEXT, TEXT
) TO authenticated, service_role;
